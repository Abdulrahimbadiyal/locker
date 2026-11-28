import bcrypt from 'bcryptjs';

export function seedSuperAdmin(db, opts = {}) {
  const email = opts.email || process.env.SUPER_ADMIN_EMAIL || 'admin@locker.test';
  const password = opts.password || process.env.SUPER_ADMIN_PASSWORD || 'admin1234';
  const exists = db.prepare('SELECT id FROM admins WHERE email=?').get(email);
  if (exists) return exists.id;
  const info = db.prepare('INSERT INTO admins(email,password_hash,role,created_at) VALUES(?,?,?,?)')
    .run(email, bcrypt.hashSync(password, 10), 'super', new Date().toISOString());
  return info.lastInsertRowid;
}
