import mysql from 'mysql2/promise';

// MySQL schema in final form. Because Hostinger uses a fresh database, every column
// the old SQLite migrations added is declared here directly — no ALTER/rebuild steps.
// TEXT columns that take part in a PRIMARY KEY / UNIQUE / INDEX are VARCHAR (MySQL needs
// a length to index them). Foreign-key constraints are omitted (the app manages relations).
export const SCHEMA = `
CREATE TABLE IF NOT EXISTS retailers (
  id INT AUTO_INCREMENT PRIMARY KEY, name TEXT NOT NULL, phone VARCHAR(32), created_at VARCHAR(40) NOT NULL,
  auto_lock_enabled TINYINT, auto_lock_grace_days INT
);
CREATE TABLE IF NOT EXISTS admins (
  id INT AUTO_INCREMENT PRIMARY KEY, retailer_id INT,
  email VARCHAR(255) UNIQUE NOT NULL, password_hash TEXT NOT NULL,
  role VARCHAR(16) NOT NULL, created_at VARCHAR(40) NOT NULL,
  permissions_json VARCHAR(2000) NOT NULL DEFAULT '[]', name VARCHAR(120)
);
CREATE TABLE IF NOT EXISTS license_keys (
  id INT AUTO_INCREMENT PRIMARY KEY, \`key\` VARCHAR(64) UNIQUE NOT NULL,
  retailer_id INT,
  status VARCHAR(16) NOT NULL DEFAULT 'unused',
  device_id INT, created_at VARCHAR(40) NOT NULL
);
CREATE TABLE IF NOT EXISTS devices (
  id INT AUTO_INCREMENT PRIMARY KEY, retailer_id INT NOT NULL,
  imei VARCHAR(32), model VARCHAR(120), phone_number VARCHAR(32),
  status VARCHAR(16) NOT NULL DEFAULT 'unlocked',
  online_last_seen VARCHAR(40), enrolled_at VARCHAR(40), device_token_hash TEXT,
  lock_message TEXT, contact_number VARCHAR(32),
  reported_locked TINYINT, reported_at VARCHAR(40),
  camera_disabled TINYINT NOT NULL DEFAULT 0, manual_unlock_at VARCHAR(40),
  restrictions_json VARCHAR(2000) NOT NULL DEFAULT '{}', last_sim TEXT, sim_changed_at VARCHAR(40),
  last_lat DOUBLE, last_lng DOUBLE, last_loc_at VARCHAR(40), sms_secret_hash TEXT,
  device_owner TINYINT, app_version VARCHAR(40), applied_json TEXT, controls_json TEXT,
  service_type VARCHAR(16) NOT NULL DEFAULT 'emi',
  customer_id INT, reported_imei VARCHAR(32), released_at VARCHAR(40),
  admin_active TINYINT, permissions_json TEXT
);
CREATE TABLE IF NOT EXISTS emi_plans (
  id INT AUTO_INCREMENT PRIMARY KEY, device_id INT NOT NULL,
  total_price BIGINT NOT NULL, down_payment BIGINT NOT NULL,
  instalment_amount BIGINT NOT NULL, months INT NOT NULL, start_date VARCHAR(40) NOT NULL,
  principal BIGINT, annual_rate_pct DOUBLE NOT NULL DEFAULT 0,
  interest_type VARCHAR(16) NOT NULL DEFAULT 'none',
  processing_fee BIGINT NOT NULL DEFAULT 0, fee_financed TINYINT NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS instalments (
  id INT AUTO_INCREMENT PRIMARY KEY, plan_id INT NOT NULL,
  seq INT NOT NULL, due_date VARCHAR(40) NOT NULL, amount BIGINT NOT NULL,
  paid_at VARCHAR(40), status VARCHAR(16) NOT NULL DEFAULT 'due',
  principal BIGINT, interest BIGINT
);
CREATE TABLE IF NOT EXISTS commands (
  id INT AUTO_INCREMENT PRIMARY KEY, device_id INT NOT NULL,
  type VARCHAR(24) NOT NULL, payload_json TEXT,
  status VARCHAR(16) NOT NULL DEFAULT 'pending',
  created_at VARCHAR(40) NOT NULL, acked_at VARCHAR(40), result_json TEXT
);
CREATE TABLE IF NOT EXISTS consents (
  id INT AUTO_INCREMENT PRIMARY KEY, device_id INT NOT NULL,
  customer_name VARCHAR(255), agreed TINYINT NOT NULL, signature_text TEXT,
  agreed_at VARCHAR(40) NOT NULL, terms_version VARCHAR(40) NOT NULL, ack_json TEXT
);
CREATE TABLE IF NOT EXISTS events (
  id INT AUTO_INCREMENT PRIMARY KEY, device_id INT,
  actor VARCHAR(120), kind VARCHAR(64) NOT NULL, detail_json TEXT, created_at VARCHAR(40) NOT NULL
);
CREATE TABLE IF NOT EXISTS device_apps (
  device_id INT NOT NULL,
  package VARCHAR(191) NOT NULL,
  label TEXT,
  is_system TINYINT NOT NULL DEFAULT 0,
  reported_at VARCHAR(40) NOT NULL,
  icon MEDIUMTEXT,
  PRIMARY KEY (device_id, package)
);
CREATE TABLE IF NOT EXISTS blocked_apps (
  device_id INT NOT NULL,
  package VARCHAR(191) NOT NULL,
  created_at VARCHAR(40) NOT NULL,
  PRIMARY KEY (device_id, package)
);
CREATE TABLE IF NOT EXISTS notifications (
  id INT AUTO_INCREMENT PRIMARY KEY, device_id INT NOT NULL,
  instalment_id INT,
  channel VARCHAR(16) NOT NULL,
  stage VARCHAR(64) NOT NULL, template VARCHAR(120) NOT NULL, data_json TEXT,
  created_at VARCHAR(40) NOT NULL, sent_at VARCHAR(40),
  status VARCHAR(16) NOT NULL DEFAULT 'pending',
  UNIQUE KEY notifications_inst_stage (instalment_id, stage)
);
CREATE TABLE IF NOT EXISTS customers (
  id INT AUTO_INCREMENT PRIMARY KEY, retailer_id INT NOT NULL,
  name VARCHAR(255) NOT NULL, phone VARCHAR(32), address TEXT,
  pan_enc TEXT, pan_last4 VARCHAR(8), aadhaar_enc TEXT, aadhaar_last4 VARCHAR(8),
  created_by INT, created_at VARCHAR(40) NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (
  \`key\` VARCHAR(191) PRIMARY KEY, value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS device_locations (
  id INT AUTO_INCREMENT PRIMARY KEY, device_id INT NOT NULL,
  lat DOUBLE NOT NULL, lng DOUBLE NOT NULL, accuracy DOUBLE, at VARCHAR(40) NOT NULL,
  INDEX device_locations_dev (device_id, id)
);
CREATE TABLE IF NOT EXISTS pushed_apks (
  id VARCHAR(191) PRIMARY KEY, label TEXT, package VARCHAR(191), size BIGINT,
  uploaded_by INT, created_at VARCHAR(40) NOT NULL
);
`;

