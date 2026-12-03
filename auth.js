// ============================================================
// BANANA MYSTERY VAULT - AUTH.JS
// Registration, Email Verification, Login OTP and Player API
// ============================================================

const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');

const { mongoose, User } = require('./db');
const mailer = require('./mailer');

const router = express.Router();

// ------------------------------------------------------------
// CONFIGURATION
// ------------------------------------------------------------

const SECRET = process.env.JWT_SECRET;

if (!SECRET || SECRET.length < 32) {
    throw new Error(
        'JWT_SECRET must be configured in .env with at least 32 characters.'
    );
}

const COOKIE_NAME = 'token';

const COOKIE_OPTIONS = {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 7 * 24 * 60 * 60 * 1000
};

const EMAIL_CODE_MINUTES = 10;
const LOGIN_CODE_MINUTES = 5;
const RESEND_WAIT_MS = 60 * 1000;
const MAX_CODE_TRIES = 5;

// ------------------------------------------------------------
// GENERAL HELPERS
// ------------------------------------------------------------

function cleanUsername(value) {
    return String(value || '').trim();
}

function cleanEmail(value) {
    return String(value || '').trim().toLowerCase();
}

function validUsername(value) {
    return /^[a-zA-Z0-9_]{3,16}$/.test(value);
}

function validEmail(value) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function dbUp(res) {
    if (mongoose.connection.readyState !== 1) {
        res.status(503).json({
            ok: false,
            error: 'Database is not connected. Please try again.'
        });
        return false;
    }

    return true;
}

function generateCode() {
    return String(crypto.randomInt(100000, 1000000));
}

function hashCode(code) {
    return crypto
        .createHmac('sha256', SECRET)
        .update(String(code))
        .digest('hex');
}

function safeCompare(a, b) {
    if (!a || !b) return false;

    const first = Buffer.from(String(a), 'hex');
    const second = Buffer.from(String(b), 'hex');

    if (first.length !== second.length) return false;

    return crypto.timingSafeEqual(first, second);
}

function maskEmail(email) {
    if (!email || !email.includes('@')) return '';

    const [name, domain] = email.split('@');

    const visible = name.slice(0, 2);
    const hidden = '*'.repeat(Math.max(2, name.length - visible.length));

    return `${visible}${hidden}@${domain}`;
}

function publicUser(user) {
    return {
        id: String(user._id),
        username: user.username,
        explorerId: user.explorerId,
        email: maskEmail(user.email),
        emailVerified: Boolean(user.emailVerified),
        avatar: user.avatar,
        coins: user.coins,
        lives: user.lives,
        score: user.score,
        hints: user.hints,
        keys: user.keys,
        unlocked: user.unlocked,
        done: user.done,
        best: user.best
    };
}

function resendWait(lastSentAt) {
    if (!lastSentAt) return 0;

    const elapsed = Date.now() - new Date(lastSentAt).getTime();

    return Math.max(0, RESEND_WAIT_MS - elapsed);
}

async function freeExplorerId() {
    for (let attempt = 0; attempt < 10; attempt++) {
        const number = crypto.randomInt(10000, 100000);
        const explorerId = `BMV-${number}`;

        const exists = await User.exists({ explorerId });

        if (!exists) return explorerId;
    }

    throw new Error('Could not generate a unique Explorer ID.');
}

function handleDuplicate(error, res) {
    if (error && error.code === 11000) {
        const field = Object.keys(error.keyPattern || {})[0];

        let message = 'This account information is already registered.';

        if (field === 'usernameKey') {
            message = 'That username is already taken.';
        }

        if (field === 'emailKey') {
            message = 'That email address is already registered.';
        }

        return res.status(409).json({
            ok: false,
            error: message
        });
    }

    return false;
}

// ------------------------------------------------------------
// SESSION HELPERS
// ------------------------------------------------------------

function setSession(res, user) {
    const token = jwt.sign(
        {
            id: String(user._id)
        },
        SECRET,
        {
            expiresIn: '7d'
        }
    );

    res.cookie(COOKIE_NAME, token, COOKIE_OPTIONS);
}

