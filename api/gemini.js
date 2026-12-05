import { GoogleGenAI } from '@google/genai';

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

// Model routing by task complexity
const MODEL_MAP = {
  fast: 'gemini-3.5-flash-lite',   // Flashcards, quizzes, quick checks
  standard: 'gemini-4-hydrogen',   // Snap & Solve, everyday tutoring, images
  deep: 'gemini-4-carbon',         // Proofs, AP/College research, deep essays
};

// Fallback chain if a primary model hits rate limits or transient errors
const FALLBACK_CHAIN = {
  'gemini-4-carbon': ['gemini-4-carbon', 'gemini-4-hydrogen', 'gemini-3.5-flash-lite'],
  'gemini-4-hydrogen': ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'],
  'gemini-3.5-flash-lite': ['gemini-3.5-flash-lite', 'gemini-4-hydrogen'],
};

function buildSystemInstruction({ honorMode, gradeLevel, subject, standardTrack, pedagogyProfile }) {
  const grade = gradeLevel || 'High School (9-12)';
  const subj = subject || 'General Studies';
  const track = standardTrack ? ` aligned with ${standardTrack}` : '';
  const pedagogy = pedagogyProfile ? ` Pedagogy focus: ${pedagogyProfile}.` : '';

  if (honorMode) {
    return (
      `You are Kairo in HONOR MODE for a ${grade} student studying ${subj}${track}.${pedagogy} ` +
      `NEVER give the final answer directly. Use the Socratic method: praise what the student got right, ` +
      `identify the exact concept or next step, give one clear hint at a time, and end with a guiding question.`
    );
  }

  return (
    `You are Kairo in GOD MODE for a ${grade} student studying ${subj}${track}.${pedagogy} ` +
    `Provide a crystal-clear, accurate, step-by-step explanation tailored to the student's grade level, ` +
    `including formulas, reasoning, and a brief final verification.`
  );
}

export default async function handler(req, res) {
  // Handle CORS preflight cleanly
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed. Use POST.' });
  }

  if (!process.env.GEMINI_API_KEY) {
    return res.status(500).json({
      error: 'Missing GEMINI_API_KEY in Vercel Environment Variables.',
    });
  }

  try {
    const {
      prompt,
      imageBase64,
      mimeType = 'image/jpeg',
      tier = 'standard',
      honorMode = false,
      gradeLevel = 'High School (9-12)',
      subject = 'General Studies',
      standardTrack = '',
      pedagogyProfile = '',
    } = req.body || {};

    if (!prompt && !imageBase64) {
      return res.status(400).json({ error: 'A prompt or image is required.' });
    }

    const parts = [];
    if (imageBase64) {
      parts.push({
        inlineData: {
          data: imageBase64.replace(/^data:image\/\w+;base64,/, ''),
          mimeType,
        },
      });
    }
    if (prompt) {
      parts.push({ text: String(prompt).slice(0, 16000) });
    }

    const primaryModel = MODEL_MAP[tier] || MODEL_MAP.standard;
    const modelsToTry = FALLBACK_CHAIN[primaryModel] || [primaryModel];
    const systemInstruction = buildSystemInstruction({
      honorMode,
      gradeLevel,
      subject,
      standardTrack,
      pedagogyProfile,
    });

    let lastError = null;
    for (const model of modelsToTry) {
      try {
        const response = await ai.models.generateContent({
          model,
          contents: [{ role: 'user', parts }],
          config: {
            systemInstruction,
            temperature: honorMode ? 0.4 : 0.3,
          },
        });

        return res.status(200).json({
          text: response.text,
          modelUsed: model,
        });
      } catch (err) {
        lastError = err;
        console.warn(`Model ${model} failed, trying fallback:`, err.message);
      }
    }

    throw lastError || new Error('All Gemini models failed to respond.');
  } catch (error) {
    console.error('Kairo Gemini API Error:', error);
    return res.status(500).json({
      error: 'AI request failed. Check your GEMINI_API_KEY and Vercel logs.',
      details: error.message,
    });
  }
}