// Split a multi-statement SQL string into individual statements. Our DDL never contains
// a ';' inside a string literal, so a plain split is safe here.
function splitSql(sql) {
  return sql.split(';').map(s => s.trim()).filter(Boolean);
}

// Build the better-sqlite3-style API (prepare/exec/get/all/run/query) over a pool or a
// single transaction connection, so callers are unchanged apart from awaiting.
function makeApi(executor) {
  return {
    prepare(sql) {
      return {
        async get(...params) { const [rows] = await executor.query(sql, params); return rows[0]; },
        async all(...params) { const [rows] = await executor.query(sql, params); return rows; },
        async run(...params) {
          const [res] = await executor.query(sql, params);
          return { lastInsertRowid: res.insertId, changes: res.affectedRows };
        },
      };
    },
    async exec(sql) {
      for (const stmt of splitSql(sql)) await executor.query(stmt);
    },
    async query(sql, params = []) {
      const [rows] = await executor.query(sql, params);
      return rows;
    },
  };
}

// Open (and lazily initialise) the MySQL-backed database. Async: callers must await it.
// Connection details come from env (DB_HOST/DB_PORT/DB_USER/DB_PASSWORD/DB_NAME); the
// defaults target the local docker MySQL used for testing.
export async function openDb() {
  const pool = mysql.createPool({
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 3307),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD ?? 'root',
    database: process.env.DB_NAME || 'locker',
    waitForConnections: true,
    connectionLimit: Number(process.env.DB_POOL || 10),
    charset: 'utf8mb4',
    // MySQL 8 defaults to caching_sha2_password. On a localhost/socket connection (as on
    // Hostinger, and the local test DB) retrieving the server key is safe; enable when set.
    allowPublicKeyRetrieval: process.env.DB_ALLOW_PUBLIC_KEY === '1',
  });

  const api = makeApi(pool);
  const db = {
    pool,
    ...api,
    async transaction(fn) {
      const conn = await pool.getConnection();
      const tx = makeApi(conn);
      try {
        await conn.beginTransaction();
        const result = await fn(tx);
        await conn.commit();
        return result;
      } catch (err) {
        try { await conn.rollback(); } catch { /* ignore */ }
        throw err;
      } finally {
        conn.release();
      }
    },
    async close() { await pool.end(); },
  };

  // Create tables if missing, then seed the global automation settings once.
  await db.exec(SCHEMA);
  await db.query("INSERT IGNORE INTO settings(`key`,value) VALUES('auto_lock_enabled','0'),('auto_lock_grace_days','3')");
  return db;
}