function auth(req, res, next) {
    const token = req.cookies && req.cookies[COOKIE_NAME];

    if (!token) {
        return res.status(401).json({
            ok: false,
            error: 'Please log in first.'
        });
    }

    try {
        const decoded = jwt.verify(token, SECRET);

        User.findById(decoded.id)
            .then(user => {
                if (!user || !user.emailVerified) {
                    res.clearCookie(COOKIE_NAME, {
                        httpOnly: true,
                        secure: process.env.NODE_ENV === 'production',
                        sameSite: 'lax',
                        path: '/'
                    });

                    return res.status(401).json({
                        ok: false,
                        error: 'Your account is not verified. Please log in again.'
                    });
                }

                req.user = user;
                next();
            })
            .catch(() => {
                res.status(500).json({
                    ok: false,
                    error: 'Could not verify your session.'
                });
            });

    } catch (error) {
        return res.status(401).json({
            ok: false,
            error: 'Your session has expired. Please log in again.'
        });
    }
}

// ------------------------------------------------------------
// SEND EMAIL CODE
// ------------------------------------------------------------

async function sendEmailCode(user, purpose) {
    const isLogin = purpose === 'login';

    const code = generateCode();
    const now = new Date();

    if (isLogin) {
        user.emailOtpHash = hashCode(code);
        user.emailOtpExpires = new Date(
            now.getTime() + LOGIN_CODE_MINUTES * 60 * 1000
        );
        user.emailOtpTries = 0;
        user.emailOtpSentAt = now;
    } else {
        user.emailCodeHash = hashCode(code);
        user.emailCodeExpires = new Date(
            now.getTime() + EMAIL_CODE_MINUTES * 60 * 1000
        );
        user.emailCodeTries = 0;
        user.emailCodeSentAt = now;
    }

    await user.save();

    try {
        const result = await mailer.sendCode(
            user.email,
            user.username,
            code,
            isLogin ? LOGIN_CODE_MINUTES : EMAIL_CODE_MINUTES,
            purpose
        );

        if (!result || result.sent !== true) {
            throw new Error('Email provider did not confirm delivery.');
        }

        return true;

    } catch (error) {
        // Invalidate the code if the email could not be sent.
        if (isLogin) {
            user.emailOtpHash = undefined;
            user.emailOtpExpires = undefined;
            user.emailOtpTries = 0;
        } else {
            user.emailCodeHash = undefined;
            user.emailCodeExpires = undefined;
            user.emailCodeTries = 0;
        }

        await user.save();

        console.error('[EMAIL ERROR]', error.message);

        throw new Error(
            'Could not send the email. Check your Gmail SMTP settings.'
        );
    }
}

// ------------------------------------------------------------
// GET HEALTH
// ------------------------------------------------------------

router.get('/health', (req, res) => {
    const connected = mongoose.connection.readyState === 1;
    res.json({
        ok: true,
        db: connected,
        database: connected ? 'connected' : 'disconnected'
    });
});

// ------------------------------------------------------------
// GET EXPLORER ID
// ------------------------------------------------------------

router.get('/explorer-id', async (req, res) => {
    try {
        if (!dbUp(res)) return;

        const explorerId = await freeExplorerId();

        res.json({
            ok: true,
            explorerId
        });

    } catch (error) {
        console.error('[EXPLORER ID]', error.message);

        res.status(500).json({
            ok: false,
            error: 'Could not generate an Explorer ID.'
        });
    }
});

// ------------------------------------------------------------
// REGISTER
// ------------------------------------------------------------

