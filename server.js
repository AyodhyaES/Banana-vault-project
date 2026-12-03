
// ============================================================
// BANANA MYSTERY VAULT - SERVER.JS
// Express server, authentication, Gmail OTP and Banana API
// Requires Node.js 18+
// ============================================================

require('dotenv').config();

const express = require('express');
const path = require('path');
const cookieParser = require('cookie-parser');

const banana = require('./banana');

const app = express();
const PORT = process.env.PORT || 3000;

// ============================================================
// MIDDLEWARE
// ============================================================

if (process.env.RENDER || process.env.TRUST_PROXY === 'true') {
    app.set('trust proxy', 1);
}

// ------------------------------------------------------------
// MIDDLEWARE
// ------------------------------------------------------------

app.use(express.json({ limit: '20kb' }));
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

// ============================================================
// STATIC FRONTEND
// ============================================================

app.use(express.static(path.join(__dirname, 'public')));

// ============================================================
// AUTHENTICATION ROUTES
// ============================================================

app.use('/api', require('./auth'));

// ============================================================
// SERVER HEALTH CHECK
// ============================================================

app.get('/health', (req, res) => {
    res.json({
        ok: true,
        message: 'Banana Mystery Vault server is running'
    });
});

// ============================================================
// BANANA API ROUTES
// ============================================================

app.get('/api/puzzle', async (req, res, next) => {
    try {
        const result = await banana.getPuzzle();
        res.json(result);
    } catch (error) {
        next(error);
    }
});

// ------------------------------------------------------------
// BANANA API - CHECK AN ANSWER
// ------------------------------------------------------------

app.post('/api/answer', async (req, res, next) => {
    try {
        const result = await banana.checkAnswer(req.body);
        res.json(result);
    } catch (error) {
        next(error);
    }
});

// ------------------------------------------------------------
// BANANA API - GET A HINT
// ------------------------------------------------------------

app.get('/api/hint', async (req, res, next) => {
    try {
        const result = await banana.getHint(req.query.id);
        res.json(result);
    } catch (error) {
        next(error);
    }
});

// ============================================================
// UNKNOWN API ROUTES
// ============================================================

app.use('/api', (req, res) => {
    res.status(404).json({
        ok: false,
        message: 'API route not found'
    });
});

// ============================================================
// ERROR HANDLER
// ============================================================

app.use((error, req, res, next) => {
    console.error('[SERVER ERROR]', error.message);

    if (res.headersSent) {
        return next(error);
    }

    res.status(error.status || 500).json({
        ok: false,
        message: 'An internal server error occurred.'
    });
});

// ============================================================
// START SERVER
// ============================================================

const server = app.listen(PORT, () => {
    console.log('----------------------------------------');
    console.log('🍌 BANANA MYSTERY VAULT');
    console.log('----------------------------------------');
    console.log(`Server running at http://localhost:${PORT}`);
    console.log(`Health check: http://localhost:${PORT}/health`);
    console.log('Authentication routes: enabled');
    console.log('Banana API routes: enabled');
    console.log('----------------------------------------');
});

server.on('error', (error) => {
    if (error.code === 'EADDRINUSE') {
        console.error(`[SERVER ERROR] Port ${PORT} is already in use.`);
        console.error('Stop the existing server or choose another PORT in .env.');
    } else {
        console.error('[SERVER ERROR]', error.message);
    }

    process.exitCode = 1;
});
