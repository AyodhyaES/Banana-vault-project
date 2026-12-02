
// ============================================================
// BANANA MYSTERY VAULT - MAILER.JS
// Sends real email verification and login OTP codes using Gmail
// No practice mode and no OTP printing in the terminal.
// ============================================================

const nodemailer = require('nodemailer');

const SMTP_HOST = process.env.SMTP_HOST || 'smtp.gmail.com';
const SMTP_PORT = Number(process.env.SMTP_PORT || 587);
const SMTP_USER = process.env.SMTP_USER;
const SMTP_PASS = process.env.SMTP_PASS;
const MAIL_FROM = process.env.MAIL_FROM || SMTP_USER;

// Validate email configuration
function validateConfig() {
    if (!SMTP_USER || !SMTP_PASS) {
        throw new Error(
            'Email configuration missing. Set SMTP_USER and SMTP_PASS in .env.'
        );
    }

    if (![465, 587].includes(SMTP_PORT)) {
        throw new Error('SMTP_PORT must be 465 or 587.');
    }
}

// Create Gmail transporter
function createTransporter() {
    validateConfig();

    return nodemailer.createTransport({
        host: SMTP_HOST,
        port: SMTP_PORT,
        secure: SMTP_PORT === 465,
        auth: {
            user: SMTP_USER,
            pass: SMTP_PASS
        }
    });
}

// Escape HTML to prevent unsafe email content
function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, character => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    })[character]);
}

// Send verification or login OTP email
async function sendCode(to, username, code, minutes, purpose = 'verification') {
    if (!to || !String(to).includes('@')) {
        throw new Error('A valid recipient email address is required.');
    }

    if (!/^\d{6}$/.test(String(code))) {
        throw new Error('The verification code must contain six digits.');
    }

    const safeUsername = escapeHtml(username || 'Player');
    const safeCode = escapeHtml(code);
    const safeMinutes = Number(minutes) || 5;

    const isLogin = purpose.toLowerCase().includes('login');

    const subject = isLogin
        ? 'Your Banana Mystery Vault login code'
        : 'Your Banana Mystery Vault verification code';

    const heading = isLogin
        ? 'Login Verification'
        : 'Email Verification';

    const message = isLogin
        ? 'Use this code to complete your login.'
        : 'Use this code to verify your email address.';

    const transporter = createTransporter();

    await transporter.sendMail({
        from: {
            name: 'Banana Mystery Vault',
            address: MAIL_FROM
        },
        to: String(to).trim(),
        subject,

        text:
            `Hello ${username || 'Player'},\n\n` +
            `${message}\n\n` +
            `Your one-time verification code is: ${code}\n\n` +
            `This code expires in ${safeMinutes} minutes.\n\n` +
            `If you did not request this code, please ignore this email.\n\n` +
            `Banana Mystery Vault`,

        html: `
            <!DOCTYPE html>
            <html>
            <body style="
                margin:0;
                padding:30px;
                background:#10172d;
                font-family:Arial,sans-serif;
                color:#f4ecd8;
            ">
                <div style="
                    max-width:440px;
                    margin:auto;
                    padding:30px;
                    border:2px solid #f7c33c;
                    border-radius:18px;
                    background:#17213d;
                    text-align:center;
                ">
                    <h1 style="color:#f7c33c;">
                        🍌 Banana Mystery Vault
                    </h1>

                    <h2>${heading}</h2>

                    <p>Hello ${safeUsername},</p>

                    <p>${message}</p>

                    <div style="
                        margin:25px 0;
                        padding:18px;
                        background:#0b1433;
                        border-radius:12px;
                        color:#f7c33c;
                        font-size:32px;
                        font-weight:bold;
                        letter-spacing:8px;
                    ">
                        ${safeCode}
                    </div>

                    <p style="color:#c8c2d5;">
                        This code expires in
                        <strong>${safeMinutes} minutes</strong>.
                    </p>

                    <p style="
                        margin-top:25px;
                        font-size:12px;
                        color:#aaa;
                    ">
                        If you did not request this code,
                        please ignore this email.
                    </p>
                </div>
            </body>
            </html>
        `
    });

    return { sent: true };
}

module.exports = { sendCode };
