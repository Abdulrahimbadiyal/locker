import express from 'express';
import { requireDevice, newDeviceToken, newSmsSecret } from '../auth.js';
import { takePending, ack, logEvent } from '../services/commands.js';
import { reportApps, getPolicy } from '../services/apppolicy.js';
import { getRestrictions } from '../services/restrictions.js';
import { evaluateDevice, offlineLockAfter } from '../services/automation.js';
import { storeLocation } from '../services/location.js';
import { render } from '../services/notifications.js';
import { CONTROLS, termsVersion, loanSummary, getAcknowledgement } from '../services/loan.js';
import { latestFor } from '../services/appversion.js';
import { getControls } from '../services/devicecontrols.js';
import { apkPath } from '../services/apks.js';
import fs from 'node:fs';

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

  // What the customer is about to acknowledge: the loan and every control it grants.
  // Keyed by the activation code (POST so the code stays out of URLs and logs).
  const safeLoan = (deviceId) => {
    try { return loanSummary(db, deviceId); }
    catch (e) { console.error('loanSummary failed for device', deviceId, e); return null; }
  };

  r.post('/enrol-preview', (req, res) => {
    const key = db.prepare('SELECT * FROM license_keys WHERE key=?').get(req.body?.licenseKey);
    if (!key) return res.status(400).json({ error: 'unknown key' });
    if (key.status === 'activated') return res.status(400).json({ error: 'key already used' });
    const retailer = db.prepare('SELECT name, phone FROM retailers WHERE id=?').get(key.retailer_id);
    const dev = key.device_id ? db.prepare('SELECT * FROM devices WHERE id=?').get(key.device_id) : null;
    res.json({ retailer: retailer?.name || '', contactNumber: dev?.contact_number || retailer?.phone || '',
      model: dev?.model || '', loan: dev ? loanSummary(db, dev.id) : null,
      termsVersion: termsVersion(), controls: CONTROLS });
  });

  r.post('/enrol', (req, res) => {
    const { licenseKey, imei, model, phoneNumber, consent } = req.body || {};
    if (!consent || consent.agreed !== true) return res.status(400).json({ error: 'consent required' });
    const customerName = typeof consent.customerName === 'string' ? consent.customerName.trim() : '';
    if (!customerName) return res.status(400).json({ error: 'customer name required for acknowledgement' });
    const key = db.prepare('SELECT * FROM license_keys WHERE key=?').get(licenseKey);
    if (!key) return res.status(400).json({ error: 'unknown key' });
    if (key.status === 'activated') return res.status(400).json({ error: 'key already used' });
    let device = null;
    if (key.device_id) device = db.prepare('SELECT * FROM devices WHERE id=? AND device_token_hash IS NULL').get(key.device_id);
    if (!device && !key.device_id) {
      device = db.prepare('SELECT * FROM devices WHERE retailer_id=? AND device_token_hash IS NULL ORDER BY id').get(key.retailer_id);
    }
    // IMEI binding: a code issued for one handset cannot activate a different one.
    const sentImei = typeof imei === 'string' ? imei.trim() : '';
    if (device && /^[0-9]{15}$/.test(device.imei || '') && /^[0-9]{15}$/.test(sentImei) && sentImei !== device.imei) {
      logEvent(db, { deviceId: device.id, actor: 'device', kind: 'imei_mismatch', detail: { reported: sentImei } });
      return res.status(403).json({ error: 'this activation code belongs to a different phone (IMEI mismatch)' });
    }
    if (!device) {
      const info = db.prepare("INSERT INTO devices(retailer_id,imei,model,phone_number,status) VALUES(?,?,?,?,'unlocked')")
        .run(key.retailer_id, imei, model, phoneNumber);
      device = db.prepare('SELECT * FROM devices WHERE id=?').get(info.lastInsertRowid);
    }
    const { raw, hash } = newDeviceToken();
    const sms = newSmsSecret();
    db.transaction(() => {
      // The IMEI the retailer recorded stays the reference; what the phone reports is kept beside it.
      db.prepare('UPDATE devices SET imei=?,reported_imei=?,model=?,phone_number=?,device_token_hash=?,enrolled_at=?,sms_secret_hash=?,released_at=NULL WHERE id=?')
        .run(device.imei || sentImei || null, sentImei || null, model || device.model, phoneNumber || device.phone_number, hash, new Date().toISOString(), sms.hash, device.id);
      db.prepare('UPDATE license_keys SET status=?, device_id=? WHERE id=?').run('activated', device.id, key.id);
      db.prepare('INSERT INTO consents(device_id,customer_name,agreed,signature_text,agreed_at,terms_version,ack_json) VALUES(?,?,?,?,?,?,?)')
        .run(device.id, customerName, 1, consent.signatureText || customerName, new Date().toISOString(), termsVersion(),
          JSON.stringify({ controls: CONTROLS.map(c => c.key), loan: loanSummary(db, device.id) }));
    })();
    logEvent(db, { deviceId: device.id, actor: 'device', kind: 'activated' });
    logEvent(db, { deviceId: device.id, actor: 'device', kind: 'loan_acknowledged', detail: { customerName, termsVersion: termsVersion() } });
    const fresh = db.prepare('SELECT * FROM devices WHERE id=?').get(device.id);
    res.json({ deviceId: device.id, deviceToken: raw, lockMessage: fresh.lock_message, contactNumber: fresh.contact_number, smsSecret: sms.raw,
      acknowledgement: getAcknowledgement(db, device.id) });
  });

  r.use(requireDevice(db));

  r.get('/commands', (req, res) => {
    safeEvaluate(req.device.id); // lazy automation: polling drives auto-lock
    res.json(takePending(db, req.device.id));
  });

  r.post('/commands/:id/ack', (req, res) => {
    const changed = ack(db, Number(req.params.id), req.device.id, { ok: !!req.body?.ok, detail: req.body?.detail || '' });
    if (!changed) return res.status(404).json({ error: 'no such command' });
    // The phone confirmed it has released itself: its token stops working from here on.
    const c = db.prepare('SELECT type FROM commands WHERE id=?').get(Number(req.params.id));
    if (c?.type === 'RELEASE') {
      db.prepare('UPDATE devices SET device_token_hash=NULL, sms_secret_hash=NULL, device_owner=0 WHERE id=?').run(req.device.id);
      logEvent(db, { deviceId: req.device.id, actor: 'device', kind: 'released_confirmed' });
    }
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
    // Mask anything the admin disabled for this device, so a turned-off control is never
    // enforced on the phone no matter how a status/policy row got set.
    const ctl = getControls(db, d.id);
    res.json({ locked: d.status === 'locked' && ctl.lock, lockMessage: d.lock_message, contact: d.contact_number,
      blockedPackages: ctl.apps ? pol.blockedPackages : [], cameraDisabled: ctl.camera && pol.cameraDisabled, pendingNotifications, alarm,
      restrictions: getRestrictions(db, d.id), offlineLockAfter: ctl.lock ? safeOfflineLockAfter(d.id) : null,
      controls: ctl, loan: safeLoan(d.id), clientUpdate: latestFor('client', req) });
  });

  // Download an admin-pushed APK (for an INSTALL_APP command). Device-authed.
  r.get('/apk/:id', (req, res) => {
    const row = db.prepare('SELECT * FROM pushed_apks WHERE id=?').get(req.params.id);
    const full = apkPath(req.params.id);
    if (!row || !fs.existsSync(full)) return res.status(404).json({ error: 'apk not found' });
    res.set('Content-Type', 'application/vnd.android.package-archive');
    res.set('Content-Disposition', `attachment; filename="${(row.label || 'app').replace(/[^a-zA-Z0-9._-]/g, '_')}.apk"`);
    fs.createReadStream(full).pipe(res);
  });

  // The customer's own copy of what they acknowledged, with the live loan figures.
  r.get('/agreement', (req, res) => {
    const plan = db.prepare('SELECT id FROM emi_plans WHERE device_id=?').get(req.device.id);
    res.json({ acknowledgement: getAcknowledgement(db, req.device.id), loan: safeLoan(req.device.id), controls: CONTROLS,
      instalments: plan ? db.prepare('SELECT seq,due_date,amount,paid_at FROM instalments WHERE plan_id=? ORDER BY seq').all(plan.id)
        .map(i => ({ seq: i.seq, dueDate: i.due_date, amount: i.amount, paid: !!i.paid_at })) : [] });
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
    const { locked, deviceOwner, appVersion, sim, applied, adminActive, permissions } = req.body || {};
    const now = new Date().toISOString();
    if (typeof sim === 'string' && sim !== '') {
      const prev = db.prepare('SELECT last_sim FROM devices WHERE id=?').get(req.device.id).last_sim;
      if (prev != null && prev !== sim) {
        db.prepare('UPDATE devices SET sim_changed_at=? WHERE id=?').run(now, req.device.id);
        logEvent(db, { deviceId: req.device.id, actor: 'device', kind: 'sim_changed', detail: { changed: true } });
      }
      db.prepare('UPDATE devices SET last_sim=? WHERE id=?').run(sim, req.device.id);
    }
    db.prepare('UPDATE devices SET reported_locked=?, reported_at=?, online_last_seen=?, device_owner=?, app_version=? WHERE id=?')
      .run(locked ? 1 : 0, now, now, deviceOwner ? 1 : 0, typeof appVersion === 'string' ? appVersion.slice(0, 40) : null, req.device.id);
    if (typeof adminActive === 'boolean') db.prepare('UPDATE devices SET admin_active=? WHERE id=?').run(adminActive ? 1 : 0, req.device.id);
    // Runtime permission grants the phone reports, so the console can show what the app can actually do.
    if (permissions && typeof permissions === 'object' && !Array.isArray(permissions)) {
      const known = ['notifications', 'location', 'backgroundLocation', 'phone', 'sms', 'overlay', 'batteryUnrestricted', 'deviceAdmin', 'deviceOwner'];
      const clean = {};
      for (const k of known) if (typeof permissions[k] === 'boolean') clean[k] = permissions[k];
      db.prepare('UPDATE devices SET permissions_json=? WHERE id=?').run(JSON.stringify({ ...clean, at: now }), req.device.id);
    }
    // What the device says it has actually enforced, so the console can verify each control.
    if (applied && typeof applied === 'object' && !Array.isArray(applied)) {
      const strs = (v) => (Array.isArray(v) ? v.filter(x => typeof x === 'string').slice(0, 500) : []);
      db.prepare('UPDATE devices SET applied_json=? WHERE id=?').run(JSON.stringify({
        blockedPackages: strs(applied.blockedPackages), cameraDisabled: applied.cameraDisabled === true,
        restrictions: strs(applied.restrictions), lockSource: typeof applied.lockSource === 'string' ? applied.lockSource.slice(0, 20) : null,
        lockMessage: typeof applied.lockMessage === 'string' ? applied.lockMessage.slice(0, 300) : null, at: now }), req.device.id);
    }
    logEvent(db, { deviceId: req.device.id, actor: 'device', kind: 'status', detail: { deviceOwner, appVersion } });
    res.json({ ok: true });
  });

  return r;
}
