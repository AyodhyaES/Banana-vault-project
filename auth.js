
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

// ============================================================
// CONFIGURATION
// ============================================================

const JWT_SECRET = process.env.JWT_SECRET;

if (!JWT_SECRET || JWT_SECRET.length < 32) {
  throw new Error(
    'JWT_SECRET must be set in .env and contain at least 32 characters.'
  );
}

const CODE_MINUTES = 10;
const OTP_MINUTES = 5;
const MAX_CODE_TRIES = 5;
const RESEND_SECONDS = 60;

const production = process.env.NODE_ENV === 'production';

const cookieOptions = {
  httpOnly: true,
  secure: production,
  sameSite: production ? 'none' : 'lax',
  maxAge: 7 * 24 * 60 * 60 * 1000,
  path: '/'
};

// ============================================================
// HELPER FUNCTIONS
// ============================================================

function sendError(res, status, message) {
  return res.status(status).json({
    ok: false,
    error: message,
    message
  });
}

function cleanUsername(value) {
  return String(value || '').trim();
}

function cleanEmail(value) {
  return String(value || '').trim().toLowerCase();
}

function validEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function generateCode() {
  return crypto.randomInt(100000, 1000000).toString();
}

function hashCode(code) {
  return crypto
    .createHmac('sha256', JWT_SECRET)
    .update(String(code))
    .digest('hex');
}

function compareCode(code, savedHash) {
  const expected = Buffer.from(String(savedHash || ''), 'hex');
  const supplied = Buffer.from(hashCode(code), 'hex');

  return expected.length === supplied.length &&
    expected.length > 0 &&
    crypto.timingSafeEqual(expected, supplied);
}

function maskEmail(email) {
  if (!email || !email.includes('@')) return '';

  const parts = email.split('@');
  const name = parts[0];
  const domain = parts[1];

  return `${name.slice(0, 1)}***@${domain}`;
}

function createExplorerId() {
  return `BMV-${crypto.randomInt(10000, 100000)}`;
}

async function getUniqueExplorerId() {
  for (let attempt = 0; attempt < 10; attempt++) {
    const id = createExplorerId();

    if (!(await User.exists({ explorerId: id }))) {
      return id;
    }
  }

  throw new Error('Could not generate a unique Explorer ID.');
}

