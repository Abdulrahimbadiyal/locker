import express from 'express';
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import { requireAdmin } from '../auth.js';
import { requireCapability } from '../services/capabilities.js';
import { buildSchedule, quote } from '../services/emi.js';
import { GRANTABLE, capabilitiesOf } from '../services/capabilities.js';
import { logEvent, enqueue } from '../services/commands.js';
import { settleInstalment, createPaymentLink } from '../services/payments.js';
import { runAll, getSettings } from '../services/automation.js';
import { notify } from '../services/notifications.js';
import { getRestrictions, setRestrictions } from '../services/restrictions.js';
import { LOCATION_HISTORY_CAP } from '../services/location.js';
import { getPickerList, getPolicy, setPolicy, isBlockable } from '../services/apppolicy.js';
import { loanSummary, getAcknowledgement } from '../services/loan.js';
import { getControls, setControls, DEVICE_CONTROLS } from '../services/devicecontrols.js';
import { accountRoutes } from './accounts.js';
import { latestFor } from '../services/appversion.js';
import { APKS_DIR, ensureApksDir, apkPath } from '../services/apks.js';
import fs from 'node:fs';

const genKey = () => 'LK-' + crypto.randomBytes(5).toString('hex').toUpperCase();
export const scopeRetailer = (req) => {
  if (req.admin.role === 'super') return null;
  if (Array.isArray(req.admin.permissions) && req.admin.permissions.includes('all_retailers')) return null;
  return req.admin.retailerId == null ? -1 : req.admin.retailerId; // -1 matches no retailer
};

// Reads the admin's current row on every request, so access granted or removed by the
// super admin (and a deleted account) takes effect at once, not when the login expires.
export const loadAdmin = (db) => async (req, res, next) => {
  try {
    const row = await db.prepare('SELECT email,name,role,retailer_id,permissions_json FROM admins WHERE id=?').get(req.admin.id);
    if (!row) return res.status(401).json({ error: 'unauthorized' });
    let perms = [];
    try { perms = JSON.parse(row.permissions_json || '[]'); } catch { perms = []; }
    req.admin = { ...req.admin, role: row.role, retailerId: row.retailer_id, email: row.email, name: row.name,
      permissions: Array.isArray(perms) ? perms.filter(x => GRANTABLE.includes(x)) : [] };
    next();
  } catch (e) { next(e); }
};

// Shared by the plan route and account creation. `q` is an EMI generator quote.
export async function insertPlan(db, deviceId, q) {
  const info = await db.prepare(`INSERT INTO emi_plans(device_id,total_price,down_payment,instalment_amount,months,start_date,
    principal,annual_rate_pct,interest_type,processing_fee,fee_financed) VALUES(?,?,?,?,?,?,?,?,?,?,?)`)
    .run(deviceId, q.price, q.downPayment, q.emi, q.months, q.startDate, q.principal, q.annualRatePct, q.interestType, q.processingFee, q.feeFinanced ? 1 : 0);
  const ins = db.prepare('INSERT INTO instalments(plan_id,seq,due_date,amount,status,principal,interest) VALUES(?,?,?,?,?,?,?)');
  for (const row of q.rows) await ins.run(info.lastInsertRowid, row.seq, row.dueDate, row.amount, 'due', row.principal, row.interest);
  return info.lastInsertRowid;
}