router.post('/register', async (req, res) => {
    try {
        if (!dbUp(res)) return;

        const username = cleanUsername(req.body.username);
        const email = cleanEmail(req.body.email);
        const password = String(req.body.password || '');
        const avatar = Number(req.body.avatar ?? 0);

        if (!validUsername(username)) {
            return res.status(400).json({
                ok: false,
                error: 'Username must be 3–16 characters and use only letters, numbers or underscores.'
            });
        }

        if (!validEmail(email)) {
            return res.status(400).json({
                ok: false,
                error: 'Please enter a valid email address.'
            });
        }

        if (password.length < 8 || password.length > 128) {
            return res.status(400).json({
                ok: false,
                error: 'Password must contain 8–128 characters.'
            });
        }

        if (!Number.isInteger(avatar) || avatar < 0 || avatar > 5) {
            return res.status(400).json({
                ok: false,
                error: 'Please select a valid avatar.'
            });
        }

        const usernameKey = username.toLowerCase();
        const emailKey = email;

        const existing = await User.findOne({
            $or: [
                { usernameKey },
                { emailKey }
            ]
        });

        if (existing) {
            return res.status(409).json({
                ok: false,
                error: existing.usernameKey === usernameKey
                    ? 'That username is already taken.'
                    : 'That email address is already registered.'
            });
        }

        const explorerId = await freeExplorerId();

        const user = await User.create({
            username,
            usernameKey,
            email,
            emailKey,
            emailVerified: false,
            verificationCreatedAt: new Date(),
            passwordHash: await bcrypt.hash(password, 12),
            explorerId,
            avatar
        });

        await sendEmailCode(user, 'verification');

        res.status(201).json({
            ok: true,
            message: 'Account created. Check your email for the verification code.',
            requiresVerification: true,
            username: user.username,
            email: maskEmail(user.email),
            explorerId: user.explorerId
        });

    } catch (error) {
        if (handleDuplicate(error, res)) return;

        console.error('[REGISTER]', error.message);

        res.status(500).json({
            ok: false,
            error: error.message.includes('Could not send the email')
                ? error.message
                : 'Registration failed. Please try again.'
        });
    }
});

// ------------------------------------------------------------
// VERIFY REGISTRATION EMAIL
// ------------------------------------------------------------

router.post('/verify-email', async (req, res) => {
    try {
        if (!dbUp(res)) return;

        const identifier = cleanEmail(
            req.body.email || req.body.username
        );

        const code = String(req.body.code || '').trim();

        if (!identifier || !/^\d{6}$/.test(code)) {
            return res.status(400).json({
                ok: false,
                error: 'Enter your account email or username and six-digit code.'
            });
        }

        const isEmail = identifier.includes('@');

        const user = await User.findOne(
            isEmail
                ? { emailKey: identifier }
                : { usernameKey: identifier.toLowerCase() }
        );

        if (!user) {
            return res.status(400).json({
                ok: false,
                error: 'Account or verification code is incorrect.'
            });
        }

        if (user.emailVerified) {
            return res.json({
                ok: true,
                message: 'Your email is already verified.'
            });
        }

        if (!user.emailCodeHash || !user.emailCodeExpires) {
            return res.status(400).json({
                ok: false,
                error: 'No active verification code. Please request a new code.'
            });
        }

        if (new Date(user.emailCodeExpires).getTime() < Date.now()) {
            return res.status(400).json({
                ok: false,
                error: 'Verification code expired. Please request a new code.'
            });
        }

        if ((user.emailCodeTries || 0) >= MAX_CODE_TRIES) {
            return res.status(429).json({
                ok: false,
                error: 'Too many incorrect codes. Request a new code.'
            });
        }

        if (!safeCompare(hashCode(code), user.emailCodeHash)) {
            user.emailCodeTries = (user.emailCodeTries || 0) + 1;
            await user.save();

            return res.status(400).json({
                ok: false,
                error: 'Incorrect verification code.'
            });
        }

        user.emailVerified = true;
        user.verificationCreatedAt = null;
        user.emailCodeHash = undefined;
        user.emailCodeExpires = undefined;
        user.emailCodeTries = 0;

        await user.save();

        res.json({
            ok: true,
            message: 'Email verified successfully. You can now log in.'
        });

    } catch (error) {
        console.error('[VERIFY EMAIL]', error.message);

        res.status(500).json({
            ok: false,
            error: 'Could not verify your email.'
        });
    }
});

// ------------------------------------------------------------
// RESEND REGISTRATION EMAIL CODE
// ------------------------------------------------------------