function publicUser(user) {
  const emailMasked = maskEmail(user.email);

  return {
    id: String(user._id),
    username: user.username,
    explorerId: user.explorerId,
    avatar: user.avatar,
    email: emailMasked,
    emailMasked,
    hasEmail: Boolean(user.email),
    emailVerified: Boolean(user.emailVerified),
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

function databaseRequired(req, res, next) {
  if (mongoose.connection.readyState !== 1) {
    return sendError(
      res,
      503,
      'MongoDB is not connected. Please try again later.'
    );
  }

  next();
}

function createSession(res, user) {
  const token = jwt.sign(
    { userId: String(user._id) },
    JWT_SECRET,
    { expiresIn: '7d' }
  );

  res.cookie('bmv_token', token, cookieOptions);
}

function resendWait(sentAt) {
  const elapsed = Math.floor(
    (Date.now() - Number(sentAt || 0)) / 1000
  );

  return Math.max(0, RESEND_SECONDS - elapsed);
}

// ============================================================
// AUTHENTICATION MIDDLEWARE
// ============================================================

async function requireAuth(req, res, next) {
  const token = req.cookies?.bmv_token;

  if (!token) {
    return sendError(res, 401, 'Please log in first.');
  }

  try {
    const payload = jwt.verify(token, JWT_SECRET);

    const user = await User.findById(payload.userId);

    if (!user || !user.emailVerified) {
      return sendError(res, 401, 'Your session is invalid. Please log in again.');
    }

    req.user = user;
    next();

  } catch (error) {
    return sendError(res, 401, 'Your session has expired. Please log in again.');
  }
}

// Every API route below requires an active database connection.
router.use(databaseRequired);

// ============================================================
// EMAIL OTP FUNCTIONS
// ============================================================

async function sendSignupCode(user) {
  const code = generateCode();

  user.emailCodeHash = hashCode(code);
  user.emailCodeExpires = Date.now() + CODE_MINUTES * 60 * 1000;
  user.emailCodeTries = 0;
  user.emailCodeSentAt = Date.now();

  await user.save();

  try {
    await mailer.sendCode(
      user.email,
      user.username,
      code,
      CODE_MINUTES,
      'signup'
    );
  } catch (error) {
    user.emailCodeHash = '';
    user.emailCodeExpires = 0;
    user.emailCodeTries = 0;
    user.emailCodeSentAt = 0;

    await user.save();

    throw error;
  }
}

async function sendLoginCode(user) {
  const code = generateCode();

  user.emailOtpHash = hashCode(code);
  user.emailOtpExpires = Date.now() + OTP_MINUTES * 60 * 1000;
  user.emailOtpTries = 0;
  user.emailOtpSentAt = Date.now();

  await user.save();

  try {
    await mailer.sendCode(
      user.email,
      user.username,
      code,
      OTP_MINUTES,
      'login'
    );
  } catch (error) {
    user.emailOtpHash = '';
    user.emailOtpExpires = 0;
    user.emailOtpTries = 0;
    user.emailOtpSentAt = 0;

    await user.save();

    throw error;
  }
}

async function verifyCode(user, code, type) {
  const signup = type === 'signup';

  const hashField = signup ? 'emailCodeHash' : 'emailOtpHash';
  const expiresField = signup ? 'emailCodeExpires' : 'emailOtpExpires';
  const triesField = signup ? 'emailCodeTries' : 'emailOtpTries';
  const sentField = signup ? 'emailCodeSentAt' : 'emailOtpSentAt';

  const savedHash = user[hashField];
  const expires = Number(user[expiresField] || 0);
  const tries = Number(user[triesField] || 0);

  if (!savedHash || !expires) {
    return {
      ok: false,
      message: 'No active verification code. Please request a new code.'
    };
  }

  if (Date.now() > expires) {
    user[hashField] = '';
    user[expiresField] = 0;
    await user.save();

    return {
      ok: false,
      message: 'Your verification code has expired. Please request another.'
    };
  }

  if (tries >= MAX_CODE_TRIES) {
    user[hashField] = '';
    user[expiresField] = 0;
    await user.save();

    return {
      ok: false,
      message: 'Too many incorrect attempts. Please request another code.'
    };
  }

  if (!/^\d{6}$/.test(String(code || ''))) {
    user[triesField] = tries + 1;
    await user.save();

    return {
      ok: false,
      message: 'Please enter a valid six-digit code.'
    };
  }

  if (!compareCode(code, savedHash)) {
    user[triesField] = tries + 1;
    await user.save();

    return {
      ok: false,
      message: `Incorrect code. ${MAX_CODE_TRIES - tries - 1} attempts remaining.`
    };
  }

  user[hashField] = '';
  user[expiresField] = 0;
  user[triesField] = 0;
  user[sentField] = 0;

  await user.save();

  return { ok: true };
}

// ============================================================
// EXPLORER ID CHECK
// GET /api/explorer-id?id=BMV-12345
// GET /api/explorer-id/BMV-12345
// ============================================================

async function explorerIdCheck(req, res) {
  try {
    const id = String(
      req.params.id || req.query.id || ''
    ).trim().toUpperCase();

    if (!/^BMV-\d{5}$/.test(id)) {
      return sendError(res, 400, 'Invalid Explorer ID format.');
    }

    const exists = await User.exists({ explorerId: id });

    return res.json({
      ok: true,
      available: !exists,
      exists: Boolean(exists)
    });

  } catch (error) {
    console.error('[EXPLORER ID]', error.message);
    return sendError(res, 500, 'Could not check Explorer ID.');
  }
}

router.get('/explorer-id', explorerIdCheck);
router.get('/explorer-id/:id', explorerIdCheck);

// ============================================================
// REGISTER
// POST /api/register
// ============================================================

router.post('/register', async (req, res) => {
  try {
    const username = cleanUsername(req.body.username);
    const usernameKey = username.toLowerCase();
    const email = cleanEmail(req.body.email);
    const password = String(req.body.password || '');
    const avatar = Number(req.body.avatar ?? 0);

    if (username.length < 3 || username.length > 16) {
      return sendError(res, 400, 'Username must contain 3 to 16 characters.');
    }

    if (!/^[a-zA-Z0-9_]+$/.test(username)) {
      return sendError(res, 400, 'Username can only contain letters, numbers and underscores.');
    }

    if (!validEmail(email) || email.length > 254) {
      return sendError(res, 400, 'Please enter a valid email address.');
    }

    if (password.length < 8 || password.length > 72) {
      return sendError(res, 400, 'Password must contain 8 to 72 characters.');
    }

    if (!Number.isInteger(avatar) || avatar < 0 || avatar > 5) {
      return sendError(res, 400, 'Please select a valid avatar.');
    }

    const existing = await User.findOne({
      $or: [
        { usernameKey },
        { emailKey: email }
      ]
    });

    if (existing) {
      return sendError(res, 409, 'Username or email is already registered.');
    }

    const passwordHash = await bcrypt.hash(password, 12);
    const explorerId = await getUniqueExplorerId();

    const user = new User({
      username,
      usernameKey,
      passwordHash,
      explorerId,
      avatar,
      email,
      emailKey: email,
      emailVerified: false,
      verificationCreatedAt: new Date()
    });

    await user.save();

    try {
      await sendSignupCode(user);
    } catch (error) {
      await User.deleteOne({ _id: user._id });

      console.error('[REGISTRATION EMAIL]', error.message);

      return sendError(
        res,
        502,
        'Registration email could not be sent. Please check your email settings and try again.'
      );
    }

    return res.status(201).json({
      ok: true,
      verify: true,
      username: user.username,
      explorerId: user.explorerId,
      email: maskEmail(user.email),
      wait: RESEND_SECONDS,
      message: 'A six-digit verification code has been sent to your email.'
    });

  } catch (error) {
    console.error('[REGISTER]', error);

    if (error.code === 11000) {
      return sendError(res, 409, 'Username, email or Explorer ID is already registered.');
    }

    return sendError(res, 500, 'Registration failed. Please try again.');
  }
});

// ============================================================
// VERIFY EMAIL
// POST /api/verify-email
// ============================================================

router.post('/verify-email', async (req, res) => {
  try {
    const usernameKey = cleanUsername(req.body.username).toLowerCase();
    const password = String(req.body.password || '');
    const code = String(req.body.code || '').trim();

    const user = await User.findOne({ usernameKey });

    if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
      return sendError(res, 400, 'Incorrect username or password.');
    }

    if (user.emailVerified) {
      return sendError(res, 400, 'Your email is already verified. Please log in.');
    }

    const result = await verifyCode(user, code, 'signup');

    if (!result.ok) {
      return sendError(res, 400, result.message);
    }

    user.emailVerified = true;
    user.verificationCreatedAt = null;

    await user.save();

    createSession(res, user);

    return res.json({
      ok: true,
      user: publicUser(user),
      message: 'Your email has been verified successfully.'
    });

  } catch (error) {
    console.error('[VERIFY EMAIL]', error);
    return sendError(res, 500, 'Email verification failed.');
  }
});

// ============================================================
// RESEND REGISTRATION CODE
// POST /api/resend-code
// ============================================================

router.post('/resend-code', async (req, res) => {
  try {
    const usernameKey = cleanUsername(req.body.username).toLowerCase();
    const password = String(req.body.password || '');

    const user = await User.findOne({ usernameKey });

    if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
      return sendError(res, 400, 'Incorrect username or password.');
    }

    if (user.emailVerified) {
      return sendError(res, 400, 'Your email is already verified.');
    }

    const wait = resendWait(user.emailCodeSentAt);

    if (wait > 0) {
      return res.status(429).json({
        ok: false,
        wait,
        error: `Please wait ${wait} seconds before requesting another code.`,
        message: `Please wait ${wait} seconds before requesting another code.`
      });
    }

    await sendSignupCode(user);

    return res.json({
      ok: true,
      sent: true,
      wait: RESEND_SECONDS,
      message: 'A new registration verification code has been sent.'
    });

  } catch (error) {
    console.error('[RESEND REGISTRATION CODE]', error.message);
    return sendError(res, 502, 'Could not send a new verification email.');
  }
});

