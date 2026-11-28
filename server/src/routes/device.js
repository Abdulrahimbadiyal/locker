import express from 'express';
import { requireDevice, newDeviceToken, newSmsSecret } from '../auth.js';
import { takePending, ack, logEvent } from '../services/commands.js';
import { reportApps, getPolicy } from '../services/apppolicy.js';
import { getRestrictions } from '../services/restrictions.js';
import { evaluateDevice, offlineLockAfter } from '../services/automation.js';
import { storeLocation } from '../services/location.js';
import { render } from '../services/notifications.js';

export function deviceRouter(db) {
  const r = express.Router();

  // Automation must never break the poll loop that carries lock state.
  const safeEvaluate = (deviceId) => {
    try { evaluateDevice(db, deviceId, new Date()); }
    catch (e) { console.error('automation failed for device', deviceId, e); }
  };

  // A computed read must never break the state poll either.
  const safeOfflineLockAfter = (deviceId) => {
    try { return offlineLockAfter(db, deviceId); }
    catch (e) { console.error('offlineLockAfter failed for device', deviceId, e); return null; }
  };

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
    const sms = newSmsSecret();
    db.transaction(() => {
      db.prepare('UPDATE devices SET imei=?,model=?,phone_number=?,device_token_hash=?,enrolled_at=?,sms_secret_hash=? WHERE id=?')
        .run(imei || device.imei, model || device.model, phoneNumber || device.phone_number, hash, new Date().toISOString(), sms.hash, device.id);
      db.prepare('UPDATE license_keys SET status=?, device_id=? WHERE id=?').run('activated', device.id, key.id);
      db.prepare('INSERT INTO consents(device_id,customer_name,agreed,signature_text,agreed_at,terms_version) VALUES(?,?,?,?,?,?)')
        .run(device.id, consent.customerName || null, 1, consent.signatureText || null, new Date().toISOString(), process.env.TERMS_VERSION || '2026-11-28');
    })();
    logEvent(db, { deviceId: device.id, actor: 'device', kind: 'activated' });
    const fresh = db.prepare('SELECT * FROM devices WHERE id=?').get(device.id);
    res.json({ deviceId: device.id, deviceToken: raw, lockMessage: fresh.lock_message, contactNumber: fresh.contact_number, smsSecret: sms.raw });
  });

  r.use(requireDevice(db));

  r.get('/commands', (req, res) => {
    safeEvaluate(req.device.id); // lazy automation: polling drives auto-lock
    res.json(takePending(db, req.device.id));
  });

  r.post('/commands/:id/ack', (req, res) => {
    const changed = ack(db, Number(req.params.id), req.device.id, { ok: !!req.body?.ok, detail: req.body?.detail || '' });
    if (!changed) return res.status(404).json({ error: 'no such command' });
    res.json({ ok: true });
  });

  r.post('/notifications/:id/ack', (req, res) => {
    const info = db.prepare("UPDATE notifications SET sent_at=?, status='delivered' WHERE id=? AND device_id=?")
      .run(new Date().toISOString(), Number(req.params.id), req.device.id);
    if (!info.changes) return res.status(404).json({ error: 'no such notification' });
    res.json({ ok: true });
  });

  r.get('/state', (req, res) => {
    safeEvaluate(req.device.id);
    const d = db.prepare('SELECT * FROM devices WHERE id=?').get(req.device.id);
    const pol = getPolicy(db, req.device.id);
    const pendingNotifications = db.prepare(
      `SELECT n.* FROM notifications n LEFT JOIN instalments i ON i.id=n.instalment_id
       WHERE n.device_id=? AND n.channel='push' AND n.sent_at IS NULL AND (i.id IS NULL OR i.paid_at IS NULL) ORDER BY n.id`).all(d.id)
      .map(n => ({ id: n.id, ...render(n.template, JSON.parse(n.data_json || '{}')), kind: n.stage }));
    // alarm: true while an ALARM command is unacked and under 10 minutes old
    const alarm = !!db.prepare("SELECT 1 FROM commands WHERE device_id=? AND type='ALARM' AND status IN ('pending','sent') AND created_at > ?").get(d.id, new Date(Date.now() - 600000).toISOString());
    res.json({ locked: d.status === 'locked', lockMessage: d.lock_message, contact: d.contact_number,
      blockedPackages: pol.blockedPackages, cameraDisabled: pol.cameraDisabled, pendingNotifications, alarm,
      restrictions: getRestrictions(db, d.id), offlineLockAfter: safeOfflineLockAfter(d.id) });
  });

  r.post('/apps', (req, res) => {
    if (!Array.isArray(req.body?.apps)) return res.status(400).json({ error: 'apps must be an array' });
    const count = reportApps(db, req.device.id, req.body?.apps);
    logEvent(db, { deviceId: req.device.id, actor: 'device', kind: 'apps_reported', detail: { count } });
    res.json({ ok: true, count });
  });

  r.post('/location', (req, res) => {
    const { lat, lng, accuracy } = req.body || {};
    const num = (v) => typeof v === 'number' && Number.isFinite(v);
    if (!num(lat) || !num(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      return res.status(400).json({ error: 'invalid location' });
    }
    if (accuracy != null && (!num(accuracy) || accuracy < 0)) return res.status(400).json({ error: 'invalid accuracy' });
    storeLocation(db, req.device.id, { lat, lng, accuracy: accuracy ?? null });
    res.json({ ok: true });
  });

  r.post('/status', (req, res) => {
    const { locked, deviceOwner, appVersion, sim } = req.body || {};
    const now = new Date().toISOString();
    if (typeof sim === 'string' && sim !== '') {
      const prev = db.prepare('SELECT last_sim FROM devices WHERE id=?').get(req.device.id).last_sim;
      if (prev != null && prev !== sim) {
        db.prepare('UPDATE devices SET sim_changed_at=? WHERE id=?').run(now, req.device.id);
        logEvent(db, { deviceId: req.device.id, actor: 'device', kind: 'sim_changed', detail: { changed: true } });
      }
      db.prepare('UPDATE devices SET last_sim=? WHERE id=?').run(sim, req.device.id);
    }
    db.prepare('UPDATE devices SET reported_locked=?, reported_at=?, online_last_seen=? WHERE id=?')
      .run(locked ? 1 : 0, now, now, req.device.id);
    logEvent(db, { deviceId: req.device.id, actor: 'device', kind: 'status', detail: { deviceOwner, appVersion } });
    res.json({ ok: true });
  });

  return r;
}
