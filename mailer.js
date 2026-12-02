    
// ============================================================
// BANANA MYSTERY VAULT
// Gmail SMTP Email Verification System
// ============================================================

const nodemailer = require('nodemailer');

const REQUIRED_ENV = ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS'];

function missing() {
    return REQUIRED_ENV.filter(name => !process.env[name]);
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
        "'": '&#39;"'
    }[ch]));
}

// ============================================================
// CREATE GMAIL SMTP TRANSPORTER
// ============================================================

function createTransport() {

    const absent = missing();

    if (absent.length > 0) {
        throw new Error('Missing email settings: ' + absent.join(', '));
    }

    const port = Number(process.env.SMTP_PORT || 587);

    return nodemailer.createTransport({
        host: process.env.SMTP_HOST || 'smtp.gmail.com',
        port: Number(process.env.SMTP_PORT || 587),
        secure: false,
        requireTLS: true,

        auth: {
            user: process.env.SMTP_USER,
            pass: process.env.SMTP_PASS
        },
        tls: { minVersion: 'TLSv1.2' },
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
        console.warn('[EMAIL] Missing settings:', absent.join(', '));
        return false;
    }

    const transporter = createTransport();

    try {

        await transporter.verify();
        console.log('[EMAIL] SUCCESS: Gmail SMTP is ready.');
        return true;

    } catch (error) {
        console.error('[EMAIL] SMTP connection failed:', error.message);
        return false;

    } finally {

        transporter.close();

    }
}

// ============================================================
// SEND EMAIL VERIFICATION CODE
// ============================================================

async function sendCode(to, username, code, minutes = 10, purpose = 'signup') {
    if (!to || !/^\S+@\S+\.\S+$/.test(String(to))) {
        throw new Error('A valid recipient email address is required.');
    }

    // Validate six-digit OTP
    if (!/^\d{6}$/.test(String(code))) {

        throw new Error(
            'Verification code must contain exactly 6 digits.'
        );

    }

    const login = purpose === 'login';
    const safeName = escapeHtml(username || 'Explorer');
    const subject = login
        ? 'Your Banana Mystery Vault Login Code'
        : 'Your Banana Mystery Vault Verification Code';

    const text = `Hello ${username || 'Explorer'},\n\nYour ${login ? 'login' : 'verification'} code is: ${code}\n\nThis code expires in ${minutes} minutes.`;

    // HTML email
    const html = `
        <div style="font-family:sans-serif;max-width:600px;margin:auto">
            <h2 style="color:#f7c33c">🍌 Banana Mystery Vault</h2>
            <p><b>${login ? 'Login Verification' : 'Account Verification'}</b></p>
            <p>Hello ${safeName},</p>
            <p>Your one-time verification code is:</p>
            <h1 style="letter-spacing:5px;background:#f7c33c;color:#000;padding:20px;text-align:center">${code}</h1>
            <p>This code expires in <b>${minutes} minutes</b>.</p>
        </div>
    `;

    // Create transporter
    const transporter = createTransport();

    try {

        // Send email
        const info = await transporter.sendMail({
            from: process.env.MAIL_FROM || `Banana Mystery Vault <${process.env.SMTP_USER}>`,
            to: to,

            subject: subject,

            text: text,

            html: html

        });
        console.log('[EMAIL] OTP email sent successfully:', info.messageId);
        return { sent: true, practice: false, messageId: info.messageId };
    } catch (error) {
        console.error('[EMAIL] Sending failed:', error.message);
        throw error;

    } finally {

        transporter.close();

    }
}

module.exports = { sendCode, status, missing };