// ============================================================
// LOGIN - PASSWORD AND EMAIL OTP
// POST /api/login
// ============================================================

router.post('/login', async (req, res) => {
  try {
    const usernameKey = cleanUsername(req.body.username).toLowerCase();
    const password = String(req.body.password || '');
    const code = String(req.body.code || '').trim();

    const user = await User.findOne({ usernameKey });

    if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
      return sendError(res, 400, 'Incorrect username or password.');
    }

    if (!user.email || !user.emailVerified) {
      return res.status(403).json({
        ok: false,
        verify: true,
        error: 'Please verify your email before logging in.',
        message: 'Please verify your email before logging in.'
      });
    }

    // STEP 1: Send a new login code.
    if (!code) {
      const wait = resendWait(user.emailOtpSentAt);

      if (
        user.emailOtpHash &&
        Number(user.emailOtpExpires) > Date.now() &&
        wait > 0
      ) {
        return res.json({
          ok: true,
          twoFactor: true,
          sent: false,
          wait,
          email: maskEmail(user.email),
          message: 'A login code has already been sent. Check your email.'
        });
      }

      try {
        await sendLoginCode(user);
      } catch (error) {
        console.error('[LOGIN EMAIL]', error.message);
        return sendError(res, 502, 'Could not send your login verification email.');
      }

      return res.json({
        ok: true,
        twoFactor: true,
        sent: true,
        wait: RESEND_SECONDS,
        email: maskEmail(user.email),
        message: 'A six-digit login code has been sent to your email.'
      });
    }

    // STEP 2: Verify the login code.
    const result = await verifyCode(user, code, 'login');

    if (!result.ok) {
      return sendError(res, 400, result.message);
    }

    createSession(res, user);

    return res.json({
      ok: true,
      authenticated: true,
      user: publicUser(user),
      message: 'Login successful.'
    });

  } catch (error) {
    console.error('[LOGIN]', error);
    return sendError(res, 500, 'Login failed. Please try again.');
  }
});

