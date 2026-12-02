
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

//JWT Secret and Cookie Configuration
const SECRET = process.env.JWT_SECRET || 'change-this-jwt-secret';

const COOKIE = {
  httpOnly: true,   //Prevents JavaScript from accessing the cookie.
  sameSite: 'lax', //Helps protect against cross-site request attacks.
  secure: process.env.NODE_ENV === 'production', //Sends cookies over HTTPS in production.
  maxAge: 7 * 24 * 60 * 60 * 1000 //Sets the cookie lifetime to seven days.
};


// ---------- Two-factor authentication (TOTP, RFC 6238) ----------
// Works with Google Authenticator, Microsoft Authenticator and Authy.
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const STEP = 30; // a new code every 30 seconds

const b32encode = buf => {
  let bits = '', out = '';
  for (const byte of buf) bits += byte.toString(2).padStart(8, '0');
  for (let i = 0; i < bits.length; i += 5)
    out += B32[parseInt(bits.slice(i, i + 5).padEnd(5, '0'), 2)];
  return out;
};

const b32decode = text => {
  let bits = '';
  for (const ch of text.replace(/=+$/, '').toUpperCase()) {
    const v = B32.indexOf(ch);
    if (v >= 0) bits += v.toString(2).padStart(5, '0');
  }
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8)
    bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
};

// 6-digit code for one time step
const totpCode = (secret, step) => {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const h = crypto.createHmac('sha1', b32decode(secret)).update(counter).digest();
  const o = h[h.length - 1] & 15;
  const n = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 1000000).padStart(6, '0');
};

// Returns the matching time step, or 0 if the code is wrong or was already used.
// One step before and after is accepted for small clock differences.
const checkTotp = (user, code) => {
  const c = String(code || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(c) || !user.twoFactorSecret) return 0;
  const now = Math.floor(Date.now() / 1000 / STEP);
  for (const step of [now - 1, now, now + 1]) {
    if (step > (user.twoFactorLastStep || 0) &&
        crypto.timingSafeEqual(Buffer.from(totpCode(user.twoFactorSecret, step)), Buffer.from(c)))
      return step;
  }
  return 0;
};

// Public player information.

const pub = u => ({
  username: u.username,
  name: u.username,
  explorerId: u.explorerId,
  avatar: u.avatar,
  joined: u.createdAt,
  coins: u.coins,
  lives: u.lives,
  score: u.score,
  hints: u.hints,
  keys: u.keys,
  unlocked: u.unlocked,
  done: u.done,
  best: u.best || {},
  twoFactor: !!u.twoFactorEnabled
});

//Dtabase  connection middleware
const dbUp = (req, res, next) => {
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
  } catch (err) {
    res.status(401).json({ error: 'Not logged in' });
  }
};

// JWT session management 
// Creates a JWT using the player's database ID and stores it in a cookie.
const setSession = (res, user) => {
  const token = jwt.sign(
    { id: user._id.toString() },
    SECRET,
    { expiresIn: '7d' }
  );

  return res.cookie('token', token, COOKIE);
};

//Health Check Route
router.get('/health', (req, res) => {
  res.json({
    ok: true,
    db: mongoose.connection.readyState === 1
  });
});

// ---------- Email verification at sign-up ----------
const CODE_MINUTES = 10;     // a code works for 10 minutes
const CODE_TRIES = 5;        // 5 wrong tries, then a new code is needed
const RESEND_SECONDS = 60;   // wait before asking for another code

// Simple, safe email check (no spaces or HTML characters)
const EMAIL_RE = /^[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}$/;

// "alex@gmail.com" -> "a***@gmail.com"
const maskEmail = e => String(e || '').replace(/^(.)[^@]*(@.*)$/, '$1***$2');

// Codes are saved scrambled (HMAC), never as plain numbers.
const hashCode = (id, code) =>
  crypto.createHmac('sha256', SECRET).update(String(id) + ':' + code).digest('hex');

// Makes a new 6-digit code, saves it scrambled with an expiry time, and emails it.
const sendNewCode = async user => {
  const code = String(crypto.randomInt(100000, 1000000));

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

  await mailer.sendCode(user.email, user.username, code, CODE_MINUTES);
};

// Finds a player by username and checks the password (null if wrong).
const findWithPassword = async body => {
  const user = await User.findOne({
    usernameKey: String(body.username || '').trim().toLowerCase()
  });

  if (!user || !(await bcrypt.compare(String(body.password || ''), user.passwordHash)))
    return null;

  return user;
};

