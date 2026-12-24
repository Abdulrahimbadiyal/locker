import bcrypt from 'bcryptjs';

export async function seedSuperAdmin(db, opts = {}) {
  const email = opts.email || process.env.SUPER_ADMIN_EMAIL || 'admin@locker.test';
  const password = opts.password || process.env.SUPER_ADMIN_PASSWORD || 'admin1234';
  const exists = await db.prepare('SELECT id FROM admins WHERE email=?').get(email);
  if (exists) return exists.id;
  const info = await db.prepare('INSERT INTO admins(email,password_hash,role,created_at) VALUES(?,?,?,?)')
    .run(email, bcrypt.hashSync(password, 10), 'super', new Date().toISOString());
  return info.lastInsertRowid;
}

// Demo store admins for testing the store-admin experience. Idempotent: creates a
// store + its store-admin login only when the login's email is not already present.
// These are demo credentials only; change or remove them before real use.
export async function seedDemoStores(db) {
  const now = new Date().toISOString();
  const demos = [
    { store: 'Demo Mobiles (Store 1)', phone: '9000000001', email: 'store1@locker.test', name: 'Demo Store 1 Admin' },
    { store: 'City Phone House (Store 2)', phone: '9000000002', email: 'store2@locker.test', name: 'Demo Store 2 Admin' },
  ];
  const password = process.env.DEMO_STORE_PASSWORD || 'store1234';
  const created = [];
  for (const d of demos) {
    if (await db.prepare('SELECT id FROM admins WHERE email=?').get(d.email)) continue;
    let store = await db.prepare('SELECT id FROM retailers WHERE name=?').get(d.store);
    if (!store) {
      const info = await db.prepare('INSERT INTO retailers(name,phone,created_at) VALUES(?,?,?)').run(d.store, d.phone, now);
      store = { id: Number(info.lastInsertRowid) };
    }
    await db.prepare('INSERT INTO admins(retailer_id,email,password_hash,role,created_at,permissions_json,name) VALUES(?,?,?,?,?,?,?)')
      .run(store.id, d.email, bcrypt.hashSync(password, 10), 'retailer', now, '[]', d.name);
    created.push(d.email);
  }
  if (created.length) console.log(`seeded demo store admins (password "${password}"): ${created.join(', ')}`);
  return created;
}