// ============================================================
// RESEND LOGIN OTP
// POST /api/login/email-code
// ============================================================

router.post('/login/email-code', async (req, res) => {
  try {
    const usernameKey = cleanUsername(req.body.username).toLowerCase();
    const password = String(req.body.password || '');

    const user = await User.findOne({ usernameKey });

    if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
      return sendError(res, 400, 'Incorrect username or password.');
    }

    if (!user.email || !user.emailVerified) {
      return sendError(res, 403, 'Your email must be verified first.');
    }

    const wait = resendWait(user.emailOtpSentAt);

    if (
      user.emailOtpHash &&
      Number(user.emailOtpExpires) > Date.now() &&
      wait > 0
    ) {
      return res.status(429).json({
        ok: false,
        wait,
        error: `Please wait ${wait} seconds before requesting another code.`,
        message: `Please wait ${wait} seconds before requesting another code.`
      });
    }

    await sendLoginCode(user);

    return res.json({
      ok: true,
      sent: true,
      wait: RESEND_SECONDS,
      message: 'A new login verification code has been sent.'
    });

  } catch (error) {
    console.error('[RESEND LOGIN CODE]', error.message);
    return sendError(res, 502, 'Could not send a new login verification email.');
  }
});

// ============================================================
// CURRENT PLAYER
// GET /api/me
// ============================================================

router.get('/me', requireAuth, (req, res) => {
  return res.json({
    ok: true,
    user: publicUser(req.user)
  });
});

// ============================================================
// LOGOUT
// POST /api/logout
// ============================================================

router.post('/logout', (req, res) => {
  res.clearCookie('bmv_token', {
    httpOnly: true,
    secure: production,
    sameSite: production ? 'none' : 'lax',
    path: '/'
  });

  return res.json({
    ok: true,
    message: 'Logged out successfully.'
  });
});

// ============================================================
// SAVE PLAYER PROGRESS
// POST /api/progress
// ============================================================

router.post('/progress', requireAuth, async (req, res) => {
  try {
    const user = req.user;
    const body = req.body || {};

    const fields = [
      'coins',
      'lives',
      'score',
      'hints',
      'unlocked'
    ];

    for (const field of fields) {
      if (body[field] !== undefined) {
        const value = Number(body[field]);

        if (!Number.isFinite(value) || value < 0) {
          return sendError(res, 400, `Invalid ${field} value.`);
        }

        user[field] = Math.floor(value);
      }
    }

    if (Array.isArray(body.keys)) {
      user.keys = body.keys
        .filter(value => typeof value === 'string')
        .slice(0, 30);
    }

    if (Array.isArray(body.done)) {
      user.done = body.done
        .map(Number)
        .filter(value => Number.isInteger(value) && value > 0)
        .slice(0, 100);
    }

    if (
      body.best &&
      typeof body.best === 'object' &&
      !Array.isArray(body.best)
    ) {
      user.best = body.best;
    }

    await user.save();

    return res.json({
      ok: true,
      user: publicUser(user)
    });

  } catch (error) {
    console.error('[SAVE PROGRESS]', error);
    return sendError(res, 500, 'Could not save player progress.');
  }
});

// ============================================================
// LEADERBOARD
// GET /api/leaderboard
// ============================================================

router.get('/leaderboard', async (req, res) => {
  try {
    const players = await User.find({ emailVerified: true })
      .select('username explorerId avatar score coins unlocked done')
      .sort({ score: -1, coins: -1 })
      .limit(50)
      .lean();

    return res.json({
      ok: true,
      players
    });

  } catch (error) {
    console.error('[LEADERBOARD]', error);
    return sendError(res, 500, 'Could not load leaderboard.');
  }
});

// ============================================================
// EXPORT ROUTER
// ============================================================

module.exports = router;


