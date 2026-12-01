    
// ============================================================
// BANANA MYSTERY VAULT
// Gmail SMTP Email Verification System
// ============================================================

const nodemailer = require('nodemailer');

// ============================================================
// REQUIRED ENVIRONMENT VARIABLES
// ============================================================

const REQUIRED_ENV = [
    'SMTP_HOST',
    'SMTP_PORT',
    'SMTP_USER',
    'SMTP_PASS'
];

// ============================================================
// CHECK MISSING SETTINGS
// ============================================================

function missing() {
    return REQUIRED_ENV.filter(name => {
        return !process.env[name];
    });
}

// ============================================================
// HTML ESCAPE FUNCTION
// ============================================================

function escapeHtml(value) {
    return String(value || '').replace(/[&<>"']/g, ch => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    }[ch]));
}

// ============================================================
// CREATE GMAIL SMTP TRANSPORTER
// ============================================================

function createTransport() {

    const absent = missing();

    if (absent.length > 0) {
        throw new Error(
            'Missing email settings: ' + absent.join(', ')
        );
    }

    const port = Number(process.env.SMTP_PORT || 587);

    return nodemailer.createTransport({
        host: 'smtp.gmail.com',
        port: port,
        secure: false,
        requireTLS: true,

        auth: {
            user: process.env.SMTP_USER,
            pass: process.env.SMTP_PASS
        },

        tls: {
            minVersion: 'TLSv1.2'
        },

        connectionTimeout: 30000,
        greetingTimeout: 30000,
        socketTimeout: 30000
    });
}

// ============================================================
// EMAIL STATUS CHECK
// ============================================================

async function status() {

    const absent = missing();

    if (absent.length > 0) {

        console.warn(
            '[EMAIL] Missing settings:',
            absent.join(', ')
        );

        return false;
    }

    const transporter = createTransport();

    try {

        await transporter.verify();

        console.log(
            '[EMAIL] SUCCESS: Gmail SMTP is ready.'
        );

        return true;

    } catch (error) {
        console.error('[EMAIL] SMTP connection failed:', {
            message: error.message,
            code: error.code,
            command: error.command,
            response: error.response
        });

        return false;

    } finally {

        transporter.close();

    }
}

// ============================================================
// SEND EMAIL VERIFICATION CODE
// ============================================================

async function sendCode(
    to,
    username,
    code,
    minutes = 10,
    purpose = 'signup'
) {

    // Validate recipient
    if (
        !to ||
        !/^\S+@\S+\.\S+$/.test(String(to))
    ) {
        throw new Error(
            'A valid recipient email address is required.'
        );
    }

    // Validate six-digit OTP
    if (!/^\d{6}$/.test(String(code))) {

        throw new Error(
            'Verification code must contain exactly 6 digits.'
        );

    }

    const login = purpose === 'login';

    const safeName = escapeHtml(
        username || 'Explorer'
    );

    // Email subject
    const subject = login
        ? 'Your Banana Mystery Vault Login Code'
        : 'Your Banana Mystery Vault Verification Code';

    // Plain text email
    const text = `
Hello ${username || 'Explorer'},

Welcome to Banana Mystery Vault!

Your ${login ? 'login' : 'verification'} code is:

${code}

This code expires in ${minutes} minutes.

If you did not request this code, you can ignore this email.

Thank you,
Banana Mystery Vault Team
`;

    // HTML email
    const html = `
<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8">
<title>Banana Mystery Vault</title>
</head>

<body style="
    margin:0;
    padding:25px;
    background:#f5efe6;
    font-family:Arial,sans-serif;
">

<div style="
    max-width:550px;
    margin:auto;
    background:white;
    padding:30px;
    border-radius:12px;
    color:#2b2118;
">

    <h2 style="
        color:#8b5e3c;
        text-align:center;
    ">
        🍌 Banana Mystery Vault
    </h2>

    <h3 style="text-align:center;">
        ${login ? 'Login Verification' : 'Account Verification'}
    </h3>

    <p>Hello ${safeName},</p>

    <p>Your one-time verification code is:</p>

    <div style="
        background:#f7f0e5;
        padding:20px;
        text-align:center;
        border-radius:10px;
        margin:20px 0;
    ">

        <span style="
            font-size:32px;
            font-weight:bold;
            letter-spacing:8px;
            color:#8b5e3c;
        ">
            ${code}
        </span>

    </div>

    <p>
        This code expires in
        <strong>${minutes} minutes</strong>.
    </p>

    <p>
        If you did not request this code,
        you can safely ignore this email.
    </p>

    <hr style="
        border:0;
        border-top:1px solid #e5d7c4;
        margin:25px 0;
    ">

    <p style="
        text-align:center;
        color:#888;
        font-size:12px;
    ">
        Banana Mystery Vault
    </p>

</div>

</body>
</html>
`;

    // Create transporter
    const transporter = createTransport();

    try {

        // Send email
        const info = await transporter.sendMail({

            from:
                process.env.MAIL_FROM ||
                `Banana Mystery Vault <${process.env.SMTP_USER}>`,

            to: to,

            subject: subject,

            text: text,

            html: html

        });

        console.log(
            '[EMAIL] OTP email sent successfully:',
            info.messageId
        );

        return {
            sent: true,
            practice: false,
            messageId: info.messageId
        };

    } catch (error) {
        console.error('[EMAIL] Sending failed:', {
            message: error.message,
            code: error.code,
            command: error.command,
            response: error.response
        });

        throw error;

    } finally {

        transporter.close();

    }
}

// ============================================================
// EMAIL CONFIGURATION HINT
// ============================================================

function hint() {

    if (missing().length > 0) {
        return 'Gmail SMTP settings are incomplete.';
    }

    return 'Gmail SMTP settings are configured.';
}

// ============================================================
// EXPORT FUNCTIONS
// ============================================================

module.exports = {
    sendCode,
    status,
    missing,
    hint
};
