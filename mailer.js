// BANANA MYSTERY VAULT - MAILER.JS
// Sends verification and login codes through Gmail SMTP.
// Never logs or returns the OTP itself.

const nodemailer = require('nodemailer');

function getConfig() {
    const user = String(process.env.SMTP_USER || '').trim();
    const pass = String(process.env.SMTP_PASS || '').replace(/\s/g, '');
    const host = String(process.env.SMTP_HOST || 'smtp.gmail.com').trim();
    const port = Number(process.env.SMTP_PORT || 587);
    const from = String(process.env.MAIL_FROM || user).trim();

    if (!user || !pass) {
        throw new Error('Email configuration missing: set SMTP_USER and SMTP_PASS.');
    }
    if (![465, 587].includes(port)) {
        throw new Error('SMTP_PORT must be 465 or 587.');
    }
    if (!from || !from.includes('@')) {
        throw new Error('MAIL_FROM must be a valid email address.');
    }
    return { user, pass, host, port, from };
}

function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, character => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[character]);
}

async function sendCode(to, username, code, minutes, purpose = 'verification') {
    const recipient = String(to || '').trim();
    const otp = String(code || '');

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) {
        throw new Error('A valid recipient email address is required.');
    }
    if (!/^\d{6}$/.test(otp)) {
        throw new Error('The verification code must contain six digits.');
    }

    const config = getConfig();
    const safeUsername = escapeHtml(username || 'Player');
    const safeMinutes = Math.max(1, Number(minutes) || 5);
    const isLogin = String(purpose).toLowerCase().includes('login');
    const subject = isLogin
        ? 'Your Banana Mystery Vault login code'
        : 'Your Banana Mystery Vault verification code';
    const heading = isLogin ? 'Login Verification' : 'Email Verification';
    const message = isLogin
        ? 'Use this code to complete your login.'
        : 'Use this code to verify your email address.';

    const transporter = nodemailer.createTransport({
        host: config.host,
        port: config.port,
        secure: config.port === 465,
        auth: { user: config.user, pass: config.pass },
        tls: { minVersion: 'TLSv1.2' },
        connectionTimeout: 15000,
        greetingTimeout: 15000,
        socketTimeout: 20000
    });

    try {
        await transporter.verify();

        const info = await transporter.sendMail({
            from: { name: 'Banana Mystery Vault', address: config.from },
            to: recipient,
            subject,
            text:
                `Hello ${username || 'Player'},\n\n${message}\n\n` +
                `Your one-time verification code is: ${otp}\n\n` +
                `This code expires in ${safeMinutes} minutes.\n\n` +
                'If you did not request this code, please ignore this email.\n\n' +
                'Banana Mystery Vault',
            html: `
                <!DOCTYPE html>
                <html><body style="margin:0;padding:30px;background:#10172d;font-family:Arial,sans-serif;color:#f4ecd8;">
                    <div style="max-width:440px;margin:auto;padding:30px;border:2px solid #f7c33c;border-radius:18px;background:#17213d;text-align:center;">
                        <h1 style="color:#f7c33c;">🍌 Banana Mystery Vault</h1>
                        <h2>${heading}</h2>
                        <p>Hello ${safeUsername},</p><p>${message}</p>
                        <div style="margin:25px 0;padding:18px;background:#0b1433;border-radius:12px;color:#f7c33c;font-size:32px;font-weight:bold;letter-spacing:8px;">${otp}</div>
                        <p style="color:#c8c2d5;">This code expires in <strong>${safeMinutes} minutes</strong>.</p>
                        <p style="margin-top:25px;font-size:12px;color:#aaa;">If you did not request this code, please ignore this email.</p>
                    </div>
                </body></html>`
        });

        const accepted = Array.isArray(info.accepted) ? info.accepted : [];
        if (!accepted.some(address => String(address).toLowerCase() === recipient.toLowerCase())) {
            throw new Error('SMTP did not accept the recipient address.');
        }
        return { sent: true };
    } catch (error) {
        console.error('[MAILER SMTP ERROR]', {
            code: error.code || 'UNKNOWN',
            responseCode: error.responseCode || null,
            message: error.message
        });
        throw new Error('Gmail SMTP could not send the email. Check server logs and SMTP settings.');
    } finally {
        transporter.close();
    }
}

module.exports = { sendCode };
