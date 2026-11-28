import { DatabaseSync } from 'node:sqlite';

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS retailers (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, phone TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS admins (
  id INTEGER PRIMARY KEY, retailer_id INTEGER REFERENCES retailers(id),
  email TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('super','retailer')), created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS license_keys (
  id INTEGER PRIMARY KEY, key TEXT UNIQUE NOT NULL,
  retailer_id INTEGER REFERENCES retailers(id),
  status TEXT NOT NULL CHECK(status IN ('unused','assigned','activated')) DEFAULT 'unused',
  device_id INTEGER REFERENCES devices(id), created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS devices (
  id INTEGER PRIMARY KEY, retailer_id INTEGER NOT NULL REFERENCES retailers(id),
  imei TEXT, model TEXT, phone_number TEXT,
  status TEXT NOT NULL CHECK(status IN ('unlocked','locked')) DEFAULT 'unlocked',
  online_last_seen TEXT, enrolled_at TEXT, device_token_hash TEXT,
  lock_message TEXT, contact_number TEXT,
  reported_locked INTEGER, reported_at TEXT
);
CREATE TABLE IF NOT EXISTS emi_plans (
  id INTEGER PRIMARY KEY, device_id INTEGER NOT NULL REFERENCES devices(id),
  total_price INTEGER NOT NULL, down_payment INTEGER NOT NULL,
  instalment_amount INTEGER NOT NULL, months INTEGER NOT NULL, start_date TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS instalments (
  id INTEGER PRIMARY KEY, plan_id INTEGER NOT NULL REFERENCES emi_plans(id),
  seq INTEGER NOT NULL, due_date TEXT NOT NULL, amount INTEGER NOT NULL,
  paid_at TEXT, status TEXT NOT NULL CHECK(status IN ('due','paid','overdue')) DEFAULT 'due'
);
CREATE TABLE IF NOT EXISTS commands (
  id INTEGER PRIMARY KEY, device_id INTEGER NOT NULL REFERENCES devices(id),
  type TEXT NOT NULL CHECK(type IN ('LOCK','UNLOCK','PING')), payload_json TEXT,
  status TEXT NOT NULL CHECK(status IN ('pending','sent','acked')) DEFAULT 'pending',
  created_at TEXT NOT NULL, acked_at TEXT, result_json TEXT
);
CREATE TABLE IF NOT EXISTS consents (
  id INTEGER PRIMARY KEY, device_id INTEGER NOT NULL REFERENCES devices(id),
  customer_name TEXT, agreed INTEGER NOT NULL, signature_text TEXT,
  agreed_at TEXT NOT NULL, terms_version TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY, device_id INTEGER REFERENCES devices(id),
  actor TEXT, kind TEXT NOT NULL, detail_json TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS device_apps (
  device_id INTEGER NOT NULL,
  package TEXT NOT NULL,
  label TEXT,
  is_system INTEGER NOT NULL DEFAULT 0,
  reported_at TEXT NOT NULL,
  PRIMARY KEY (device_id, package)
);
CREATE TABLE IF NOT EXISTS blocked_apps (
  device_id INTEGER NOT NULL,
  package TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (device_id, package)
);
`;

// Driver: Node's built-in node:sqlite (better-sqlite3 failed to compile on Node 26).
// Adds better-sqlite3 style helpers (pragma, transaction) so callers are driver-agnostic.
export function openDb(path = process.env.DB_PATH || 'locker.sqlite') {
  const db = new DatabaseSync(path);

  db.pragma = (stmt, opts = {}) => {
    const [name, value] = stmt.split('=').map(s => s.trim());
    if (value !== undefined) {
      db.exec(`PRAGMA ${name} = ${value}`);
      return undefined;
    }
    const row = db.prepare(`PRAGMA ${name}`).get();
    if (opts.simple) return row ? Object.values(row)[0] : undefined;
    return row;
  };

  db.transaction = (fn) => (...args) => {
    db.exec('BEGIN');
    try {
      const result = fn(...args);
      db.exec('COMMIT');
      return result;
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  };

  db.pragma('foreign_keys = ON');
  db.exec(SCHEMA);
  for (const col of ['reported_locked INTEGER', 'reported_at TEXT']) {
    try { db.exec(`ALTER TABLE devices ADD COLUMN ${col}`); } catch (e) { /* already exists */ }
  }
  const devCols = db.prepare('PRAGMA table_info(devices)').all().map(c => c.name);
  if (!devCols.includes('camera_disabled')) {
    db.exec('ALTER TABLE devices ADD COLUMN camera_disabled INTEGER NOT NULL DEFAULT 0');
  }
  return db;
}
