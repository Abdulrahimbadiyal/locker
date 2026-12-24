import { DatabaseSync } from 'node:sqlite';

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS retailers (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, phone TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS admins (
  id INTEGER PRIMARY KEY, retailer_id INTEGER REFERENCES retailers(id),
  email TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('super','retailer','staff')), created_at TEXT NOT NULL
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
  type TEXT NOT NULL CHECK(type IN ('LOCK','UNLOCK','PING','REMIND','ALARM','SET_MESSAGE','RELEASE')), payload_json TEXT,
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
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY, device_id INTEGER NOT NULL REFERENCES devices(id),
  instalment_id INTEGER REFERENCES instalments(id),
  channel TEXT NOT NULL CHECK(channel IN ('push','sms')),
  stage TEXT NOT NULL, template TEXT NOT NULL, data_json TEXT,
  created_at TEXT NOT NULL, sent_at TEXT,
  status TEXT NOT NULL CHECK(status IN ('pending','delivered','sent')) DEFAULT 'pending'
);
CREATE UNIQUE INDEX IF NOT EXISTS notifications_inst_stage ON notifications(instalment_id, stage);
CREATE TABLE IF NOT EXISTS customers (
  id INTEGER PRIMARY KEY, retailer_id INTEGER NOT NULL REFERENCES retailers(id),
  name TEXT NOT NULL, phone TEXT, address TEXT,
  pan_enc TEXT, pan_last4 TEXT, aadhaar_enc TEXT, aadhaar_last4 TEXT,
  created_by INTEGER, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY, value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS device_locations (
  id INTEGER PRIMARY KEY, device_id INTEGER NOT NULL REFERENCES devices(id),
  lat REAL NOT NULL, lng REAL NOT NULL, accuracy REAL, at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS device_locations_dev ON device_locations(device_id, id);
CREATE TABLE IF NOT EXISTS pushed_apks (
  id TEXT PRIMARY KEY, label TEXT, package TEXT, size INTEGER,
  uploaded_by INTEGER, created_at TEXT NOT NULL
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
  if (!devCols.includes('manual_unlock_at')) {
    db.exec('ALTER TABLE devices ADD COLUMN manual_unlock_at TEXT');
  }
  // Phase 4: restrictions policy and SIM-change tracking
  if (!devCols.includes('restrictions_json')) db.exec("ALTER TABLE devices ADD COLUMN restrictions_json TEXT NOT NULL DEFAULT '{}'");
  if (!devCols.includes('last_sim')) db.exec('ALTER TABLE devices ADD COLUMN last_sim TEXT');
  if (!devCols.includes('sim_changed_at')) db.exec('ALTER TABLE devices ADD COLUMN sim_changed_at TEXT');
  // Phase 5: last known location and per-device SMS secret (hash only)
  if (!devCols.includes('last_lat')) db.exec('ALTER TABLE devices ADD COLUMN last_lat REAL');
  if (!devCols.includes('last_lng')) db.exec('ALTER TABLE devices ADD COLUMN last_lng REAL');
  if (!devCols.includes('last_loc_at')) db.exec('ALTER TABLE devices ADD COLUMN last_loc_at TEXT');
  if (!devCols.includes('sms_secret_hash')) db.exec('ALTER TABLE devices ADD COLUMN sms_secret_hash TEXT');
  // Loan acknowledgement and control verification: what the device last reported
  if (!devCols.includes('device_owner')) db.exec('ALTER TABLE devices ADD COLUMN device_owner INTEGER');
  if (!devCols.includes('app_version')) db.exec('ALTER TABLE devices ADD COLUMN app_version TEXT');
  if (!devCols.includes('applied_json')) db.exec('ALTER TABLE devices ADD COLUMN applied_json TEXT');
  // Per-device control set chosen by the admin when adding the device (null = all enabled).
  if (!devCols.includes('controls_json')) db.exec('ALTER TABLE devices ADD COLUMN controls_json TEXT');
  // Service type: 'emi' (EMI Phone Controller) or 'tracker' (Phone Tracker). Default 'emi'.
  if (!devCols.includes('service_type')) db.exec("ALTER TABLE devices ADD COLUMN service_type TEXT NOT NULL DEFAULT 'emi'");
  const conCols = db.prepare('PRAGMA table_info(consents)').all().map(c => c.name);
  if (!conCols.includes('ack_json')) db.exec('ALTER TABLE consents ADD COLUMN ack_json TEXT');
  // Customer accounts, IMEI binding, release
  for (const [c, ddl] of [['customer_id', 'INTEGER'], ['reported_imei', 'TEXT'], ['released_at', 'TEXT'], ['admin_active', 'INTEGER'], ['permissions_json', 'TEXT']]) {
    if (!devCols.includes(c)) db.exec(`ALTER TABLE devices ADD COLUMN ${c} ${ddl}`);
  }
  // EMI generator: interest, processing fee and the principal/interest split of each instalment
  const planCols = db.prepare('PRAGMA table_info(emi_plans)').all().map(c => c.name);
  for (const [c, ddl] of [['principal', 'INTEGER'], ['annual_rate_pct', 'REAL NOT NULL DEFAULT 0'], ['interest_type', "TEXT NOT NULL DEFAULT 'none'"],
    ['processing_fee', 'INTEGER NOT NULL DEFAULT 0'], ['fee_financed', 'INTEGER NOT NULL DEFAULT 0']]) {
    if (!planCols.includes(c)) db.exec(`ALTER TABLE emi_plans ADD COLUMN ${c} ${ddl}`);
  }
  const instCols = db.prepare('PRAGMA table_info(instalments)').all().map(c => c.name);
  for (const c of ['principal', 'interest']) if (!instCols.includes(c)) db.exec(`ALTER TABLE instalments ADD COLUMN ${c} INTEGER`);
  // Team access granted by the super admin, on top of the role
  const admCols = db.prepare('PRAGMA table_info(admins)').all().map(c => c.name);
  if (!admCols.includes('permissions_json')) db.exec("ALTER TABLE admins ADD COLUMN permissions_json TEXT NOT NULL DEFAULT '[]'");
  if (!admCols.includes('name')) db.exec('ALTER TABLE admins ADD COLUMN name TEXT');
  // Phase 3: per-retailer automation overrides (NULL = inherit the global settings rows)
  const retCols = db.prepare('PRAGMA table_info(retailers)').all().map(c => c.name);
  if (!retCols.includes('auto_lock_enabled')) db.exec('ALTER TABLE retailers ADD COLUMN auto_lock_enabled INTEGER');
  if (!retCols.includes('auto_lock_grace_days')) db.exec('ALTER TABLE retailers ADD COLUMN auto_lock_grace_days INTEGER');
  db.exec("INSERT OR IGNORE INTO settings(key,value) VALUES('auto_lock_enabled','0'),('auto_lock_grace_days','3')");
  // Phase 3: widen the commands.type CHECK (SQLite cannot alter a CHECK, so rebuild once)
  const cmdSql = db.prepare("SELECT sql FROM sqlite_master WHERE name='commands'").get().sql;
  if (!cmdSql.includes('RELEASE')) {
    db.exec('PRAGMA foreign_keys = OFF');
    db.transaction(() => db.exec(`ALTER TABLE commands RENAME TO commands_old;
      CREATE TABLE commands (
        id INTEGER PRIMARY KEY, device_id INTEGER NOT NULL REFERENCES devices(id),
        type TEXT NOT NULL CHECK(type IN ('LOCK','UNLOCK','PING','REMIND','ALARM','SET_MESSAGE','RELEASE')), payload_json TEXT,
        status TEXT NOT NULL CHECK(status IN ('pending','sent','acked')) DEFAULT 'pending',
        created_at TEXT NOT NULL, acked_at TEXT, result_json TEXT
      );
      INSERT INTO commands SELECT id,device_id,type,payload_json,status,created_at,acked_at,result_json FROM commands_old;
      DROP TABLE commands_old;`))();
    db.exec('PRAGMA foreign_keys = ON');
  }
  // App icons: a small base64 PNG per app so the console/admin app show real icons.
  const appCols = db.prepare('PRAGMA table_info(device_apps)').all().map(c => c.name);
  if (!appCols.includes('icon')) {
    db.exec('ALTER TABLE device_apps ADD COLUMN icon TEXT');
  }
  // Admin-pushed app install/update: widen the commands.type CHECK to allow INSTALL_APP (rebuild once).
  const cmdSql2 = db.prepare("SELECT sql FROM sqlite_master WHERE name='commands'").get().sql;
  if (!cmdSql2.includes('INSTALL_APP')) {
    db.exec('PRAGMA foreign_keys = OFF');
    db.transaction(() => db.exec(`ALTER TABLE commands RENAME TO commands_old;
      CREATE TABLE commands (
        id INTEGER PRIMARY KEY, device_id INTEGER NOT NULL REFERENCES devices(id),
        type TEXT NOT NULL CHECK(type IN ('LOCK','UNLOCK','PING','REMIND','ALARM','SET_MESSAGE','RELEASE','INSTALL_APP')), payload_json TEXT,
        status TEXT NOT NULL CHECK(status IN ('pending','sent','acked')) DEFAULT 'pending',
        created_at TEXT NOT NULL, acked_at TEXT, result_json TEXT
      );
      INSERT INTO commands SELECT id,device_id,type,payload_json,status,created_at,acked_at,result_json FROM commands_old;
      DROP TABLE commands_old;`))();
    db.exec('PRAGMA foreign_keys = ON');
  }
  // Phase 6: widen admins.role CHECK to allow 'staff' (rebuild once)
  const admSql = db.prepare("SELECT sql FROM sqlite_master WHERE name='admins'").get().sql;
  if (!admSql.includes("'staff'")) {
    db.exec('PRAGMA foreign_keys = OFF');
    db.transaction(() => db.exec(`ALTER TABLE admins RENAME TO admins_old;
      CREATE TABLE admins (
        id INTEGER PRIMARY KEY, retailer_id INTEGER REFERENCES retailers(id),
        email TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL,
        role TEXT NOT NULL CHECK(role IN ('super','retailer','staff')), created_at TEXT NOT NULL,
        permissions_json TEXT NOT NULL DEFAULT '[]', name TEXT
      );
      INSERT INTO admins(id,retailer_id,email,password_hash,role,created_at) SELECT id,retailer_id,email,password_hash,role,created_at FROM admins_old;
      DROP TABLE admins_old;`))();
    db.exec('PRAGMA foreign_keys = ON');
  }
  return db;
}
