const crypto = require('crypto');

const KEY_LENGTH = 64;

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, KEY_LENGTH, (err, derived) => {
      if (err) reject(err);
      else resolve(`scrypt$${salt}$${derived.toString('hex')}`);
    });
  });
}

function verifyPassword(password, stored) {
  return new Promise((resolve, reject) => {
    if (!stored || typeof stored !== 'string') return resolve(false);
    const parts = stored.split('$');
    if (parts.length !== 3 || parts[0] !== 'scrypt' || !parts[1] || !parts[2]) {
      return resolve(false);
    }
    const salt = parts[1];
    let expected;
    try {
      expected = Buffer.from(parts[2], 'hex');
    } catch (err) {
      return resolve(false);
    }
    if (expected.length !== KEY_LENGTH) return resolve(false);
    crypto.scrypt(password, salt, KEY_LENGTH, (err, derived) => {
      if (err) reject(err);
      else resolve(crypto.timingSafeEqual(expected, derived));
    });
  });
}

module.exports = {
  hashPassword,
  verifyPassword
};
