// Banana Mystery Vault - Express server (Node.js 18+).
// The browser talks to this server on the same origin. The server calls the Banana API
// and keeps puzzle solutions private.
require('dotenv').config();

const express = require('express');
const path = require('path');
const cookieParser = require('cookie-parser');
const banana = require('./banana');
const mailer = require('./mailer');

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '20kb' }));
app.use(cookieParser());
app.use(express.static(path.join(__dirname, 'public')));

// Small in-memory rate limiter. IP addresses are not written to the database.
const limiter = (max, windowMs, message) => {
  const hits = new Map();

  const cleanup = setInterval(() => {
    const now = Date.now();
    for (const [ip, times] of hits) {
      const recent = times.filter(t => now - t < windowMs);
      if (recent.length) hits.set(ip, recent);
      else hits.delete(ip);
    }
  }, 60000);
  cleanup.unref();

  return (req, res, next) => {
    const now = Date.now();
    const recent = (hits.get(req.ip) || []).filter(t => now - t < windowMs);
    if (recent.length >= max) {
      return res.status(429).json({ error: message });
    }
    recent.push(now);
    hits.set(req.ip, recent);
    next();
  };
};

// Authentication rate limits.
app.post('/api/register', limiter(10, 10 * 60 * 1000,
  'Too many sign-up attempts. Please try again in a few minutes.'));

// Login (password and emailed code): 15 attempts per IP in 10 minutes, to stop code guessing.
app.post('/api/login', limiter(15, 10 * 60 * 1000,
  'Too many login attempts. Please try again in a few minutes.'));

// Email verification: 15 code tries and 5 "new code" requests per IP in 10 minutes.
app.post('/api/verify-email', limiter(15, 10 * 60 * 1000,
  'Too many attempts. Please try again in a few minutes.'));
app.post('/api/resend-code', limiter(5, 10 * 60 * 1000,
  'Too many requests for a new code. Please try again in a few minutes.'));

// "Resend code" for the login one-time code: 5 requests per IP in 10 minutes.
app.post('/api/login/email-code', limiter(5, 10 * 60 * 1000,
  'Too many requests for a new code. Please try again in a few minutes.'));

// Explorer ID preview on the register page: 30 requests per IP in 10 minutes.
app.get('/api/explorer-id', limiter(30, 10 * 60 * 1000,
  'Too many requests. Please try again in a few minutes.'));

// Account, email verification, login, progress and leaderboard routes.
app.use('/api', require('./auth'));

// Create a puzzle. Only its ID and image URL are sent to the browser.
app.get('/api/puzzle', async (req, res) => {
  try {
    const puzzle = await banana.newPuzzle();
    if (!puzzle || !puzzle.id || !puzzle.imageUrl) {
      return res.status(502).json({ error: 'Banana API returned an invalid puzzle.' });
    }
    res.json({ id: puzzle.id, imageUrl: puzzle.imageUrl });
  } catch (err) {
    console.error('Banana puzzle error:', err.message);
    res.status(502).json({ error: 'Banana API unavailable.' });
  }
});

// Check an answer on the server; the solution is never sent to the browser.
app.post('/api/answer', (req, res) => {
  const id = String((req.body && req.body.id) || '');
  const answer = Number(req.body && req.body.answer);
  if (!id || !Number.isInteger(answer) || answer < 0 || answer > 9) {
    return res.status(400).json({ error: 'A valid puzzle ID and one-digit answer are required.' });
  }
  try {
    const correct = banana.check(id, answer);
    if (correct === null) {
      return res.status(404).json({ error: 'Puzzle expired. Please load another puzzle.' });
    }
    res.json({ correct: !!correct });
  } catch (err) {
    console.error('Banana answer error:', err.message);
    res.status(500).json({ error: 'Could not check the answer.' });
  }
});

// Return a limited hint without revealing the full solution.
app.get('/api/hint', (req, res) => {
  const id = String(req.query.id || '');
  if (!id) return res.status(400).json({ error: 'Puzzle ID is required.' });
  try {
    const hint = banana.hint(id);
    if (!hint) return res.status(404).json({ error: 'Puzzle expired.' });
    res.json({ hint });
  } catch (err) {
    console.error('Banana hint error:', err.message);
    res.status(500).json({ error: 'Could not create a hint.' });
  }
});

// Final error handler for unexpected Express errors.
app.use((err, req, res, next) => {
  console.error('Server error:', err.message);
  if (res.headersSent) return next(err);
  res.status(500).json({ error: 'An unexpected server error occurred.' });
});

const PORT = Number(process.env.PORT) || 3001;
app.listen(PORT, () => {
  console.log(`Banana Mystery Vault on http://localhost:${PORT}`);
  console.log('Authentication routes loaded.');
  if (mailer && typeof mailer.status === 'function') {
    mailer.status().catch(err => {
      console.error('[EMAIL] Gmail OAuth2 is not ready:', err.message);
    });
  }
});