router.post('/resend-code', async (req, res) => {
    try {
        if (!dbUp(res)) return;

        const identifier = cleanEmail(
            req.body.email || req.body.username
        );

        if (!identifier) {
            return res.status(400).json({
                ok: false,
                error: 'Enter your email address or username.'
            });
        }

        const isEmail = identifier.includes('@');

        const user = await User.findOne(
            isEmail
                ? { emailKey: identifier }
                : { usernameKey: identifier.toLowerCase() }
        );

        if (!user || user.emailVerified) {
            return res.status(400).json({
                ok: false,
                error: 'Account not found or already verified.'
            });
        }

        const wait = resendWait(user.emailCodeSentAt);

        if (wait > 0) {
            return res.status(429).json({
                ok: false,
                error: `Please wait ${Math.ceil(wait / 1000)} seconds before requesting another code.`
            });
        }

        await sendEmailCode(user, 'verification');

        res.json({
            ok: true,
            message: 'A new verification email has been sent.'
        });

    } catch (error) {
        console.error('[RESEND CODE]', error.message);

        res.status(500).json({
            ok: false,
            error: error.message.includes('Could not send the email')
                ? error.message
                : 'Could not resend the verification code.'
        });
    }
});

// ------------------------------------------------------------
// LOGIN WITH USERNAME/EMAIL AND PASSWORD
// Sends an email OTP after the password is correct.
// ------------------------------------------------------------

router.post('/login', async (req, res) => {
    try {
        if (!dbUp(res)) return;

        const identifier = String(
            req.body.username || req.body.email || ''
        ).trim();

        const password = String(req.body.password || '');

        if (!identifier || !password) {
            return res.status(400).json({
                ok: false,
                error: 'Enter your username/email and password.'
            });
        }

        const isEmail = identifier.includes('@');

        const user = await User.findOne(
            isEmail
                ? { emailKey: cleanEmail(identifier) }
                : { usernameKey: identifier.toLowerCase() }
        );

        if (!user) {
            return res.status(401).json({
                ok: false,
                error: 'Invalid username/email or password.'
            });
        }

        const passwordCorrect = await bcrypt.compare(
            password,
            user.passwordHash
        );

        if (!passwordCorrect) {
            return res.status(401).json({
                ok: false,
                error: 'Invalid username/email or password.'
            });
        }

        if (!user.emailVerified) {
            return res.status(403).json({
                ok: false,
                error: 'Please verify your email address before logging in.',
                requiresVerification: true
            });
        }

        const wait = resendWait(user.emailOtpSentAt);

        if (wait > 0) {
            return res.status(429).json({
                ok: false,
                error: `Please wait ${Math.ceil(wait / 1000)} seconds before requesting another login code.`
            });
        }

        await sendEmailCode(user, 'login');

        res.json({
            ok: true,
            requiresOtp: true,
            message: 'A login verification code has been sent to your email.',
            email: maskEmail(user.email)
        });

    } catch (error) {
        console.error('[LOGIN]', error.message);

        res.status(500).json({
            ok: false,
            error: error.message.includes('Could not send the email')
                ? error.message
                : 'Login failed. Please try again.'
        });
    }
});

// ------------------------------------------------------------
// COMPLETE LOGIN WITH EMAIL OTP
// ------------------------------------------------------------

router.post('/login/email-code', async (req, res) => {
    try {
        if (!dbUp(res)) return;

        const identifier = String(
            req.body.username || req.body.email || ''
        ).trim();

        const code = String(req.body.code || '').trim();

        if (!identifier || !/^\d{6}$/.test(code)) {
            return res.status(400).json({
                ok: false,
                error: 'Enter your username/email and six-digit login code.'
            });
        }

        const isEmail = identifier.includes('@');

        const user = await User.findOne(
            isEmail
                ? { emailKey: cleanEmail(identifier) }
                : { usernameKey: identifier.toLowerCase() }
        );

        if (!user || !user.emailVerified) {
            return res.status(401).json({
                ok: false,
                error: 'Invalid account or login code.'
            });
        }

        if (!user.emailOtpHash || !user.emailOtpExpires) {
            return res.status(400).json({
                ok: false,
                error: 'No active login code. Please log in again.'
            });
        }

        if (new Date(user.emailOtpExpires).getTime() < Date.now()) {
            return res.status(400).json({
                ok: false,
                error: 'Login code expired. Please log in again.'
            });
        }

        if ((user.emailOtpTries || 0) >= MAX_CODE_TRIES) {
            return res.status(429).json({
                ok: false,
                error: 'Too many incorrect codes. Please log in again.'
            });
        }

        if (!safeCompare(hashCode(code), user.emailOtpHash)) {
            user.emailOtpTries = (user.emailOtpTries || 0) + 1;
            await user.save();

            return res.status(400).json({
                ok: false,
                error: 'Incorrect login verification code.'
            });
        }

        user.emailOtpHash = undefined;
        user.emailOtpExpires = undefined;
        user.emailOtpTries = 0;
        user.emailOtpSentAt = null;

        await user.save();

        setSession(res, user);

        res.json({
            ok: true,
            message: 'Login successful.',
            user: publicUser(user)
        });

    } catch (error) {
        console.error('[LOGIN OTP]', error.message);

        res.status(500).json({
            ok: false,
            error: 'Could not complete login.'
        });
    }
});

