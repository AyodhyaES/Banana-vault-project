// Sends the one-time codes by email.
//
// Two ways to send (the first one that is set up is used):
//   1) BREVO_API_KEY  - sends through Brevo's web API (HTTPS). Works on free hosting such as
//                       Render, where normal email (SMTP) ports are blocked.
//   2) SMTP_*         - sends through an SMTP server with Nodemailer (Gmail, for example).
//                       Works on your own computer.
// If neither is set up, the code is printed in the server terminal instead ("practice mode")
// and NO real email is sent. The terminal always says why.
const nodemailer = (() => {
  try { return require('nodemailer'); } catch (e) { return null; }   // npm install nodemailer
})();

// purpose: 'signup' (confirm the email) or 'login' (the one-time code at every login)
const TEXTS = {
  signup: { subject: 'Your Banana Mystery Vault verification code', lead: 'Your verification code is' },
  login:  { subject: 'Your Banana Mystery Vault login code',        lead: 'Your login code is' }
};

// Which way will be used? 'brevo', 'smtp' or '' (practice mode)
const provider = () => {
  const e = process.env;
  if (e.BREVO_API_KEY) return 'brevo';
  if (e.SMTP_HOST && e.SMTP_USER && e.SMTP_PASS && nodemailer) return 'smtp';
  return '';
};

// What is still missing for real emails? (empty list = ready)
const missing = () => {
  const e = process.env;
  if (e.BREVO_API_KEY) return [];
  const m = [];
  if (e.SMTP_HOST || e.SMTP_USER || e.SMTP_PASS) {
    if (!nodemailer) m.push('the nodemailer package (run: npm install nodemailer)');
    if (!e.SMTP_HOST) m.push('SMTP_HOST in the .env file');
    if (!e.SMTP_USER) m.push('SMTP_USER in the .env file');
    if (!e.SMTP_PASS) m.push('SMTP_PASS in the .env file');
  } else {
    m.push('BREVO_API_KEY (for hosting) or SMTP_HOST, SMTP_USER and SMTP_PASS (for your computer) in the .env file');
  }
  return m;
};

// "Banana Mystery Vault <me@gmail.com>"  ->  { name, email }
const parseFrom = text => {
  const s = String(text || '').trim();
  const m = s.match(/^(?:"?([^"<]*?)"?\s*)?<([^<>\s]+@[^<>\s]+)>$/);
  if (m) return { name: (m[1] || '').trim() || 'Banana Mystery Vault', email: m[2] };
  return { name: 'Banana Mystery Vault', email: s };
};

// A friendly hint for the most common email problems
const hint = err => {
  const code = err && err.code;
  const status = err && err.status;
  const msg = String((err && err.message) || '');

  // ----- Brevo (web API) -----
  if (status === 401)
    return 'Brevo refused the API key. Make a new one in Brevo (SMTP & API > API keys) and put it in BREVO_API_KEY.';
  if (status === 400 && /sender/i.test(msg))
    return 'The sender email in MAIL_FROM is not verified in Brevo. Add it in Brevo (Senders) and click the link in the email Brevo sends you.';
  if (status === 403 || /not.*activated/i.test(msg))
    return 'Brevo has not activated sending for this account yet. Check your Brevo account (or its support) and try again later.';
  if (status === 429)
    return 'Brevo says too many emails were sent (free plan: 300 per day).';

  // ----- SMTP (Nodemailer) -----
  if (code === 'EAUTH' || /535|Invalid login|not accepted|BadCredentials/i.test(msg))
    return 'The email server refused the login. For Gmail use an APP PASSWORD ' +
           '(16 letters; turn on 2-Step Verification first), not your normal password. ' +
           'Write it in SMTP_PASS without spaces.';

  if (['ESOCKET', 'ECONNECTION', 'ETIMEDOUT', 'EDNS'].includes(code) || /ENOTFOUND|ECONNREFUSED|ETIMEDOUT/i.test(msg))
    return 'Cannot reach the email server. Check SMTP_HOST (Gmail: smtp.gmail.com), SMTP_PORT (587) and your ' +
           'internet, VPN or firewall. Free hosting such as Render blocks SMTP: use BREVO_API_KEY there.';

  if (code === 'EENVELOPE' || /recipient|invalid.*address/i.test(msg))
    return 'The receiving email address is not valid.';

  if (/self.signed|certificate/i.test(msg))
    return 'The connection is blocked by a certificate problem (antivirus or school network).';

  return '';
};

const makeTransport = () => {
  const { SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS } = process.env;
  const port = Number(SMTP_PORT || 587);

  return nodemailer.createTransport({
    host: SMTP_HOST,
    port,
    secure: port === 465,            // 465 = SSL, 587 = STARTTLS
    auth: { user: SMTP_USER, pass: SMTP_PASS },
    connectionTimeout: 10000,        // do not wait forever
    greetingTimeout: 10000,
    socketTimeout: 15000
  });
};

