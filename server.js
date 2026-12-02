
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

// ------------------------------------------------------------
// SERVER CONFIGURATION
// ------------------------------------------------------------

const PORT = Number(process.env.PORT || 3000);

// Trust one proxy when deployed behind a hosting provider.
if (process.env.RENDER || process.env.TRUST_PROXY === 'true') {
    app.set('trust proxy', 1);
}

// ------------------------------------------------------------
// MIDDLEWARE
// ------------------------------------------------------------

app.use(express.json({ limit: '20kb' }));
app.use(express.urlencoded({ extended: false, limit: '20kb' }));
app.use(cookieParser());

// Serve frontend files from public.
app.use(express.static(path.join(__dirname, 'public')));

// ------------------------------------------------------------
// RATE LIMITER
// Limits repeated requests from the same IP address.
// These limits are stored in memory.
// ------------------------------------------------------------

function limiter(max, windowMs, message) {
    const hits = new Map();

    const cleanup = setInterval(() => {
        const now = Date.now();

        for (const [ip, timestamps] of hits) {
            const recent = timestamps.filter(
                timestamp => now - timestamp < windowMs
            );

            if (recent.length > 0) {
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

        const recent = (hits.get(ip) || []).filter(
            timestamp => now - timestamp < windowMs
        );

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

// Registration: 10 attempts per 10 minutes.
app.post(
    '/api/register',
    limiter(
        10,
        10 * 60 * 1000,
        'Too many registration attempts. Please try again later.'
    )
);

// Password login: 15 attempts per 10 minutes.
app.post(
    '/api/login',
    limiter(
        15,
        10 * 60 * 1000,
        'Too many login attempts. Please try again later.'
    )
);

// Login email OTP: 15 attempts per 10 minutes.
app.post(
    '/api/login/email-code',
    limiter(
        15,
        10 * 60 * 1000,
        'Too many verification attempts. Please try again later.'
    )
);

// Account email verification: 15 attempts per 10 minutes.
app.post(
    '/api/verify-email',
    limiter(
        15,
        10 * 60 * 1000,
        'Too many verification attempts. Please try again later.'
    )
);

// Resend email code: 5 attempts per 10 minutes.
app.post(
    '/api/resend-code',
    limiter(
        5,
        10 * 60 * 1000,
        'Too many code requests. Please try again later.'
    )
);

// Explorer ID requests: 10 attempts per 10 minutes.
app.get(
    '/api/explorer-id',
    limiter(
        10,
        10 * 60 * 1000,
        'Too many requests. Please try again later.'
    )
);

// ------------------------------------------------------------
// AUTHENTICATION ROUTES
// auth.js handles registration, email verification, login,
// login OTP, sessions, progress and leaderboard.
// ------------------------------------------------------------

app.use('/api', require('./auth'));

// ------------------------------------------------------------
// HEALTH CHECK
// ------------------------------------------------------------

app.get('/health', (req, res) => {
    res.json({
        ok: true,
        service: 'Banana Mystery Vault',
        status: 'running'
    });
});

// ------------------------------------------------------------
// BANANA API - LOAD A NEW PUZZLE
// The answer remains private on the server.
// ------------------------------------------------------------

app.get('/api/puzzle', async (req, res) => {
    try {
        const puzzle = await banana.newPuzzle();

        res.json(puzzle);

    } catch (error) {
        console.error('[PUZZLE]', error.message);

        res.status(502).json({
            ok: false,
            error: 'Banana API unavailable. Please try again.'
        });
    }
});

// ------------------------------------------------------------
// BANANA API - CHECK AN ANSWER
// ------------------------------------------------------------

app.post('/api/answer', (req, res) => {
    try {
        const id = String(req.body?.id || '');
        const answer = req.body?.answer;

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

        res.json({
            ok: true,
            correct
        });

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

    res.status(error.status || 500).json({
        ok: false,
        error: 'An unexpected server error occurred.'
    });
});

// ------------------------------------------------------------
// START SERVER
// ------------------------------------------------------------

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

server.on('error', error => {
    if (error.code === 'EADDRINUSE') {
        console.error(
            `[SERVER ERROR] Port ${PORT} is already in use.`
        );
        console.error(
            'Stop the existing server or choose another PORT in .env.'
        );
    } else {
        console.error('[SERVER ERROR]', error);
    }

    process.exitCode = 1;
});
