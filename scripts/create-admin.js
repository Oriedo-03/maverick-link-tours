require('dotenv').config();

const bcrypt = require('bcrypt');
const db = require('../db');

function prompt(label, hideInput) {
  const input = process.stdin;
  if (!input.isTTY || typeof input.setRawMode !== 'function') {
    return Promise.reject(new Error('Run npm run create-admin from an interactive terminal.'));
  }

  return new Promise((resolve, reject) => {
    let value = '';
    process.stdout.write(label);
    input.setEncoding('utf8');
    input.setRawMode(true);
    input.resume();
    const onData = character => {
      if (character === '\u0003') {
        input.removeListener('data', onData);
        input.setRawMode(false);
        process.stdout.write('\n');
        return reject(new Error('Admin creation cancelled.'));
      }
      if (character === '\r' || character === '\n') {
        input.removeListener('data', onData);
        input.setRawMode(false);
        process.stdout.write('\n');
        return resolve(value);
      }
      if (character === '\u007f' || character === '\b') {
        if (value.length) {
          value = value.slice(0, -1);
          process.stdout.write('\b \b');
        }
        return;
      }
      if (character >= ' ' && character !== '\u007f') {
        value += character;
        process.stdout.write(hideInput ? '*' : character);
      }
    };
    input.on('data', onData);
  });
}

async function main() {
  try {
    const email = (await prompt('Admin email: ', false)).trim().toLowerCase();
    const password = await prompt('Password (minimum 12 characters): ', true);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 160) {
      throw new Error('Enter a valid email address (maximum 160 characters).');
    }
    if (password.length < 12 || password.length > 200) {
      throw new Error('Password must be between 12 and 200 characters.');
    }
    if (db.prepare('SELECT 1 FROM admins WHERE email = ?').get(email)) {
      throw new Error('An admin with that email already exists.');
    }

    const passwordHash = await bcrypt.hash(password, 12);
    db.prepare('INSERT INTO admins (email, password_hash, created_at) VALUES (?, ?, ?)')
      .run(email, passwordHash, new Date().toISOString());
    console.log(`Admin created for ${email}.`);
  } finally {
    db.close();
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
