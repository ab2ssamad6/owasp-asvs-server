require('dotenv').config();
const express = require('express');
const cors = require('cors');
const { GoogleGenAI } = require('@google/genai');

// ── Validate env ──────────────────────────────────────────────────────────────
if (!process.env.GEMINI_API_KEY) {
  console.error('❌  Missing GEMINI_API_KEY in .env');
  process.exit(1);
}

const app = express();
const PORT = process.env.PORT || 3000;

// Support multiple allowed origins (comma-separated in env)
const allowedOrigins = (process.env.ALLOWED_ORIGIN || 'http://localhost:4200')
  .split(',')
  .map(o => o.trim());

// ── Middleware ────────────────────────────────────────────────────────────────
app.use(express.json({ limit: '1mb' }));
app.use(cors({
  origin: (origin, callback) => {
    // Allow requests with no origin (curl, Postman) or matching origin
    if (!origin || allowedOrigins.includes(origin)) {
      callback(null, true);
    } else {
      callback(new Error(`CORS blocked: ${origin}`));
    }
  },
  methods: ['GET', 'POST'],
}));

// ── Gemini client ─────────────────────────────────────────────────────────────
const genai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
const MODEL = 'gemini-2.5-flash';

// ── GET /api/health ───────────────────────────────────────────────────────────
// Used by UptimeRobot to keep the free Render instance alive (ping every 10 min)
app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', model: MODEL, timestamp: new Date().toISOString() });
});

// ── POST /api/recommendations ─────────────────────────────────────────────────
app.post('/api/recommendations', async (req, res) => {
  const { missingItems, totalItems, complianceScore } = req.body;

  if (!Array.isArray(missingItems) || missingItems.length === 0) {
    return res.status(400).json({ error: 'missingItems must be a non-empty array.' });
  }
  if (typeof totalItems !== 'number' || typeof complianceScore !== 'number') {
    return res.status(400).json({ error: 'totalItems and complianceScore must be numbers.' });
  }

  // Group missing items by category
  const grouped = missingItems.reduce((acc, item) => {
    const key = `${item.catId} - ${item.catTitle}`;
    if (!acc[key]) acc[key] = [];
    acc[key].push({ id: item.id, desc: item.desc, level: `L${item.level}` });
    return acc;
  }, {});

  const prompt = `You are an application security expert specializing in OWASP ASVS (Application Security Verification Standard).

The following OWASP ASVS requirements have NOT been implemented (${missingItems.length} missing out of ${totalItems} total, compliance score: ${complianceScore}%):

${JSON.stringify(grouped, null, 2)}

Provide structured, actionable security recommendations organized by category. For each category with missing items:
1. What needs to be implemented and why it matters
2. Concrete implementation steps (with code patterns or config examples where relevant)
3. Recommended tools, libraries, or frameworks
4. Quick wins vs long-term improvements

Format your response in Markdown with ## for category headers and ### for sub-sections.
Prioritize L1 (critical/opportunistic) items first. Be practical and developer-focused.`;

  try {
    const result = await genai.models.generateContent({
      model: MODEL,
      contents: prompt,
    });
    const text = result.text ?? 'No recommendations generated.';
    return res.json({ recommendations: text });
  } catch (err) {
    console.error('Gemini error:', err?.message);
    return res.status(502).json({ error: 'Gemini API request failed.', detail: err?.message });
  }
});

// ── Start ─────────────────────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`✅  ASVS server running on http://localhost:${PORT}`);
  console.log(`   Allowed origins: ${allowedOrigins.join(', ')}`);
  console.log(`   Gemini model: ${MODEL}`);
});
