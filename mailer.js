
const nodemailer = require('nodemailer');

let transporter = null;

const CODE_TEXT = {
  signup: {
    subject: 'Verify your Banana Mystery Vault account',
    heading: 'Verify your email address',
    message: 'Use this code to complete your account registration.'
  },
  login: {
    subject: 'Your Banana Mystery Vault login code',
    heading: 'Your login verification code',
    message: 'Use this code to complete your login.'
  }
};

function parseFrom(value) {
  return String(value || '').trim();
}

function getProvider() {
  if (process.env.BREVO_API_KEY) return 'brevo';

  if (
    process.env.SMTP_HOST &&
    process.env.SMTP_USER &&
    process.env.SMTP_PASS
  ) {
    return 'smtp';
  }

  throw new Error(
    'Email is not configured. Add Gmail SMTP settings or a Brevo API key to your .env file.'
  );
}

function missing() {
  const missingSettings = [];

  if (!process.env.BREVO_API_KEY) {
    for (const key of ['SMTP_HOST', 'SMTP_USER', 'SMTP_PASS']) {
      if (!process.env[key]) missingSettings.push(key);
    }
  }

  return missingSettings;
}

function hint(error) {
  const message = String(error?.message || error || '');

  if (
    message.includes('EAUTH') ||
    message.includes('Invalid login') ||
    message.includes('Username and Password not accepted')
  ) {
    return 'Gmail authentication failed. Enable Google 2-Step Verification and use a Gmail App Password.';
  }

  if (message.includes('454-4.7.0')) {
    return 'Gmail temporarily blocked sign-in attempts. Wait before trying again.';
  }

  if (message.includes('ENOTFOUND')) {
    return 'The email server could not be found. Check SMTP_HOST.';
  }

  if (
    message.includes('ETIMEDOUT') ||
    message.includes('ECONNECTION')
  ) {
    return 'Could not connect to the email server. Check SMTP_HOST and SMTP_PORT.';
  }

  if (message.includes('BREVO')) {
    return 'Brevo rejected the request. Check your API key and verified sender address.';
  }

  return 'Check your email settings and the server terminal for the detailed error.';
}

function getTransporter() {
  if (transporter) return transporter;

  const port = Number(process.env.SMTP_PORT || 587);

  transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST || 'smtp.gmail.com',
    port,
    secure: port === 465,
    auth: {
      user: process.env.SMTP_USER,
      pass: String(process.env.SMTP_PASS || '').replace(/\s+/g, '')
    }
  });

  return transporter;
}

function escapeHtml(value) {
  return String(value || '').replace(/[&<>"']/g, character => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[character]);
}

async function sendWithBrevo(to, subject, html, text) {
  const senderText = parseFrom(
    process.env.MAIL_FROM || process.env.SMTP_USER
  );

  const match = senderText.match(/^(.*?)\s*<([^>]+)>$/);

  const sender = match
    ? {
        name: match[1].replace(/^["']|["']$/g, '').trim(),
        email: match[2].trim()
      }
    : { email: senderText };

  if (!sender.email) {
    throw new Error('MAIL_FROM must contain a verified sender email address for Brevo.');
  }

  const response = await fetch(
    'https://api.brevo.com/v3/smtp/email',
    {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'api-key': process.env.BREVO_API_KEY,
        'content-type': 'application/json'
      },
      body: JSON.stringify({
        sender,
        to: [{ email: to }],
        subject,
        htmlContent: html,
        textContent: text
      })
    }
  );

  if (!response.ok) {
    const details = await response.text();
    throw new Error(`BREVO ${response.status}: ${details}`);
  }

  return response.json();
}

async function sendCode(
  to,
  username,
  code,
  minutes = 10,
  purpose = 'signup'
) {
  if (!to || !code) {
    throw new Error('Recipient email and verification code are required.');
  }

  const email = String(to).trim().toLowerCase();

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('The recipient email address is invalid.');
  }

  if (!/^\d{6}$/.test(String(code))) {
    throw new Error('The verification code must contain six digits.');
  }

  const safeUsername = escapeHtml(username || 'Player');
  const safeCode = escapeHtml(code);
  const duration = Number(minutes) || 10;
  const content = CODE_TEXT[purpose] || CODE_TEXT.signup;

  const subject = content.subject;

  const text = [
    `Hello ${username || 'Player'},`,
    '',
    content.message,
    '',
    `Your verification code is: ${code}`,
    '',
    `This code expires in ${duration} minutes.`,
    'If you did not request this code, you can ignore this email.',
    '',
    'Banana Mystery Vault'
  ].join('\n');

  const html = `
    <div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;padding:25px;color:#30251c;">
      <h2 style="color:#9a6b25;">Banana Mystery Vault</h2>
      <h3>${content.heading}</h3>
      <p>Hello ${safeUsername},</p>
      <p>${content.message}</p>
      <div style="padding:18px;background:#f7f0e5;border-radius:10px;text-align:center;">
        <div style="font-size:30px;font-weight:bold;letter-spacing:8px;color:#80551d;">
          ${safeCode}
        </div>
      </div>
      <p>This code expires in <strong>${duration} minutes</strong>.</p>
      <p>If you did not request this code, you can ignore this email.</p>
    </div>
  `;

  return sendWithBrevo(email, subject, html, text);
}