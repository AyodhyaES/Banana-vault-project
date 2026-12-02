
require('dotenv').config();

const mailer = require('./mailer');

const recipient = process.argv[2];

if (!recipient) {
  console.log('Usage: node test-email.js your-email@example.com');
  process.exit(1);
}

async function testEmail() {
  try {
    const result = await mailer.sendCode(
      recipient,
      'Test Player',
      '123456',
      5,
      'login'
    );

    if (result.sent) {
      console.log('SUCCESS: Test email sent.');
    } else {
      console.log('FAILED: Email was not sent. Check SMTP settings.');
    }
  } catch (error) {
    console.error('EMAIL ERROR:', error.message);
  }
}

testEmail();
