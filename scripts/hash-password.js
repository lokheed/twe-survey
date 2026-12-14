'use strict';
// Usage: npm run hash-password -- "the admin password"
// Prints a line to paste into .env as ADMIN_PASSWORD_HASH.
const crypto = require('crypto');

const pw = process.argv[2];
if (!pw) {
  console.error('Usage: npm run hash-password -- "your admin password"');
  process.exit(1);
}
if (pw.length < 10) console.warn('Warning: use at least 10 characters for the admin password.');
const salt = crypto.randomBytes(16);
const hash = crypto.scryptSync(pw, salt, 64);
console.log(`ADMIN_PASSWORD_HASH=scrypt$${salt.toString('base64')}$${hash.toString('base64')}`);
