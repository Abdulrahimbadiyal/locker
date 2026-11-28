import express from 'express';
import { requireDevice, newDeviceToken } from '../auth.js';
import { takePending, ack, logEvent } from '../services/commands.js';
import { reportApps, getPolicy } from '../services/apppolicy.js';

export function deviceRouter(db) {
  const r = express.Router();

  r.post('/enrol', (req, res) => {
    const { licenseKey, imei, model, phoneNumber, consent } = req.body || {};
    if (!consent || consent.agreed !== true) return res.status(400).json({ error: 'consent required' });
    const key = db.prepare('SELECT * FROM license_keys WHERE key=?').get(licenseKey);
    if (!key) return res.status(400).json({ error: 'unknown key' });
    if (key.status === 'activated') return res.status(400).json({ error: 'key already used' });
    let device = null;
    if (key.device_id) device = db.prepare('SELECT * FROM devices WHERE id=? AND device_token_hash IS NULL').get(key.device_id);
    if (!device && !key.device_id) {
      device = db.prepare('SELECT * FROM devices WHERE retailer_id=? AND device_token_hash IS NULL ORDER BY id').get(key.retailer_id);
    }
    if (!device) {
      const info = db.prepare("INSERT INTO devices(retailer_id,imei,model,phone_number,status) VALUES(?,?,?,?,'unlocked')")
        .run(key.retailer_id, imei, model, phoneNumber);
      device = db.prepare('SELECT * FROM devices WHERE id=?').get(info.lastInsertRowid);
    }
    const { raw, hash } = newDeviceToken();
    db.transaction(() => {
      db.prepare('UPDATE devices SET imei=?,model=?,phone_number=?,device_token_hash=?,enrolled_at=? WHERE id=?')
        .run(imei || device.imei, model || device.model, phoneNumber || device.phone_number, hash, new Date().toISOString(), device.id);
      db.prepare('UPDATE license_keys SET status=?, device_id=? WHERE id=?').run('activated', device.id, key.id);
      db.prepare('INSERT INTO consents(device_id,customer_name,agreed,signature_text,agreed_at,terms_version) VALUES(?,?,?,?,?,?)')
        .run(device.id, consent.customerName || null, 1, consent.signatureText || null, new Date().toISOString(), process.env.TERMS_VERSION || '2026-11-28');
    })();
    logEvent(db, { deviceId: device.id, actor: 'device', kind: 'activated' });
    const fresh = db.prepare('SELECT * FROM devices WHERE id=?').get(device.id);
    res.json({ deviceId: device.id, deviceToken: raw, lockMessage: fresh.lock_message, contactNumber: fresh.contact_number });
  });

  r.use(requireDevice(db));

  r.get('/commands', (req, res) => res.json(takePending(db, req.device.id)));

  r.post('/commands/:id/ack', (req, res) => {
    const changed = ack(db, Number(req.params.id), req.device.id, { ok: !!req.body?.ok, detail: req.body?.detail || '' });
    if (!changed) return res.status(404).json({ error: 'no such command' });
    res.json({ ok: true });
  });

  r.get('/state', (req, res) => {
    const d = db.prepare('SELECT * FROM devices WHERE id=?').get(req.device.id);
    const pol = getPolicy(db, req.device.id);
    res.json({ locked: d.status === 'locked', lockMessage: d.lock_message, contact: d.contact_number,
      blockedPackages: pol.blockedPackages, cameraDisabled: pol.cameraDisabled });
  });

  r.post('/apps', (req, res) => {
    if (!Array.isArray(req.body?.apps)) return res.status(400).json({ error: 'apps must be an array' });
    const count = reportApps(db, req.device.id, req.body?.apps);
    logEvent(db, { deviceId: req.device.id, actor: 'device', kind: 'apps_reported', detail: { count } });
    res.json({ ok: true, count });
  });

  r.post('/status', (req, res) => {
    const { locked, deviceOwner, appVersion } = req.body || {};
    const now = new Date().toISOString();
    db.prepare('UPDATE devices SET reported_locked=?, reported_at=?, online_last_seen=? WHERE id=?')
      .run(locked ? 1 : 0, now, now, req.device.id);
    logEvent(db, { deviceId: req.device.id, actor: 'device', kind: 'status', detail: { deviceOwner, appVersion } });
    res.json({ ok: true });
  });

  return r;
}