// Registration route: creates an UNVERIFIED account and emails a 6-digit code.
router.post('/register', dbUp, async (req, res) => {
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

    // Explorer ID: pick a random number until no other player has it.
    let explorerId;
    do {
      explorerId = 'BMV-' + crypto.randomInt(10000, 100000);
    } while (await User.exists({ explorerId }));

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

    let mail;
    try {
      await sendNewCode(user);
    } catch (mailErr) {
      console.error('Email error:', mailErr.message);
      await User.deleteOne({ _id: user._id });   // so the player can try again
      return res.status(502).json({
        error: 'Could not send the email. Check the address and try again.'
      });
    }

    return res.status(201).json({
      ok: true,
      verify: true,
      email: maskEmail(email)
    });

  } catch (error) {
    console.error('[REGISTER]', error);

    if (err.code === 11000) {
      return res.status(409).json({
        error: err.keyPattern && err.keyPattern.emailKey
          ? 'That email is already used.'
          : 'That username is taken.'
      });
    }

    return sendError(res, 500, 'Registration failed. Please try again.');
  }
});

// EXPLORER ID PREVIEW: a free ID to show on the register page
router.get('/explorer-id', dbUp, async (req, res) => {
  try {
    res.json({ explorerId: await freeExplorerId() });
  } catch (err) {
    res.status(500).json({ error: 'Could not make an Explorer ID.' });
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
        error: 'Please wait ' + wait + ' seconds before asking for a new code.'
      });
    }

    try {
      await sendNewCode(user);
    } catch (mailErr) {
      console.error('Email error:', mailErr.message);
      return res.status(502).json({ error: 'Could not send the email.' });
    }

    res.json({ ok: true, email: maskEmail(user.email) });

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

    // Two-factor: the password is right, now the 6-digit code is needed.
    if (user.twoFactorEnabled) {
      const code = String(req.body.code || '').trim();

      if (!code) return res.json({ twoFactor: true });   // no session yet

      const step = checkTotp(user, code);

      if (!step) {
        return res.status(401).json({
          error: 'Wrong code. Try the newest code from your app.',
          twoFactor: true
        });
      }

      user.twoFactorLastStep = step;
      await user.save();
    }

    setSession(res, user);

    res.json({
      user: pub(user)
    });

  } catch (err) {
    console.error('Login error:', err.message);

    res.status(500).json({
      error: 'Login failed.'
    });
  }
});

// TWO-FACTOR: step 1 - make a secret key for the authenticator app
router.post('/2fa/setup', dbUp, auth, async (req, res) => {
  try {
    if (req.user.twoFactorEnabled) {
      return res.status(400).json({
        error: 'Two-step login is already on.'
      });
    }

    const secret = b32encode(crypto.randomBytes(20));

    req.user.twoFactorSecret = secret;   // not active until a code is confirmed
    req.user.twoFactorLastStep = 0;
    await req.user.save();

    const issuer = 'Banana Mystery Vault';
    const otpauth =
      'otpauth://totp/' + encodeURIComponent(issuer + ':' + req.user.username) +
      '?secret=' + secret + '&issuer=' + encodeURIComponent(issuer);

    // Optional QR image: works if the "qrcode" package is installed (npm install qrcode).
    let qr = null;
    try { qr = await require('qrcode').toDataURL(otpauth); } catch (e) {}

    res.json({ secret, otpauth, qr });

  } catch (err) {
    console.error('2FA setup error:', err.message);
    res.status(500).json({ error: 'Could not start the set-up.' });
  }
});

// TWO-FACTOR: step 2 - the player types the first code to prove it works
router.post('/2fa/enable', dbUp, auth, async (req, res) => {
  try {
    const step = checkTotp(req.user, req.body.code);

    if (!step) {
      return res.status(400).json({
        error: 'That code is not correct. Try the newest code.'
      });
    }

    req.user.twoFactorEnabled = true;
    req.user.twoFactorLastStep = step;
    await req.user.save();

    res.json({ ok: true });

  } catch (err) {
    console.error('2FA enable error:', err.message);
    res.status(500).json({ error: 'Could not turn on two-step login.' });
  }
});

// TWO-FACTOR: turning it off needs the password AND a current code
router.post('/2fa/disable', dbUp, auth, async (req, res) => {
  try {
    const passwordOk = await bcrypt.compare(
      String(req.body.password || ''),
      req.user.passwordHash
    );
    const step = checkTotp(req.user, req.body.code);

    if (!req.user.twoFactorEnabled || !passwordOk || !step) {
      return res.status(401).json({
        error: 'Wrong password or code.'
      });
    }

    req.user.twoFactorEnabled = false;
    req.user.twoFactorSecret = '';
    req.user.twoFactorLastStep = 0;
    await req.user.save();

    res.json({ ok: true });

  } catch (err) {
    console.error('2FA disable error:', err.message);
    res.status(500).json({ error: 'Could not turn off two-step login.' });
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


