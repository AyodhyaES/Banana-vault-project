// Sends ONE test email so you can see if your email settings work.
//   node test-email.js your@email.com
require('dotenv').config();

const mailer = require('./mailer');

const to = process.argv[2];

if (!to) {
  console.log('Use:  node test-email.js your@email.com');
  process.exit(1);
}

(async () => {
  await mailer.status();                       // shows "Ready" or the reason it is not
  try {
    const r = await mailer.sendCode(to, 'Tester', '123456', 5, 'login');
    console.log(r.sent
      ? '\nOK - a test email was sent to ' + to + '. Check the inbox AND the spam folder.'
      : '\nNOT SENT - practice mode (see the [EMAIL] message above).');
    process.exit(0);
  } catch (e) {
    console.error('\nFAILED - ' + e.message);
    process.exit(1);
  }
})();