// ------------------------------------------------------------
// GET CURRENT LOGGED-IN PLAYER
// ------------------------------------------------------------

router.get('/me', auth, (req, res) => {
    res.json({
        ok: true,
        user: publicUser(req.user)
    });
});

// ------------------------------------------------------------
// LOGOUT
// ------------------------------------------------------------

router.post('/logout', (req, res) => {
    res.clearCookie(COOKIE_NAME, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        path: '/'
    });

    res.json({
        ok: true,
        message: 'Logged out successfully.'
    });
});

// ------------------------------------------------------------
// UPDATE PLAYER PROGRESS
// ------------------------------------------------------------

router.put('/progress', auth, async (req, res) => {
    try {
        const user = req.user;
        const body = req.body || {};

        const numberFields = [
            'coins',
            'lives',
            'score',
            'hints',
            'unlocked'
        ];

        for (const field of numberFields) {
            if (body[field] !== undefined) {
                const value = Number(body[field]);

                if (!Number.isSafeInteger(value) || value < 0) {
                    return res.status(400).json({
                        ok: false,
                        error: `Invalid ${field} value.`
                    });
                }

                user[field] = value;
            }
        }

        if (body.keys !== undefined) {
            if (!Array.isArray(body.keys) ||
                body.keys.some(key => typeof key !== 'string')) {
                return res.status(400).json({
                    ok: false,
                    error: 'Invalid keys data.'
                });
            }

            user.keys = body.keys.slice(0, 20);
        }

        if (body.done !== undefined) {
            if (!Array.isArray(body.done) ||
                body.done.some(item => typeof item !== 'string')) {
                return res.status(400).json({
                    ok: false,
                    error: 'Invalid completed levels data.'
                });
            }

            user.done = body.done.slice(0, 100);
        }

        if (body.best !== undefined) {
            if (
                !body.best ||
                typeof body.best !== 'object' ||
                Array.isArray(body.best)
            ) {
                return res.status(400).json({
                    ok: false,
                    error: 'Invalid best scores data.'
                });
            }

            user.best = body.best;
        }

        await user.save();

        res.json({
            ok: true,
            user: publicUser(user)
        });

    } catch (error) {
        console.error('[PROGRESS]', error.message);

        res.status(500).json({
            ok: false,
            error: 'Could not save player progress.'
        });
    }
});

// ------------------------------------------------------------
// LEADERBOARD
// ------------------------------------------------------------

router.get('/leaderboard', async (req, res) => {
    try {
        if (!dbUp(res)) return;

        const players = await User.find({
            emailVerified: true
        })
            .sort({
                score: -1,
                coins: -1
            })
            .limit(20)
            .select(
                'username explorerId avatar score coins unlocked'
            )
            .lean();

        res.json({
            ok: true,
            leaderboard: players.map((player, index) => ({
                rank: index + 1,
                username: player.username,
                explorerId: player.explorerId,
                avatar: player.avatar,
                score: player.score,
                coins: player.coins,
                unlocked: player.unlocked
            }))
        });

    } catch (error) {
        console.error('[LEADERBOARD]', error.message);

        res.status(500).json({
            ok: false,
            error: 'Could not load the leaderboard.'
        });
    }
});

// ------------------------------------------------------------
// EXPORT ROUTER
// ------------------------------------------------------------

module.exports = router;


