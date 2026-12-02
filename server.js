
// ============================================================
// BANANA MYSTERY VAULT - EXPRESS SERVER
// ============================================================

require('dotenv').config();

const express = require('express');
const path = require('path');
const cookieParser = require('cookie-parser');

const { mongoose } = require('./db');
const banana = require('./banana');
const mailer = require('./mailer');

const app = express();

const PORT = process.env.PORT || 3001;

// Trust the hosting proxy when deployed behind Render.
if (process.env.RENDER || process.env.TRUST_PROXY) {
  app.set('trust proxy', 1);
}

// ------------------------------------------------------------
// MIDDLEWARE
// ------------------------------------------------------------

app.use(express.json({ limit: '20kb' }));
app.use(cookieParser());

app.use(express.static(path.join(__dirname, 'public')));

// ------------------------------------------------------------
// RATE LIMITER
// ------------------------------------------------------------

function limiter(max, windowMs, message) {
  const hits = new Map();

  const cleanup = setInterval(() => {
    const now = Date.now();

    for (const [ip, times] of hits) {
      const recent = times.filter(time => now - time < windowMs);

      if (recent.length) {
        hits.set(ip, recent);
      } else {
        hits.delete(ip);
      }
    }
  }, 60000);

  cleanup.unref();

  return (req, res, next) => {
    const now = Date.now();
    const ip = req.ip || req.socket.remoteAddress || 'unknown';

    const recent = (hits.get(ip) || [])
      .filter(time => now - time < windowMs);

    if (recent.length >= max) {
      return res.status(429).json({
        ok: false,
        error: message,
        message
      });
    }

    recent.push(now);
    hits.set(ip, recent);

    next();
  };
}

// ------------------------------------------------------------
// AUTHENTICATION RATE LIMITS
// ------------------------------------------------------------

app.post(
  '/api/register',
  limiter(
    10,
    10 * 60 * 1000,
    'Too many registration attempts. Please try again later.'
  )
);

app.post(
  '/api/login',
  limiter(
    15,
    10 * 60 * 1000,
    'Too many login attempts. Please try again later.'
  )
);

app.post(
  '/api/verify-email',
  limiter(
    15,
    10 * 60 * 1000,
    'Too many verification attempts. Please try again later.'
  )
);

app.post(
  '/api/resend-code',
  limiter(
    5,
    10 * 60 * 1000,
    'Too many requests for a new code. Please try again later.'
  )
);

app.post(
  '/api/login/email-code',
  limiter(
    5,
    10 * 60 * 1000,
    'Too many requests for a new code. Please try again later.'
  )
);

app.get(
  '/api/explorer-id',
  limiter(
    30,
    10 * 60 * 1000,
    'Too many Explorer ID requests. Please try again later.'
  )
);

app.get(
  '/api/explorer-id/:id',
  limiter(
    30,
    10 * 60 * 1000,
    'Too many Explorer ID requests. Please try again later.'
  )
);

// ------------------------------------------------------------
// HEALTH CHECK
// GET /api/health
// ------------------------------------------------------------

app.get('/api/health', (req, res) => {
  const connected = mongoose.connection.readyState === 1;

  res.status(connected ? 200 : 503).json({
    ok: connected,
    db: connected,
    message: connected
      ? 'Banana Mystery Vault server is running.'
      : 'MongoDB is not connected.'
  });
});

// ------------------------------------------------------------
// ACCOUNT, AUTHENTICATION AND PLAYER ROUTES
// ------------------------------------------------------------

app.use('/api', require('./auth'));

// ------------------------------------------------------------
// BANANA API - GET A NEW PUZZLE
// ------------------------------------------------------------

app.get('/api/puzzle', async (req, res) => {
  try {
    const puzzle = await banana.newPuzzle();

    // The solution must never be sent to the browser.
    res.json({
      id: puzzle.id,
      imageUrl: puzzle.imageUrl
    });

  } catch (error) {
    console.error('[PUZZLE]', error.message);

    res.status(502).json({
      ok: false,
      error: 'Banana API unavailable. Please try again.',
      message: 'Banana API unavailable. Please try again.'
    });
  }
});

// ------------------------------------------------------------
// BANANA API - CHECK AN ANSWER
// ------------------------------------------------------------

app.post('/api/answer', (req, res) => {
  try {
    const id = String(req.body.id || '');
    const answer = req.body.answer;

    if (!id || answer === undefined || answer === null) {
      return res.status(400).json({
        ok: false,
        error: 'Puzzle ID and answer are required.'
      });
    }

    const correct = banana.check(id, answer);

    if (correct === null) {
      return res.status(404).json({
        ok: false,
        error: 'Puzzle expired. Please load another puzzle.'
      });
    }

    res.json({ ok: true, correct });

  } catch (error) {
    console.error('[ANSWER]', error.message);

    res.status(500).json({
      ok: false,
      error: 'Could not check the answer.'
    });
  }
});

// ------------------------------------------------------------
// BANANA API - GET A HINT
// ------------------------------------------------------------

app.get('/api/hint', (req, res) => {
  try {
    const id = String(req.query.id || '');

    if (!id) {
      return res.status(400).json({
        ok: false,
        error: 'Puzzle ID is required.'
      });
    }

    const hint = banana.hint(id);

    if (!hint) {
      return res.status(404).json({
        ok: false,
        error: 'Puzzle expired. Please load another puzzle.'
      });
    }

    res.json({
      ok: true,
      hint
    });

  } catch (error) {
    console.error('[HINT]', error.message);

    res.status(500).json({
      ok: false,
      error: 'Could not load the hint.'
    });
  }
});

// ------------------------------------------------------------
// UNKNOWN API ROUTES
// ------------------------------------------------------------

app.use('/api', (req, res) => {
  res.status(404).json({
    ok: false,
    error: 'API endpoint not found.'
  });
});

// ------------------------------------------------------------
// GENERAL ERROR HANDLER
// ------------------------------------------------------------

app.use((error, req, res, next) => {
  console.error('[SERVER ERROR]', error.message);

  if (res.headersSent) {
    return next(error);
  }

  res.status(500).json({
    ok: false,
    error: 'An unexpected server error occurred.'
  });
});

// ------------------------------------------------------------
// START SERVER
// ------------------------------------------------------------

app.listen(PORT, () => {
  console.log('-----------------------------------------');
  console.log('🍌 BANANA MYSTERY VAULT');
  console.log('-----------------------------------------');
  console.log(`Server: http://localhost:${PORT}`);
  console.log(`Database: ${mongoose.connection.readyState === 1 ? 'Connected' : 'Connecting...'}`);
  console.log('-----------------------------------------');

  if (typeof mailer.status === 'function') {
    mailer.status();
  }
});