export function adminRouter(db) {
  const r = express.Router();
  r.use(requireAdmin, loadAdmin(db));

  r.get('/profile', (req, res) => res.json({ id: req.admin.id, email: req.admin.email, name: req.admin.name, role: req.admin.role,
    retailerId: req.admin.retailerId, permissions: req.admin.permissions, capabilities: capabilitiesOf(req.admin.role, req.admin.permissions) }));

  r.post('/retailers', async (req, res) => {
    if (req.admin.role !== 'super') return res.status(403).json({ error: 'super only' });
    const { name, phone } = req.body || {};
    if (!name) return res.status(400).json({ error: 'name required' });
    const info = await db.prepare('INSERT INTO retailers(name,phone,created_at) VALUES(?,?,?)')
      .run(name, phone || null, new Date().toISOString());
    res.status(201).json({ id: info.lastInsertRowid, name, phone });
  });

  r.get('/retailers', async (req, res) => {
    if (req.admin.role !== 'super') return res.status(403).json({ error: 'super only' });
    res.json(await db.prepare('SELECT * FROM retailers ORDER BY id').all());
  });

  r.post('/license-keys', requireCapability('manage_license_keys'), async (req, res) => {
    if (req.admin.role !== 'super') return res.status(403).json({ error: 'super only' });
    const { retailerId, count = 1 } = req.body || {};
    if (!retailerId) return res.status(400).json({ error: 'retailerId required' });
    if (!Number.isInteger(count) || count < 1 || count > 100) return res.status(400).json({ error: 'count must be 1..100' });
    if (!(await db.prepare('SELECT id FROM retailers WHERE id=?').get(retailerId))) return res.status(404).json({ error: 'no retailer' });
    const ins = db.prepare('INSERT INTO license_keys(`key`,retailer_id,status,created_at) VALUES(?,?,?,?)');
    const out = [];
    for (let i = 0; i < count; i++) {
      const key = genKey();
      await ins.run(key, retailerId, 'assigned', new Date().toISOString());
      out.push({ key, retailerId, status: 'assigned' });
    }
    res.status(201).json(out);
  });

  r.get('/license-keys', async (req, res) => {
    const scope = scopeRetailer(req);
    const rows = scope
      ? await db.prepare('SELECT * FROM license_keys WHERE retailer_id=? ORDER BY id').all(scope)
      : await db.prepare('SELECT * FROM license_keys ORDER BY id').all();
    res.json(rows);
  });

  r.post('/devices', requireCapability('create_device'), async (req, res) => {
    const { licenseKey, imei, model, phoneNumber, lockMessage, contactNumber, controls } = req.body || {};
    if (!licenseKey) return res.status(400).json({ error: 'licenseKey required' });
    const key = await db.prepare('SELECT * FROM license_keys WHERE `key`=?').get(licenseKey);
    if (!key || key.status === 'activated') return res.status(400).json({ error: 'invalid or used key' });
    const scope = scopeRetailer(req);
    if (scope && key.retailer_id !== scope) return res.status(403).json({ error: 'key not yours' });
    const info = await db.prepare(`INSERT INTO devices(retailer_id,imei,model,phone_number,status,lock_message,contact_number)
      VALUES(?,?,?,?,'unlocked',?,?)`).run(key.retailer_id, imei, model, phoneNumber, lockMessage || 'EMI overdue', contactNumber || null);
    await db.prepare('UPDATE license_keys SET device_id=? WHERE `key`=?').run(info.lastInsertRowid, licenseKey);
    // What this device is allowed to do: the admin picks the controls at add time (default all on).
    if (controls && typeof controls === 'object' && !Array.isArray(controls)) {
      await setControls(db, info.lastInsertRowid, controls);
    }
    await logEvent(db, { deviceId: info.lastInsertRowid, actor: `admin:${req.admin.id}`, kind: 'device_enrolled', detail: { imei, model } });
    res.status(201).json({ id: info.lastInsertRowid, status: 'unlocked', enrolCode: licenseKey });
  });

  r.get('/devices', async (req, res) => {
    const scope = scopeRetailer(req);
    const rows = scope
      ? await db.prepare('SELECT * FROM devices WHERE retailer_id=? ORDER BY id').all(scope)
      : await db.prepare('SELECT * FROM devices ORDER BY id').all();
    const now = new Date();
    res.json(await Promise.all(rows.map(async d => {
      const plan = await db.prepare('SELECT id FROM emi_plans WHERE device_id=?').get(d.id);
      const insts = plan ? await db.prepare('SELECT * FROM instalments WHERE plan_id=? ORDER BY seq').all(plan.id) : [];
      const unpaid = insts.filter(i => !i.paid_at);
      const balance = unpaid.reduce((s, i) => s + i.amount, 0);
      const nextDue = unpaid[0]?.due_date || null;
      const online = d.online_last_seen && (now - new Date(d.online_last_seen)) < 120000;
      const blockedCount = (await db.prepare('SELECT COUNT(*) n FROM blocked_apps WHERE device_id=?').get(d.id)).n;
      const { device_token_hash, sms_secret_hash, last_sim, sim_changed_at, restrictions_json, last_lat, last_lng, last_loc_at, applied_json, device_owner, app_version, permissions_json, ...safe } = d;
      const ack = await getAcknowledgement(db, d.id);
      let applied = null;
      try { applied = applied_json ? JSON.parse(applied_json) : null; } catch { applied = null; }
      let permissions = null;
      try { permissions = permissions_json ? JSON.parse(permissions_json) : null; } catch { permissions = null; }
      const restrictions = await getRestrictions(db, d.id);
      const retailer = await db.prepare('SELECT name FROM retailers WHERE id=?').get(d.retailer_id);
      return { ...safe, locked: d.status === 'locked', online: !!online, nextDue, balance,
        blockedCount, cameraDisabled: !!d.camera_disabled,
        restrictions, restrictionCount: Object.values(restrictions).filter(Boolean).length, simChanged: sim_changed_at != null,
        lastLocation: last_loc_at ? { lat: last_lat, lng: last_lng, at: last_loc_at } : null,
        released: !!d.released_at, adminActive: !!d.admin_active,
        uninstallProtected: !!device_token_hash && !!device_owner,
        retailerName: retailer?.name || null,
        enrolled: !!device_token_hash, deviceOwner: !!device_owner, appVersion: app_version || null, applied, permissions,
        controls: await getControls(db, d.id),
        loan: await loanSummary(db, d.id, now),
        acknowledged: !!ack, customerName: ack?.customerName || null, acknowledgedAt: ack?.agreedAt || null };
    })));
  });

  r.post('/devices/:id/plan', requireCapability('create_plan'), async (req, res) => {
    const id = Number(req.params.id);
    const dev = await db.prepare('SELECT * FROM devices WHERE id=?').get(id);
    if (!dev) return res.status(404).json({ error: 'no device' });
    const scope = scopeRetailer(req);
    if (scope && dev.retailer_id !== scope) return res.status(403).json({ error: 'not yours' });
    if (req.body && req.body.price !== undefined) {
      // EMI generator shape: price, advance, interest, months, processing fee.
      if (await db.prepare('SELECT id FROM emi_plans WHERE device_id=?').get(id)) return res.status(409).json({ error: 'device already has a plan' });
      let q;
      try { q = quote(req.body); } catch (e) { return res.status(400).json({ error: e.message }); }
      const planId = await db.transaction(async (tx) => await insertPlan(tx, id, q));
      await logEvent(db, { deviceId: id, actor: `admin:${req.admin.id}`, kind: 'plan_created', detail: { planId } });
      return res.status(201).json({ planId, instalments: q.rows, quote: q });
    }
    const { totalPrice, downPayment, instalmentAmount, months, startDate } = req.body || {};
    const nums = [totalPrice, downPayment, instalmentAmount, months];
    if (!nums.every(Number.isInteger) || nums.some(n => n < 0) || months < 1 || downPayment > totalPrice
        || !/^\d{4}-\d{2}-\d{2}$/.test(startDate || '')) {
      return res.status(400).json({ error: 'invalid plan' });
    }
    if (instalmentAmount <= 0 || instalmentAmount * (months - 1) > (totalPrice - downPayment)) {
      return res.status(400).json({ error: 'invalid plan' });
    }
    if (await db.prepare('SELECT id FROM emi_plans WHERE device_id=?').get(id)) {
      return res.status(409).json({ error: 'device already has a plan' });
    }
    const rows = buildSchedule({ totalPrice, downPayment, instalmentAmount, months, startDate });
    const planId = await db.transaction(async (tx) => {
      const planInfo = await tx.prepare(`INSERT INTO emi_plans(device_id,total_price,down_payment,instalment_amount,months,start_date)
        VALUES(?,?,?,?,?,?)`).run(id, totalPrice, downPayment, instalmentAmount, months, startDate);
      const pid = planInfo.lastInsertRowid;
      const ins = tx.prepare('INSERT INTO instalments(plan_id,seq,due_date,amount,status) VALUES(?,?,?,?,?)');
      for (const row of rows) await ins.run(pid, row.seq, row.dueDate, row.amount, 'due');
      return pid;
    });
    await logEvent(db, { deviceId: id, actor: `admin:${req.admin.id}`, kind: 'plan_created', detail: { planId } });
    res.status(201).json({ planId, instalments: rows });
  });

  const ownDeviceOr = async (req, res, id) => {
    const dev = await db.prepare('SELECT * FROM devices WHERE id=?').get(id);
    if (!dev) { res.status(404).json({ error: 'no device' }); return null; }
    const scope = scopeRetailer(req);
    if (scope && dev.retailer_id !== scope) { res.status(403).json({ error: 'not yours' }); return null; }
    return dev;
  };

  // The customer's loan acknowledgement: who agreed, when, to which terms and controls.
  r.get('/devices/:id/consent', async (req, res) => {
    const dev = await ownDeviceOr(req, res, Number(req.params.id)); if (!dev) return;
    const ack = await getAcknowledgement(db, dev.id);
    if (!ack) return res.status(404).json({ error: 'not acknowledged' });
    res.json(ack);
  });

  // Ask the device for a fresh fix: it reports its location when it takes this command.
  r.post('/devices/:id/locate', async (req, res) => {
    const dev = await ownDeviceOr(req, res, Number(req.params.id)); if (!dev) return;
    if (!(await getControls(db, dev.id)).location) return res.status(409).json({ error: 'location tracking is disabled for this device' });
    const commandId = await enqueue(db, dev.id, 'PING', { locate: true });
    await logEvent(db, { deviceId: dev.id, actor: `admin:${req.admin.id}`, kind: 'location_requested' });
    res.json({ commandId, requestedAt: new Date().toISOString() });
  });

  // Recent commands with their delivery state, so the console can show each one being acked.
  r.get('/devices/:id/commands', async (req, res) => {
    const dev = await ownDeviceOr(req, res, Number(req.params.id)); if (!dev) return;
    res.json((await db.prepare('SELECT id,type,status,created_at,acked_at,result_json FROM commands WHERE device_id=? ORDER BY id DESC LIMIT 30').all(dev.id))
      .map(c => ({ id: c.id, type: c.type, status: c.status, createdAt: c.created_at, ackedAt: c.acked_at,
        result: c.result_json ? JSON.parse(c.result_json) : null })));
  });

  r.get('/devices/:id/locations', async (req, res) => {
    const dev = await ownDeviceOr(req, res, Number(req.params.id)); if (!dev) return;
    res.json(await db.prepare('SELECT lat,lng,accuracy,at FROM device_locations WHERE device_id=? ORDER BY id DESC LIMIT ?')
      .all(dev.id, LOCATION_HISTORY_CAP));
  });

  // Signed SMS command for offline lock/unlock. The HMAC key is the stored sms_secret_hash
  // (the device derives it as sha256(rawSmsSecret)); ts gives the device replay protection.
  r.post('/devices/:id/sms-command', requireCapability('sms_command'), async (req, res) => {
    const dev = await ownDeviceOr(req, res, Number(req.params.id)); if (!dev) return;
    const cmd = req.body?.cmd;
    if (cmd !== 'LOCK' && cmd !== 'UNLOCK') return res.status(400).json({ error: 'cmd must be LOCK or UNLOCK' });
    if (!dev.sms_secret_hash) return res.status(409).json({ error: 'device has no sms secret (not enrolled)' });
    const ts = Math.floor(Date.now() / 1000);
    const sig = crypto.createHmac('sha256', dev.sms_secret_hash).update(`${cmd}:${ts}`).digest('hex');
    await logEvent(db, { deviceId: dev.id, actor: `admin:${req.admin.id}`, kind: 'sms_command_issued', detail: { cmd } });
    res.json({ text: `LOCKER:${cmd}:${ts}:${sig}` });
  });

  r.get('/devices/:id/instalments', async (req, res) => {
    const dev = await ownDeviceOr(req, res, Number(req.params.id)); if (!dev) return;
    const plan = await db.prepare('SELECT id FROM emi_plans WHERE device_id=?').get(dev.id);
    res.json(plan ? await db.prepare('SELECT * FROM instalments WHERE plan_id=? ORDER BY seq').all(plan.id) : []);
  });

  r.get('/devices/:id/apps', async (req, res) => {
    const dev = await ownDeviceOr(req, res, Number(req.params.id)); if (!dev) return;
    res.json(await getPickerList(db, dev.id));
  });

  r.get('/devices/:id/app-policy', async (req, res) => {
    const dev = await ownDeviceOr(req, res, Number(req.params.id)); if (!dev) return;
    res.json(await getPolicy(db, dev.id));
  });

  r.post('/devices/:id/app-policy', requireCapability('set_app_policy'), async (req, res) => {
    const dev = await ownDeviceOr(req, res, Number(req.params.id)); if (!dev) return;
    const { blockedPackages, cameraDisabled } = req.body || {};
    if (!Array.isArray(blockedPackages)) return res.status(400).json({ error: 'blockedPackages must be an array' });
    const reported = new Set((await db.prepare('SELECT package FROM device_apps WHERE device_id=?').all(dev.id)).map(x => x.package));
    const alreadyBlocked = new Set((await db.prepare('SELECT package FROM blocked_apps WHERE device_id=?').all(dev.id)).map(x => x.package));
    for (const p of blockedPackages) {
      if (typeof p !== 'string' || !isBlockable(p) || !(reported.has(p) || alreadyBlocked.has(p))) {
        return res.status(400).json({ error: 'invalid package' });
      }
    }
    const ctl = await getControls(db, dev.id);
    if (blockedPackages.length > 0 && !ctl.apps) return res.status(409).json({ error: 'app blocking is disabled for this device' });
    if (cameraDisabled === true && !ctl.camera) return res.status(409).json({ error: 'camera control is disabled for this device' });
    const cam = cameraDisabled === true;
    const stored = await setPolicy(db, dev.id, blockedPackages, cam);
    await logEvent(db, { deviceId: dev.id, actor: `admin:${req.admin.id}`, kind: 'app_policy_set', detail: { blocked: stored.length, cameraDisabled: cam } });
    res.json({ ok: true, blockedPackages: stored, cameraDisabled: cam });
  });

  // Per-device control set: which features the admin has enabled for this phone.
  r.get('/devices/:id/controls', async (req, res) => {
    const dev = await ownDeviceOr(req, res, Number(req.params.id)); if (!dev) return;
    res.json({ controls: await getControls(db, dev.id), available: DEVICE_CONTROLS });
  });

  r.post('/devices/:id/controls', requireCapability('create_device'), async (req, res) => {
    const dev = await ownDeviceOr(req, res, Number(req.params.id)); if (!dev) return;
    const controls = req.body?.controls ?? req.body;
    if (!controls || typeof controls !== 'object' || Array.isArray(controls)) {
      return res.status(400).json({ error: 'controls object required' });
    }
    const stored = await setControls(db, dev.id, controls);
    await logEvent(db, { deviceId: dev.id, actor: `admin:${req.admin.id}`, kind: 'controls_set',
      detail: { enabled: Object.keys(stored).filter(k => stored[k]) } });
    res.json({ ok: true, controls: stored });
  });

  r.get('/devices/:id/restrictions', async (req, res) => {
    const dev = await ownDeviceOr(req, res, Number(req.params.id)); if (!dev) return;
    res.json(await getRestrictions(db, dev.id));
  });

  r.post('/devices/:id/restrictions', requireCapability('set_restrictions'), async (req, res) => {
    const dev = await ownDeviceOr(req, res, Number(req.params.id)); if (!dev) return;
    let stored;
    try { stored = await setRestrictions(db, dev.id, req.body); } catch (e) { return res.status(400).json({ error: e.message }); }
    await logEvent(db, { deviceId: dev.id, actor: `admin:${req.admin.id}`, kind: 'restrictions_set', detail: { active: Object.keys(stored).filter(k => stored[k]) } });
    res.json(stored);
  });

  r.post('/devices/:id/sim-ack', async (req, res) => {
    const dev = await ownDeviceOr(req, res, Number(req.params.id)); if (!dev) return;
    await db.prepare('UPDATE devices SET sim_changed_at=NULL WHERE id=?').run(dev.id);
    await logEvent(db, { deviceId: dev.id, actor: `admin:${req.admin.id}`, kind: 'sim_ack' });
    res.json({ ok: true });
  });

  r.post('/devices/:id/lock', async (req, res) => {
    const dev = await ownDeviceOr(req, res, Number(req.params.id)); if (!dev) return;
    if (!(await getControls(db, dev.id)).lock) return res.status(409).json({ error: 'remote lock is disabled for this device' });
    await db.prepare("UPDATE devices SET status='locked' WHERE id=?").run(dev.id);
    const commandId = await enqueue(db, dev.id, 'LOCK', { message: dev.lock_message });
    await logEvent(db, { deviceId: dev.id, actor: `admin:${req.admin.id}`, kind: 'locked' });
    res.json({ commandId });
  });

  r.post('/devices/:id/unlock', async (req, res) => {
    const dev = await ownDeviceOr(req, res, Number(req.params.id)); if (!dev) return;
    await db.prepare("UPDATE devices SET status='unlocked', manual_unlock_at=? WHERE id=?").run(new Date().toISOString(), dev.id);
    const commandId = await enqueue(db, dev.id, 'UNLOCK', {});
    await logEvent(db, { deviceId: dev.id, actor: `admin:${req.admin.id}`, kind: 'unlocked' });
    res.json({ commandId });
  });

  // ---- App self-update: latest client/admin versions for the update banner ----
  r.get('/app-versions', (req, res) => {
    res.json({ client: latestFor('client', req), admin: latestFor('admin', req) });
  });

  // ---- Admin-pushed app install / update ----
  // Upload an APK (raw body): the web console sends the File as the request body with
  // x-label / x-package headers. Stored beside the DB, pushed to a device on demand.
  r.post('/apks', requireCapability('set_app_policy'), express.raw({ type: ['application/vnd.android.package-archive', 'application/octet-stream'], limit: '250mb' }), async (req, res) => {
    const buf = req.body;
    if (!Buffer.isBuffer(buf) || buf.length < 100) return res.status(400).json({ error: 'empty upload (send the APK as the request body)' });
    if (!(buf[0] === 0x50 && buf[1] === 0x4b)) return res.status(400).json({ error: 'not an APK (must be a .apk file)' });
    ensureApksDir();
    const id = crypto.randomBytes(12).toString('hex');
    const label = (req.get('x-label') || 'app').toString().slice(0, 80);
    const pkg = (req.get('x-package') || '').toString().slice(0, 120);
    fs.writeFileSync(apkPath(id), buf);
    await db.prepare('INSERT INTO pushed_apks(id,label,package,size,uploaded_by,created_at) VALUES(?,?,?,?,?,?)')
      .run(id, label, pkg || null, buf.length, req.admin.id, new Date().toISOString());
    await logEvent(db, { actor: `admin:${req.admin.id}`, kind: 'apk_uploaded', detail: { id, label, size: buf.length } });
    res.json({ id, label, package: pkg || null, size: buf.length });
  });

  r.get('/apks', async (req, res) => {
    res.json(await db.prepare('SELECT id,label,package,size,created_at FROM pushed_apks ORDER BY created_at DESC LIMIT 50').all());
  });

  r.delete('/apks/:id', requireCapability('set_app_policy'), async (req, res) => {
    const row = await db.prepare('SELECT id FROM pushed_apks WHERE id=?').get(req.params.id);
    if (!row) return res.status(404).json({ error: 'not found' });
    try { fs.unlinkSync(apkPath(req.params.id)); } catch { /* already gone */ }
    await db.prepare('DELETE FROM pushed_apks WHERE id=?').run(req.params.id);
    res.json({ ok: true });
  });

  // Push an uploaded APK to a device: the phone downloads it (device-authed) and installs
  // it silently as Device Owner, then acks the command with the result.
  r.post('/devices/:id/install-app', requireCapability('set_app_policy'), async (req, res) => {
    const dev = await ownDeviceOr(req, res, Number(req.params.id)); if (!dev) return;
    const apkId = req.body?.apkId;
    const row = apkId && await db.prepare('SELECT * FROM pushed_apks WHERE id=?').get(apkId);
    if (!row || !fs.existsSync(apkPath(apkId))) return res.status(404).json({ error: 'apk not found' });
    const commandId = await enqueue(db, dev.id, 'INSTALL_APP', { apkId, url: `/api/device/apk/${apkId}`, label: row.label, package: row.package });
    await logEvent(db, { deviceId: dev.id, actor: `admin:${req.admin.id}`, kind: 'install_app_pushed', detail: { apkId, label: row.label } });
    res.json({ commandId });
  });

  r.post('/instalments/:id/pay', async (req, res) => {
    const inst = await db.prepare('SELECT * FROM instalments WHERE id=?').get(Number(req.params.id));
    if (!inst) return res.status(404).json({ error: 'no instalment' });
    const plan = await db.prepare('SELECT * FROM emi_plans WHERE id=?').get(inst.plan_id);
    const dev = await ownDeviceOr(req, res, plan.device_id); if (!dev) return;
    if (inst.paid_at) return res.status(409).json({ error: 'already paid' });
    const { autoUnlocked } = await settleInstalment(db, inst, { actor: `admin:${req.admin.id}` });
    res.json({ paid: true, autoUnlocked });
  });

  // ---- Phase 3: automation, reminders, payment links ----
  r.get('/automation-settings', async (req, res) => {
    const scope = scopeRetailer(req);
    const s = await getSettings(db, scope && scope > 0 ? scope : null);
    res.json(scope ? s : { autoLockEnabled: s.global.autoLockEnabled, graceDays: s.global.graceDays, scope: 'global' });
  });

  r.put('/automation-settings', requireCapability('set_automation'), async (req, res) => {
    const { autoLockEnabled, graceDays } = req.body || {};
    if (typeof autoLockEnabled !== 'boolean' || !Number.isInteger(graceDays) || graceDays < 0 || graceDays > 365) {
      return res.status(400).json({ error: 'autoLockEnabled boolean and graceDays 0..365 required' });
    }
    const scope = scopeRetailer(req);
    if (scope === -1) return res.status(403).json({ error: 'no retailer' });
    if (scope) {
      await db.prepare('UPDATE retailers SET auto_lock_enabled=?, auto_lock_grace_days=? WHERE id=?').run(autoLockEnabled ? 1 : 0, graceDays, scope);
    } else {
      const up = db.prepare('REPLACE INTO settings(`key`,value) VALUES(?,?)');
      await up.run('auto_lock_enabled', autoLockEnabled ? '1' : '0');
      await up.run('auto_lock_grace_days', String(graceDays));
    }
    await logEvent(db, { actor: `admin:${req.admin.id}`, kind: 'automation_settings_set', detail: { autoLockEnabled, graceDays, retailerId: scope } });
    res.json({ ok: true, autoLockEnabled, graceDays });
  });

  r.post('/run-automation', requireCapability('run_automation'), async (req, res) => {
    const scope = scopeRetailer(req);
    res.json(await runAll(db, new Date(), scope));
  });

  r.post('/devices/:id/remind', async (req, res) => {
    const dev = await ownDeviceOr(req, res, Number(req.params.id)); if (!dev) return;
    const { title, body } = req.body || {};
    const data = { title: typeof title === 'string' ? title : undefined, body: typeof body === 'string' ? body : undefined };
    const n = await notify(db, { deviceId: dev.id, channel: 'push', stage: 'manual', template: 'manual_remind', data });
    await logEvent(db, { deviceId: dev.id, actor: `admin:${req.admin.id}`, kind: 'remind_sent' });
    res.json({ notificationId: n.id });
  });

  r.post('/devices/:id/alarm', async (req, res) => {
    const dev = await ownDeviceOr(req, res, Number(req.params.id)); if (!dev) return;
    const commandId = await enqueue(db, dev.id, 'ALARM', {});
    await logEvent(db, { deviceId: dev.id, actor: `admin:${req.admin.id}`, kind: 'alarm_sent' });
    res.json({ commandId });
  });

  r.post('/devices/:id/message', async (req, res) => {
    const dev = await ownDeviceOr(req, res, Number(req.params.id)); if (!dev) return;
    const { lockMessage, contactNumber } = req.body || {};
    if (lockMessage !== undefined && (typeof lockMessage !== 'string' || !lockMessage.trim())) return res.status(400).json({ error: 'invalid lockMessage' });
    if (contactNumber !== undefined && contactNumber !== null && typeof contactNumber !== 'string') return res.status(400).json({ error: 'invalid contactNumber' });
    if (lockMessage === undefined && contactNumber === undefined) return res.status(400).json({ error: 'lockMessage or contactNumber required' });
    const msg = lockMessage !== undefined ? lockMessage : dev.lock_message;
    const contact = contactNumber !== undefined ? contactNumber : dev.contact_number;
    await db.prepare('UPDATE devices SET lock_message=?, contact_number=? WHERE id=?').run(msg, contact, dev.id);
    const commandId = await enqueue(db, dev.id, 'SET_MESSAGE', { lockMessage: msg, contactNumber: contact });
    await logEvent(db, { deviceId: dev.id, actor: `admin:${req.admin.id}`, kind: 'message_set' });
    res.json({ commandId, lockMessage: msg, contactNumber: contact });
  });

  r.post('/instalments/:id/payment-link', async (req, res) => {
    const inst = await db.prepare('SELECT * FROM instalments WHERE id=?').get(Number(req.params.id));
    if (!inst) return res.status(404).json({ error: 'no instalment' });
    const plan = await db.prepare('SELECT * FROM emi_plans WHERE id=?').get(inst.plan_id);
    const dev = await ownDeviceOr(req, res, plan.device_id); if (!dev) return;
    res.json({ url: createPaymentLink(inst.id) });
  });

  r.get('/devices/:id/notifications', async (req, res) => {
    const dev = await ownDeviceOr(req, res, Number(req.params.id)); if (!dev) return;
    res.json(await db.prepare('SELECT * FROM notifications WHERE device_id=? ORDER BY id DESC').all(dev.id));
  });

  // ---- Phase 6: admin management and reports ----
  const publicAdmin = ({ password_hash, permissions_json, ...a }) => {
    let permissions = [];
    try { permissions = JSON.parse(permissions_json || '[]'); } catch { permissions = []; }
    return { ...a, permissions, capabilities: capabilitiesOf(a.role, permissions) };
  };
  const cleanPerms = (v) => (Array.isArray(v) ? [...new Set(v.filter(x => GRANTABLE.includes(x)))] : []);

  r.post('/admins', requireCapability('manage_admins'), async (req, res) => {
    const { password } = req.body || {};
    let { role, retailerId } = req.body || {};
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    if (!email || typeof password !== 'string' || !password) {
      return res.status(400).json({ error: 'email and password required' });
    }
    if (password.length < 8) return res.status(400).json({ error: 'password must be at least 8 characters' });
    if (req.admin.role === 'super') {
      if (role !== 'retailer' && role !== 'staff') return res.status(400).json({ error: 'role must be retailer or staff' });
      // A member with no store is on the super admin's own team and works across every store.
      if (retailerId == null) retailerId = null;
      else if (!Number.isInteger(retailerId) || !(await db.prepare('SELECT id FROM retailers WHERE id=?').get(retailerId))) {
        return res.status(400).json({ error: 'valid retailerId required' });
      }
    } else {
      if (req.admin.retailerId == null) return res.status(403).json({ error: 'no retailer' });
      role = 'staff';
      retailerId = req.admin.retailerId;
    }
    if (await db.prepare('SELECT id FROM admins WHERE email=?').get(email)) return res.status(409).json({ error: 'email already exists' });
    // Only the super admin hands out extra access.
    const perms = req.admin.role === 'super' ? cleanPerms(req.body?.permissions) : [];
    if (req.admin.role === 'super' && retailerId == null && !perms.includes('all_retailers')) perms.push('all_retailers');
    const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 80) : null;
    const info = await db.prepare('INSERT INTO admins(retailer_id,email,password_hash,role,created_at,permissions_json,name) VALUES(?,?,?,?,?,?,?)')
      .run(retailerId, email, bcrypt.hashSync(password, 10), role, new Date().toISOString(), JSON.stringify(perms), name);
    await logEvent(db, { actor: `admin:${req.admin.id}`, kind: 'admin_created', detail: { adminId: Number(info.lastInsertRowid), role, retailerId } });
    res.status(201).json({ id: Number(info.lastInsertRowid), email, name, role, retailerId, permissions: perms });
  });

  r.get('/admins', requireCapability('manage_admins'), async (req, res) => {
    const scope = scopeRetailer(req);
    const rows = scope
      ? await db.prepare('SELECT * FROM admins WHERE retailer_id=? ORDER BY id').all(scope)
      : await db.prepare('SELECT * FROM admins ORDER BY id').all();
    res.json(rows.map(publicAdmin));
  });

  r.put('/admins/:id/permissions', async (req, res) => {
    if (req.admin.role !== 'super') return res.status(403).json({ error: 'super only' });
    const target = await db.prepare('SELECT * FROM admins WHERE id=?').get(Number(req.params.id));
    if (!target) return res.status(404).json({ error: 'no such admin' });
    if (target.role === 'super') return res.status(400).json({ error: 'a super admin already has every permission' });
    if (!Array.isArray(req.body?.permissions) || req.body.permissions.some(x => !GRANTABLE.includes(x))) {
      return res.status(400).json({ error: `permissions must be a list from: ${GRANTABLE.join(', ')}` });
    }
    const perms = cleanPerms(req.body.permissions);
    await db.prepare('UPDATE admins SET permissions_json=? WHERE id=?').run(JSON.stringify(perms), target.id);
    await logEvent(db, { actor: `admin:${req.admin.id}`, kind: 'admin_permissions_set', detail: { adminId: target.id, permissions: perms } });
    res.json({ id: target.id, permissions: perms });
  });

  r.delete('/admins/:id', requireCapability('manage_admins'), async (req, res) => {
    const target = await db.prepare('SELECT * FROM admins WHERE id=?').get(Number(req.params.id));
    if (!target) return res.status(404).json({ error: 'no such admin' });
    if (target.id === req.admin.id) return res.status(400).json({ error: 'you cannot remove yourself' });
    if (req.admin.role !== 'super' && (target.role !== 'staff' || target.retailer_id !== req.admin.retailerId)) {
      return res.status(403).json({ error: 'forbidden' });
    }
    if (target.role === 'super' && (await db.prepare("SELECT COUNT(*) n FROM admins WHERE role='super'").get()).n <= 1) {
      return res.status(400).json({ error: 'cannot remove the last super admin' });
    }
    await db.prepare('DELETE FROM admins WHERE id=?').run(target.id);
    await logEvent(db, { actor: `admin:${req.admin.id}`, kind: 'admin_removed', detail: { adminId: target.id, email: target.email } });
    res.json({ ok: true });
  });

  const validDate = (v) => v === undefined || (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)
    && !isNaN(Date.parse(v + 'T00:00:00Z')) && new Date(v + 'T00:00:00Z').toISOString().slice(0, 10) === v);

  r.get('/reports/summary', requireCapability('view_reports'), async (req, res) => {
    const { from, to } = req.query;
    if (!validDate(from) || !validDate(to)) return res.status(400).json({ error: 'from/to must be YYYY-MM-DD' });
    const scope = scopeRetailer(req);
    const devs = scope
      ? await db.prepare('SELECT * FROM devices WHERE retailer_id=?').all(scope)
      : await db.prepare('SELECT * FROM devices').all();
    const ids = devs.map(d => d.id);
    const now = Date.now();
    const today = new Date().toISOString().slice(0, 10);
    const insts = ids.length
      ? await db.prepare(`SELECT i.*, p.device_id FROM instalments i JOIN emi_plans p ON p.id=i.plan_id
          WHERE p.device_id IN (${ids.map(() => '?').join(',')})`).all(...ids)
      : [];
    const overdueDevices = new Set(insts.filter(i => !i.paid_at && i.due_date < today).map(i => i.device_id));
    const outstanding = insts.filter(i => !i.paid_at).reduce((s, i) => s + i.amount, 0);
    const collections = insts.filter(i => {
      if (!i.paid_at) return false;
      const day = i.paid_at.slice(0, 10);
      return (!from || day >= from) && (!to || day <= to);
    }).reduce((s, i) => s + i.amount, 0);
    res.json({
      total: devs.length,
      locked: devs.filter(d => d.status === 'locked').length,
      unlocked: devs.filter(d => d.status !== 'locked').length,
      online: devs.filter(d => d.online_last_seen && now - new Date(d.online_last_seen) < 120000).length,
      overdue: overdueDevices.size,
      outstandingBalance: outstanding,
      collections,
      range: { from: from || null, to: to || null },
    });
  });

  r.get('/reports/events', requireCapability('view_reports'), async (req, res) => {
    const { deviceId, kind, from, to } = req.query;
    if (!validDate(from) || !validDate(to)) return res.status(400).json({ error: 'from/to must be YYYY-MM-DD' });
    if (deviceId !== undefined && !/^\d+$/.test(deviceId)) return res.status(400).json({ error: 'invalid deviceId' });
    const where = []; const args = [];
    const scope = scopeRetailer(req);
    if (scope) { where.push('e.device_id IN (SELECT id FROM devices WHERE retailer_id=?)'); args.push(scope); }
    if (deviceId !== undefined) { where.push('e.device_id=?'); args.push(Number(deviceId)); }
    if (kind) { where.push('e.kind=?'); args.push(String(kind)); }
    if (from) { where.push('e.created_at >= ?'); args.push(from); }
    if (to) { where.push('e.created_at < ?'); args.push(new Date(new Date(to).getTime() + 86400000).toISOString().slice(0, 10)); }
    const rows = await db.prepare(`SELECT e.* FROM events e ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY e.id DESC LIMIT 200`).all(...args);
    res.json(rows.map(e => ({ id: e.id, deviceId: e.device_id, actor: e.actor, kind: e.kind,
      detail: e.detail_json ? JSON.parse(e.detail_json) : null, createdAt: e.created_at })));
  });

  accountRoutes(r, db, { ownDeviceOr });
  return r;
}
