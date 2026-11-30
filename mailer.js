
// ======================================================
// BANANA MYSTERY VAULT - EMAIL SERVICE
// Nodemailer + Gmail OAuth2 + OTP Verification
// ======================================================

const nodemailer = require('nodemailer');

// Email templates
const TEXTS = {
  signup: {
    subject: 'Your Banana Mystery Vault verification code',
    lead: 'Your verification code is'
  },

  login: {
    subject: 'Your Banana Mystery Vault login code',
    lead: 'Your login code is'
  }
};

// Required OAuth2 configuration
const REQUIRED_ENV = [
  'SMTP_USER',
  'GMAIL_CLIENT_ID',
  'GMAIL_CLIENT_SECRET',
  'GMAIL_REFRESH_TOKEN'
];

// Check email configuration
const missing = () => {
  return REQUIRED_ENV.filter(key => !process.env[key]);
};

// Error messages
const hint = (err) => {
  const code = err?.code;
  const msg = String(err?.message || '');

  if (
    code === 'EAUTH' ||
    /535|534|Invalid login|BadCredentials|invalid_grant/i.test(msg)
  ) {
    return 'Gmail OAuth2 authentication failed. Check your Client ID, Client Secret and Refresh Token.';
  }

  if (
    ['ESOCKET', 'ECONNECTION', 'ETIMEDOUT', 'EDNS'].includes(code) ||
    /ENOTFOUND|ECONNREFUSED|ETIMEDOUT/i.test(msg)
  ) {
    return 'Cannot connect to Gmail. Check your internet connection.';
  }

  if (code === 'EENVELOPE' || /recipient|invalid.*address/i.test(msg)) {
    return 'Check the recipient email address.';
  }

  return 'Check Gmail OAuth2 configuration and server logs.';
};

// Create Gmail OAuth2 transporter
const makeTransport = () => {
  const m = missing();

  if (m.length) {
    throw new Error('Missing email settings: ' + m.join(', '));
  }

  return nodemailer.createTransport({
    service: 'gmail',

    auth: {
      type: 'OAuth2',
      user: process.env.SMTP_USER,
      clientId: process.env.GMAIL_CLIENT_ID,
      clientSecret: process.env.GMAIL_CLIENT_SECRET,
      refreshToken: process.env.GMAIL_REFRESH_TOKEN
    },

    connectionTimeout: 15000,
    greetingTimeout: 15000,
    socketTimeout: 20000
  });
};

// Verify Gmail connection
async function status() {
  const m = missing();

  if (m.length) {
    console.log('[EMAIL] Missing settings:', m.join(', '));

    return {
      ok: false,
      practice: true
    };
  }

  let transporter;

  try {
    transporter = makeTransport();

    await transporter.verify();

    console.log('[EMAIL] SUCCESS: Gmail OAuth2 is ready.');

    return {
      ok: true,
      practice: false
    };

  } catch (err) {
    console.error('[EMAIL] OAuth2 ERROR:', err.code || 'ERROR');
    console.error('[EMAIL] REASON:', hint(err));

    return {
      ok: false,
      practice: false
    };

  } finally {
    if (transporter) transporter.close();
  }
}

// Send OTP email
async function sendCode(
  to,
  username,
  code,
  minutes,
  purpose = 'signup'
) {
  const T = TEXTS[purpose] || TEXTS.signup;
  const m = missing();

  // Practice mode
  if (m.length) {
    console.log('[EMAIL PRACTICE MODE - NO EMAIL SENT]');
    console.log('Missing settings:', m.join(', '));

    return {
      sent: false,
      practice: true
    };
  }

  let transporter;

  try {
    transporter = makeTransport();

    const safeUsername = String(username || 'Player').replace(
      /[&<>"']/g,
      ch => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
      })[ch]
    );

    const mailOptions = {
      from: {
        name: 'Banana Mystery Vault',
        address: process.env.SMTP_USER
      },

      to,

      subject: T.subject,

      text:
        `Hi ${username || 'Player'},\n\n` +
        `${T.lead}: ${code}\n\n` +
        `This code is valid for ${minutes} minutes.\n\n` +
        `If this was not you, please ignore this email.\n\n` +
        `Banana Mystery Vault`,

      html: `
        <div style="
          font-family: Georgia, serif;
          max-width: 420px;
          margin: auto;
          padding: 24px;
          border: 2px solid #f7c33c;
          border-radius: 16px;
          background: #0b1433;
          color: #f4ecd8;
          text-align: center;
        ">
          <h2 style="color: #f7c33c;">
            🍌 Banana Mystery Vault
          </h2>

          <p>Hi ${safeUsername},</p>
          <p>${T.lead}:</p>

          <p style="
            font-size: 32px;
            letter-spacing: 8px;
            font-weight: bold;
            color: #f7c33c;
          ">
            ${code}
          </p>

          <p>This code is valid for ${minutes} minutes.</p>

          <p style="color: #a89bb8;">
            If this was not you, please ignore this email.
          </p>
        </div>
      `
    };

    const result = await transporter.sendMail(mailOptions);

    console.log('[EMAIL] OTP email sent successfully.');

    return {
      sent: true,
      messageId: result.messageId
    };

  } catch (err) {
    console.error('[EMAIL] SEND ERROR:', err.code || 'ERROR');
    console.error('[EMAIL] REASON:', hint(err));

    throw err;

  } finally {
    if (transporter) transporter.close();
  }
}

// Export functions
module.exports = {
  sendCode,
  status,
  missing,
  hint
};
