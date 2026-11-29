// Create or ensure a super-admin login, idempotently.
// Username and password come from CLI args or from the NEW_ADMIN_USER /
// NEW_ADMIN_PASS environment variables. The password is never stored in the
// repo; pass it at run time. Run with the production DB_PATH set (source .env).
//   node create-admin.mjs <username> <password>
//   NEW_ADMIN_USER=admin NEW_ADMIN_PASS='secret' node create-admin.mjs
import bcrypt from 'bcryptjs';
import { openDb } from './src/db.js';

const username = process.argv[2] || process.env.NEW_ADMIN_USER;
const password = process.argv[3] || process.env.NEW_ADMIN_PASS;

if (!username || !password) {
  console.error('usage: node create-admin.mjs <username> <password>');
  console.error('   or: NEW_ADMIN_USER=... NEW_ADMIN_PASS=... node create-admin.mjs');
  process.exit(1);
}

const db = openDb();
const exists = db.prepare('SELECT id FROM admins WHERE email=?').get(username);
if (exists) {
  console.log('admin already exists:', username);
} else {
  db.prepare('INSERT INTO admins(email,password_hash,role,created_at) VALUES(?,?,?,?)')
    .run(username, bcrypt.hashSync(password, 10), 'super', new Date().toISOString());
  console.log('created super admin:', username);
}
console.log('admins:', db.prepare('SELECT email,role FROM admins').all());
