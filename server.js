// Banana Mystery Vault - Express server (needs Node 18+)
// Interoperability: this server calls Marc Conrad's Banana API and keeps the solutions private.
require('dotenv').config();   // loads settings from the .env file
const express = require('express'), //Creates the backend server and API routes.
  path = require('path'), //Handles file and folder paths.
  banana = require('./banana');//Imports your Banana API and puzzle-checking functions.
const app = express();//Creates the Express application.

//Middleware configuration
app.use(express.json()); //reads JSON data sent by the frontend.
app.use(require('cookie-parser')()); //reads cookies from incoming requests.
app.use(express.static(path.join(__dirname, 'public'))); //serves frontend files from the public folder.
// Attempt limiter: at most "max" attempts per IP number in the time window.
// The IP numbers are kept only in memory for that time and are never saved.
const limiter = (max, windowMs, message) => {
  const hits = new Map(); // ip -> list of attempt times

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
};

// Sign-up: 10 attempts per IP in 10 minutes.
app.post('/api/register', limiter(10, 10 * 60 * 1000,
  'Too many sign-up attempts. Please try again in a few minutes.'));

// Login (password and 2FA code): 15 attempts per IP in 10 minutes, to stop code guessing.
app.post('/api/login', limiter(15, 10 * 60 * 1000,
  'Too many login attempts. Please try again in a few minutes.'));

// Email verification: 15 code tries and 5 "new code" requests per IP in 10 minutes.
app.post('/api/verify-email', limiter(15, 10 * 60 * 1000,
  'Too many attempts. Please try again in a few minutes.'));
app.post('/api/resend-code', limiter(5, 10 * 60 * 1000,
  'Too many requests for a new code. Please try again in a few minutes.'));

app.use('/api', require('./auth'));      // accounts, progress, leaderboard (MongoDB)

// 1) Browser asks for a puzzle: only { id, imageUrl } is sent, never the solution.
app.get('/api/puzzle', async (req, res) => { //The frontend sends a GET request to /api/puzzle.
  try {
     res.json(await banana.newPuzzle()); //The server calls
    } catch (e) {   //await waits for the puzzle request to finish.
      res.status(502).json({  //The puzzle information is returned as JSON.
        error: 'Banana API unavailable' }); }  //If the request fails, the server returns an error with HTTP status 502.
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

//Starting the server
app.listen(
  process.env.PORT || 3000,
  () => console.log(
    'Banana Mystery Vault on http://localhost:' + 
     (process.env.PORT || 3000)
  )
);