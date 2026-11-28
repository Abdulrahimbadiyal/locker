import express from 'express';
import crypto from 'node:crypto';
import { requireAdmin } from '../auth.js';
import { buildSchedule, shouldAutoUnlock } from '../services/emi.js';
import { logEvent, enqueue } from '../services/commands.js';
import { getPickerList, getPolicy, setPolicy, isBlockable } from '../services/apppolicy.js';

const genKey = () => 'LK-' + crypto.randomBytes(5).toString('hex').toUpperCase();
export const scopeRetailer = (req) => {
  if (req.admin.role === 'super') return null;
  return req.admin.retailerId == null ? -1 : req.admin.retailerId; // -1 matches no retailer
};

export function adminRouter(db) {
  const r = express.Router();
  r.use(requireAdmin);

  r.post('/retailers', (req, res) => {
    if (req.admin.role !== 'super') return res.status(403).json({ error: 'super only' });
    const { name, phone } = req.body || {};
    if (!name) return res.status(400).json({ error: 'name required' });
    const info = db.prepare('INSERT INTO retailers(name,phone,created_at) VALUES(?,?,?)')
      .run(name, phone || null, new Date().toISOString());
    res.status(201).json({ id: info.lastInsertRowid, name, phone });
  });

  r.get('/retailers', (req, res) => {
    if (req.admin.role !== 'super') return res.status(403).json({ error: 'super only' });
    res.json(db.prepare('SELECT * FROM retailers ORDER BY id').all());
  });

  r.post('/license-keys', (req, res) => {
    if (req.admin.role !== 'super') return res.status(403).json({ error: 'super only' });
    const { retailerId, count = 1 } = req.body || {};
    if (!retailerId) return res.status(400).json({ error: 'retailerId required' });
    if (!Number.isInteger(count) || count < 1 || count > 100) return res.status(400).json({ error: 'count must be 1..100' });
    if (!db.prepare('SELECT id FROM retailers WHERE id=?').get(retailerId)) return res.status(404).json({ error: 'no retailer' });
    const ins = db.prepare('INSERT INTO license_keys(key,retailer_id,status,created_at) VALUES(?,?,?,?)');
    const out = [];
    for (let i = 0; i < count; i++) {
      const key = genKey();
      ins.run(key, retailerId, 'assigned', new Date().toISOString());
      out.push({ key, retailerId, status: 'assigned' });
    }
    res.status(201).json(out);
  });

  r.get('/license-keys', (req, res) => {
    const scope = scopeRetailer(req);
    const rows = scope
      ? db.prepare('SELECT * FROM license_keys WHERE retailer_id=? ORDER BY id').all(scope)
      : db.prepare('SELECT * FROM license_keys ORDER BY id').all();
    res.json(rows);
  });

  r.post('/devices', (req, res) => {
    const { licenseKey, imei, model, phoneNumber, lockMessage, contactNumber } = req.body || {};
    if (!licenseKey) return res.status(400).json({ error: 'licenseKey required' });
    const key = db.prepare("SELECT * FROM license_keys WHERE key=?").get(licenseKey);
    if (!key || key.status === 'activated') return res.status(400).json({ error: 'invalid or used key' });
    const scope = scopeRetailer(req);
    if (scope && key.retailer_id !== scope) return res.status(403).json({ error: 'key not yours' });
    const info = db.prepare(`INSERT INTO devices(retailer_id,imei,model,phone_number,status,lock_message,contact_number)
      VALUES(?,?,?,?,'unlocked',?,?)`).run(key.retailer_id, imei, model, phoneNumber, lockMessage || 'EMI overdue', contactNumber || null);
    db.prepare('UPDATE license_keys SET device_id=? WHERE key=?').run(info.lastInsertRowid, licenseKey);
    logEvent(db, { deviceId: info.lastInsertRowid, actor: `admin:${req.admin.id}`, kind: 'device_enrolled', detail: { imei, model } });
    res.status(201).json({ id: info.lastInsertRowid, status: 'unlocked', enrolCode: licenseKey });
  });

  r.get('/devices', (req, res) => {
    const scope = scopeRetailer(req);
    const rows = scope
      ? db.prepare('SELECT * FROM devices WHERE retailer_id=? ORDER BY id').all(scope)
      : db.prepare('SELECT * FROM devices ORDER BY id').all();
    const now = new Date();
    res.json(rows.map(d => {
      const plan = db.prepare('SELECT id FROM emi_plans WHERE device_id=?').get(d.id);
      const insts = plan ? db.prepare('SELECT * FROM instalments WHERE plan_id=? ORDER BY seq').all(plan.id) : [];
      const unpaid = insts.filter(i => !i.paid_at);
      const balance = unpaid.reduce((s, i) => s + i.amount, 0);
      const nextDue = unpaid[0]?.due_date || null;
      const online = d.online_last_seen && (now - new Date(d.online_last_seen)) < 120000;
      const blockedCount = db.prepare('SELECT COUNT(*) n FROM blocked_apps WHERE device_id=?').get(d.id).n;
      const { device_token_hash, ...safe } = d;
      return { ...safe, locked: d.status === 'locked', online: !!online, nextDue, balance,
        blockedCount, cameraDisabled: !!d.camera_disabled };
    }));
  });

  r.post('/devices/:id/plan', (req, res) => {
    const id = Number(req.params.id);
    const dev = db.prepare('SELECT * FROM devices WHERE id=?').get(id);
    if (!dev) return res.status(404).json({ error: 'no device' });
    const scope = scopeRetailer(req);
    if (scope && dev.retailer_id !== scope) return res.status(403).json({ error: 'not yours' });
    const { totalPrice, downPayment, instalmentAmount, months, startDate } = req.body || {};
    const nums = [totalPrice, downPayment, instalmentAmount, months];
    if (!nums.every(Number.isInteger) || nums.some(n => n < 0) || months < 1 || downPayment > totalPrice
        || !/^\d{4}-\d{2}-\d{2}$/.test(startDate || '')) {
      return res.status(400).json({ error: 'invalid plan' });
    }
    if (instalmentAmount <= 0 || instalmentAmount * (months - 1) > (totalPrice - downPayment)) {
      return res.status(400).json({ error: 'invalid plan' });
    }
    if (db.prepare('SELECT id FROM emi_plans WHERE device_id=?').get(id)) {
      return res.status(409).json({ error: 'device already has a plan' });
    }
    const rows = buildSchedule({ totalPrice, downPayment, instalmentAmount, months, startDate });
    const planId = db.transaction(() => {
      const planInfo = db.prepare(`INSERT INTO emi_plans(device_id,total_price,down_payment,instalment_amount,months,start_date)
        VALUES(?,?,?,?,?,?)`).run(id, totalPrice, downPayment, instalmentAmount, months, startDate);
      const pid = planInfo.lastInsertRowid;
      const ins = db.prepare('INSERT INTO instalments(plan_id,seq,due_date,amount,status) VALUES(?,?,?,?,?)');
      for (const row of rows) ins.run(pid, row.seq, row.dueDate, row.amount, 'due');
      return pid;
    })();
    logEvent(db, { deviceId: id, actor: `admin:${req.admin.id}`, kind: 'plan_created', detail: { planId } });
    res.status(201).json({ planId, instalments: rows });
  });

  const ownDeviceOr = (req, res, id) => {
    const dev = db.prepare('SELECT * FROM devices WHERE id=?').get(id);
    if (!dev) { res.status(404).json({ error: 'no device' }); return null; }
    const scope = scopeRetailer(req);
    if (scope && dev.retailer_id !== scope) { res.status(403).json({ error: 'not yours' }); return null; }
    return dev;
  };

  r.get('/devices/:id/instalments', (req, res) => {
    const dev = ownDeviceOr(req, res, Number(req.params.id)); if (!dev) return;
    const plan = db.prepare('SELECT id FROM emi_plans WHERE device_id=?').get(dev.id);
    res.json(plan ? db.prepare('SELECT * FROM instalments WHERE plan_id=? ORDER BY seq').all(plan.id) : []);
  });

  r.get('/devices/:id/apps', (req, res) => {
    const dev = ownDeviceOr(req, res, Number(req.params.id)); if (!dev) return;
    res.json(getPickerList(db, dev.id));
  });

  r.get('/devices/:id/app-policy', (req, res) => {
    const dev = ownDeviceOr(req, res, Number(req.params.id)); if (!dev) return;
    res.json(getPolicy(db, dev.id));
  });

  r.post('/devices/:id/app-policy', (req, res) => {
    const dev = ownDeviceOr(req, res, Number(req.params.id)); if (!dev) return;
    const { blockedPackages, cameraDisabled } = req.body || {};
    if (!Array.isArray(blockedPackages)) return res.status(400).json({ error: 'blockedPackages must be an array' });
    const reported = new Set(db.prepare('SELECT package FROM device_apps WHERE device_id=?').all(dev.id).map(x => x.package));
    const alreadyBlocked = new Set(db.prepare('SELECT package FROM blocked_apps WHERE device_id=?').all(dev.id).map(x => x.package));
    for (const p of blockedPackages) {
      if (typeof p !== 'string' || !isBlockable(p) || !(reported.has(p) || alreadyBlocked.has(p))) {
        return res.status(400).json({ error: 'invalid package' });
      }
    }
    const cam = cameraDisabled === true;
    const stored = setPolicy(db, dev.id, blockedPackages, cam);
    logEvent(db, { deviceId: dev.id, actor: `admin:${req.admin.id}`, kind: 'app_policy_set', detail: { blocked: stored.length, cameraDisabled: cam } });
    res.json({ ok: true, blockedPackages: stored, cameraDisabled: cam });
  });

  r.post('/devices/:id/lock', (req, res) => {
    const dev = ownDeviceOr(req, res, Number(req.params.id)); if (!dev) return;
    db.prepare("UPDATE devices SET status='locked' WHERE id=?").run(dev.id);
    const commandId = enqueue(db, dev.id, 'LOCK', { message: dev.lock_message });
    logEvent(db, { deviceId: dev.id, actor: `admin:${req.admin.id}`, kind: 'locked' });
    res.json({ commandId });
  });

  r.post('/devices/:id/unlock', (req, res) => {
    const dev = ownDeviceOr(req, res, Number(req.params.id)); if (!dev) return;
    db.prepare("UPDATE devices SET status='unlocked' WHERE id=?").run(dev.id);
    const commandId = enqueue(db, dev.id, 'UNLOCK', {});
    logEvent(db, { deviceId: dev.id, actor: `admin:${req.admin.id}`, kind: 'unlocked' });
    res.json({ commandId });
  });

  r.post('/instalments/:id/pay', (req, res) => {
    const inst = db.prepare('SELECT * FROM instalments WHERE id=?').get(Number(req.params.id));
    if (!inst) return res.status(404).json({ error: 'no instalment' });
    const plan = db.prepare('SELECT * FROM emi_plans WHERE id=?').get(inst.plan_id);
    const dev = ownDeviceOr(req, res, plan.device_id); if (!dev) return;
    if (inst.paid_at) return res.status(409).json({ error: 'already paid' });
    db.prepare("UPDATE instalments SET paid_at=?, status='paid' WHERE id=?").run(new Date().toISOString(), inst.id);
    logEvent(db, { deviceId: dev.id, actor: `admin:${req.admin.id}`, kind: 'instalment_paid', detail: { instalmentId: inst.id } });
    const all = db.prepare('SELECT * FROM instalments WHERE plan_id=?').all(plan.id);
    let autoUnlocked = false;
    if (shouldAutoUnlock({ deviceStatus: dev.status, instalments: all, now: new Date() })) {
      db.prepare("UPDATE devices SET status='unlocked' WHERE id=?").run(dev.id);
      enqueue(db, dev.id, 'UNLOCK', { reason: 'paid' });
      logEvent(db, { deviceId: dev.id, actor: 'system', kind: 'auto_unlocked' });
      autoUnlocked = true;
    }
    res.json({ paid: true, autoUnlocked });
  });

  return r;
}
