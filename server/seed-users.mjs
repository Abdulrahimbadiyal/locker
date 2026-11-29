// Idempotently seed the two super-admin logins. Run with the production DB_PATH set.
// The password comes from the environment (server .env: SUPER_ADMIN_PASSWORD) and
// is never stored in the repo.
import bcrypt from 'bcryptjs';
import { openDb } from './src/db.js';

const PASSWORD = process.env.SEED_PASSWORD || process.env.SUPER_ADMIN_PASSWORD;
if (!PASSWORD) {
  console.error('Set SUPER_ADMIN_PASSWORD (or SEED_PASSWORD) to seed the super admins.');
  process.exit(1);
}
const users = ['shaik.ali', 'abdul.rahim'];
const db = openDb();
for (const email of users) {
  const exists = db.prepare('SELECT id FROM admins WHERE email=?').get(email);
  if (exists) { console.log('exists:', email); continue; }
  db.prepare('INSERT INTO admins(email,password_hash,role,created_at) VALUES(?,?,?,?)')
    .run(email, bcrypt.hashSync(PASSWORD, 10), 'super', new Date().toISOString());
  console.log('created super admin:', email);
}
console.log('admins:', db.prepare('SELECT email,role FROM admins').all());