// Talks to Brevo's web API (HTTPS). Needs Node 18+ (built-in fetch).
const brevo = async (path, options = {}) => {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 10000);   // do not wait forever

  try {
    const r = await fetch('https://api.brevo.com/v3' + path, {
      ...options,
      signal: ctl.signal,
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        'api-key': process.env.BREVO_API_KEY
      }
    });

    let data = {};
    try { data = await r.json(); } catch (e) {}

    if (!r.ok) {
      const err = new Error('Brevo answered ' + r.status + (data.message ? ': ' + data.message : ''));
      err.status = r.status;
      throw err;
    }
    return data;
  } finally {
    clearTimeout(timer);
  }
};

// The text and the HTML of the email
const body = (username, code, minutes, T) => ({
  subject: T.subject,
  text:
    `Hi ${username},\n\n` +
    `${T.lead}: ${code}\n\n` +
    `It works for ${minutes} minutes. If this was not you, ignore this email.\n\n` +
    `Banana Mystery Vault`,
  html:
    `<div style="font-family:Georgia,serif;max-width:420px;margin:auto;padding:24px;` +
    `border:2px solid #f7c33c;border-radius:16px;background:#0b1433;color:#f4ecd8;text-align:center">` +
    `<h2 style="color:#f7c33c;margin:0 0 8px">🍌 Banana Mystery Vault</h2>` +
    `<p>Hi ${username}, ${T.lead.charAt(0).toLowerCase() + T.lead.slice(1)}:</p>` +
    `<p style="font-size:2rem;letter-spacing:.3em;font-weight:bold;color:#f7c33c;margin:12px 0">${code}</p>` +
    `<p style="color:#a89bb8;font-size:.9rem">It works for ${minutes} minutes.<br>` +
    `If this was not you, ignore this email.</p></div>`
});

// Prints in the terminal whether real emails will work (called when the server starts)
async function status() {
  const m = missing();

  if (m.length) {
    console.log(
      '[EMAIL] PRACTICE MODE - no real emails are sent. Codes are printed in this terminal.\n' +
      '        Missing: ' + m.join('; ') + '.\n' +
      '        Fix it, then stop and start the server again.'
    );
    return { ok: false, practice: true };
  }

  try {
    if (provider() === 'brevo') {
      await brevo('/account');
      const f = parseFrom(process.env.MAIL_FROM || process.env.SMTP_USER);
      if (f.email.includes('@')) {
        console.log('[EMAIL] Ready - emails are sent through Brevo as ' + f.email);
      } else {
        console.log('[EMAIL] Brevo key works, but set MAIL_FROM to the sender email you verified in Brevo.');
      }
    } else {
      await makeTransport().verify();
      console.log('[EMAIL] Ready - emails are sent as ' +
        (process.env.MAIL_FROM || process.env.SMTP_USER) + ' through ' + process.env.SMTP_HOST);
    }
    return { ok: true };
  } catch (e) {
    console.error('[EMAIL] Cannot use the email service: ' + e.message + '\n        ' +
      (hint(e) || 'Check the email settings in the .env file.'));
    return { ok: false };
  }
}

async function sendCode(to, username, code, minutes, purpose = 'signup') {
  const T = TEXTS[purpose] || TEXTS.signup;
  const m = missing();

  // Practice mode: print the code in the terminal and say why no email was sent
  if (m.length) {
    console.log(`[EMAIL PRACTICE MODE - not emailed, missing ${m[0]}] ` +
                `${T.subject} for ${username} <${to}>: ${code}`);
    return { sent: false };
  }

  const mail = body(username, code, minutes, T);

  try {
    if (provider() === 'brevo') {
      const from = parseFrom(process.env.MAIL_FROM || process.env.SMTP_USER);
      await brevo('/smtp/email', {
        method: 'POST',
        body: JSON.stringify({
          sender: { name: from.name, email: from.email },
          to: [{ email: to, name: username }],
          subject: mail.subject,
          htmlContent: mail.html,
          textContent: mail.text
        })
      });
    } else {
      await makeTransport().sendMail({
        from: process.env.MAIL_FROM || process.env.SMTP_USER,
        to,
        subject: mail.subject,
        text: mail.text,
        html: mail.html
      });
    }
  } catch (e) {
    const h = hint(e);
    if (h) e.message += '  ->  ' + h;     // the reason appears in the server terminal
    throw e;
  }

  return { sent: true };
}

module.exports = { sendCode, status, missing, hint, parseFrom };    
