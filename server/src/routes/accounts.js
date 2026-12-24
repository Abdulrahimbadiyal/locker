// Customer accounts: KYC, the EMI generator, the customer list with its categories, and
// releasing a phone (the only way the client app comes off a managed device).
import crypto from 'node:crypto';
import { requireCapability, can } from '../services/capabilities.js';
import { quote } from '../services/emi.js';
import { logEvent, enqueue } from '../services/commands.js';
import { loanSummary, getAcknowledgement } from '../services/loan.js';
import { seal, open, normPan, normAadhaar, validPan, validAadhaar, validImei, maskPan, maskAadhaar } from '../services/kyc.js';
import { scopeRetailer, insertPlan } from './admin.js';
import { setControls } from '../services/devicecontrols.js';

const genKey = () => 'LK-' + crypto.randomBytes(5).toString('hex').toUpperCase();

// One word per loan, used to filter the customer list.
//   pending   : account created, phone not activated yet
//   active    : paying on time
//   default   : at least one EMI past its due date
//   suspended : phone locked by the financier
//   closed    : every EMI received, or the phone released
export function loanStatus(dev, loan) {
  if (dev.released_at || (loan && loan.balanceCount === 0)) return 'closed';
  if (dev.status === 'locked') return 'suspended';
  if (!dev.device_token_hash) return 'pending';
  if (loan && loan.overdueCount > 0) return 'default';
  return 'active';
}
const RANK = ['suspended', 'default', 'active', 'pending', 'closed'];

export function accountRoutes(r, db, { ownDeviceOr }) {
  r.post('/emi/quote', (req, res) => {
    try { res.json(quote(req.body || {})); } catch (e) { res.status(400).json({ error: e.message }); }
  });

  // Customer + phone + EMI plan + activation code in one step.
  r.post('/accounts', requireCapability('create_device'), requireCapability('create_plan'), async (req, res) => {
    const { customer = {}, device = {}, plan = {}, lockMessage, contactNumber } = req.body || {};
    const scope = scopeRetailer(req);
    const retailerId = scope ?? req.body?.retailerId;
    if (scope === -1) return res.status(403).json({ error: 'no retailer' });
    const retailer = Number.isInteger(retailerId) ? await db.prepare('SELECT * FROM retailers WHERE id=?').get(retailerId) : null;
    if (!retailer) return res.status(400).json({ error: 'valid retailerId required' });
    const name = typeof customer.name === 'string' ? customer.name.trim() : '';
    const phone = String(customer.phone || '').replace(/[\s-]+/g, '');
    const isTracker = device.serviceType === 'tracker';
    const pan = normPan(customer.pan), aadhaar = normAadhaar(customer.aadhaar);
    const imei = String(device.imei || '').replace(/\s+/g, '');
    if (!name) return res.status(400).json({ error: 'customer name required' });
    if (!/^\+?[0-9]{10,13}$/.test(phone)) return res.status(400).json({ error: 'customer phone must be 10 to 13 digits' });
    // Phone Tracker is minimal: name + mobile + IMEI, Aadhaar optional, no PAN, no EMI plan.
    if (isTracker) {
      if (aadhaar && !validAadhaar(aadhaar)) return res.status(400).json({ error: 'Aadhaar must be 12 digits' });
    } else {
      if (!validPan(pan)) return res.status(400).json({ error: 'PAN must look like ABCDE1234F' });
      if (!validAadhaar(aadhaar)) return res.status(400).json({ error: 'Aadhaar must be 12 digits' });
    }
    if (!validImei(imei)) return res.status(400).json({ error: 'IMEI must be 15 digits' });
    if (await db.prepare('SELECT id FROM devices WHERE imei=? AND released_at IS NULL').get(imei)) {
      return res.status(409).json({ error: 'a device with this IMEI is already registered' });
    }
    let q = null;
    if (!isTracker) {
      try { q = quote(plan); } catch (e) { return res.status(400).json({ error: e.message }); }
    }

    // Super admins mint the activation code; a store uses one it was issued.
    let key = null;
    if (req.admin.role !== 'super') {
      key = await db.prepare("SELECT * FROM license_keys WHERE retailer_id=? AND status='assigned' AND device_id IS NULL ORDER BY id").get(retailer.id);
      if (!key) return res.status(409).json({ error: 'no free activation code for this store: ask the super admin to issue one' });
    }
    const now = new Date().toISOString();
    const out = await db.transaction(async (tx) => {
      const code = key ? key.key : genKey();
      if (!key) await tx.prepare('INSERT INTO license_keys(`key`,retailer_id,status,created_at) VALUES(?,?,?,?)').run(code, retailer.id, 'assigned', now);
      const cust = await tx.prepare(`INSERT INTO customers(retailer_id,name,phone,address,pan_enc,pan_last4,aadhaar_enc,aadhaar_last4,created_by,created_at)
        VALUES(?,?,?,?,?,?,?,?,?,?)`).run(retailer.id, name, phone, String(customer.address || '').trim().slice(0, 300) || null,
        pan ? seal(pan) : null, pan ? pan.slice(-4) : null,
        aadhaar ? seal(aadhaar) : null, aadhaar ? aadhaar.slice(-4) : null, req.admin.id, now);
      const serviceType = isTracker ? 'tracker' : 'emi';
      const dev = await tx.prepare(`INSERT INTO devices(retailer_id,customer_id,imei,model,phone_number,status,lock_message,contact_number,service_type)
        VALUES(?,?,?,?,?,'unlocked',?,?,?)`).run(retailer.id, cust.lastInsertRowid, imei, String(device.model || '').trim().slice(0, 80) || 'Phone', phone,
        (typeof lockMessage === 'string' && lockMessage.trim()) || 'Please clear your overdue EMI to unlock.',
        (typeof contactNumber === 'string' && contactNumber.trim()) || retailer.phone || null, serviceType);
      await tx.prepare('UPDATE license_keys SET device_id=? WHERE `key`=?').run(dev.lastInsertRowid, code);
      if (!isTracker && q) await insertPlan(tx, dev.lastInsertRowid, q);
      // Which controls this device is allowed. Tracker is always location/anti-theft only;
      // EMI uses whatever the admin chose on the add-device form.
      if (isTracker) {
        await setControls(tx, dev.lastInsertRowid, { lock: false, apps: false, camera: false, location: true });
      } else if (device.controls && typeof device.controls === 'object' && !Array.isArray(device.controls)) {
        await setControls(tx, dev.lastInsertRowid, device.controls);
      }
      return { customerId: Number(cust.lastInsertRowid), deviceId: Number(dev.lastInsertRowid), enrolCode: code };
    });
    await logEvent(db, { deviceId: out.deviceId, actor: `admin:${req.admin.id}`, kind: 'account_created', detail: { customerId: out.customerId } });
    res.status(201).json({ ...out, quote: q });
  });

  const customerView = async (c, now) => {
    const devs = await Promise.all((await db.prepare('SELECT * FROM devices WHERE customer_id=? ORDER BY id').all(c.id)).map(async d => {
      const loan = await loanSummary(db, d.id, now);
      const ack = await getAcknowledgement(db, d.id);
      const key = d.device_token_hash ? null : await db.prepare("SELECT `key` FROM license_keys WHERE device_id=? AND status!='activated'").get(d.id);
      return { id: d.id, model: d.model, imei: d.imei, locked: d.status === 'locked', enrolled: !!d.device_token_hash,
        released: !!d.released_at, deviceOwner: !!d.device_owner, acknowledgedAt: ack?.agreedAt || null,
        enrolCode: key?.key || null, status: loanStatus(d, loan), loan };
    }));
    const sum = (f) => devs.reduce((s, d) => s + (d.loan ? f(d.loan) : 0), 0);
    const retailer = await db.prepare('SELECT name FROM retailers WHERE id=?').get(c.retailer_id);
    return { id: c.id, name: c.name, phone: c.phone, address: c.address, retailerId: c.retailer_id,
      retailerName: retailer?.name || null,
      pan: maskPan(c.pan_last4), aadhaar: maskAadhaar(c.aadhaar_last4), createdAt: c.created_at,
      status: devs.map(d => d.status).sort((a, b) => RANK.indexOf(a) - RANK.indexOf(b))[0] || 'pending',
      devices: devs,
      totals: { loanAmount: sum(l => l.principal), interest: sum(l => l.interestTotal), repayable: sum(l => l.totalRepayable),
        advancePaid: sum(l => l.downPayment), processingFees: sum(l => l.processingFee),
        emisPaid: sum(l => l.paidCount), emisBalance: sum(l => l.balanceCount), emisOverdue: sum(l => l.overdueCount),
        paidAmount: sum(l => l.paidAmount), outstanding: sum(l => l.outstanding), overdueAmount: sum(l => l.overdueAmount) } };
  };

  // ?status=active|default|suspended|closed|pending  ?q=name, phone or IMEI
  r.get('/customers', async (req, res) => {
    const scope = scopeRetailer(req), now = new Date();
    const rows = scope
      ? await db.prepare('SELECT * FROM customers WHERE retailer_id=? ORDER BY id DESC').all(scope)
      : await db.prepare('SELECT * FROM customers ORDER BY id DESC').all();
    const all = await Promise.all(rows.map(c => customerView(c, now)));
    const counts = Object.fromEntries(RANK.map(s => [s, all.filter(c => c.status === s).length]));
    const { status } = req.query;
    const q = String(req.query.q || '').trim().toLowerCase();
    if (status !== undefined && !RANK.includes(status)) return res.status(400).json({ error: `status must be one of: ${RANK.join(', ')}` });
    const list = all.filter(c => (!status || c.status === status)
      && (!q || c.name.toLowerCase().includes(q) || (c.phone || '').includes(q) || c.devices.some(d => (d.imei || '').includes(q))));
    const t = (f) => all.reduce((s, c) => s + f(c.totals), 0);
    res.json({ counts: { all: all.length, ...counts },
      totals: { loanAmount: t(x => x.loanAmount), paidAmount: t(x => x.paidAmount), outstanding: t(x => x.outstanding), overdueAmount: t(x => x.overdueAmount) },
      customers: list });
  });

  const ownCustomerOr = async (req, res) => {
    const c = await db.prepare('SELECT * FROM customers WHERE id=?').get(Number(req.params.id));
    if (!c) { res.status(404).json({ error: 'no customer' }); return null; }
    const scope = scopeRetailer(req);
    if (scope && c.retailer_id !== scope) { res.status(403).json({ error: 'not yours' }); return null; }
    return c;
  };

  // The customer with the EMI chart of each loan.
  r.get('/customers/:id', async (req, res) => {
    const c = await ownCustomerOr(req, res); if (!c) return;
    const v = await customerView(c, new Date());
    for (const d of v.devices) {
      const plan = await db.prepare('SELECT id FROM emi_plans WHERE device_id=?').get(d.id);
      d.instalments = plan ? (await db.prepare('SELECT * FROM instalments WHERE plan_id=? ORDER BY seq').all(plan.id))
        .map(i => ({ id: i.id, seq: i.seq, dueDate: i.due_date, amount: i.amount, principal: i.principal, interest: i.interest,
          paidAt: i.paid_at, overdue: !i.paid_at && new Date(i.due_date + 'T00:00:00Z') < new Date() })) : [];
    }
    res.json(v);
  });

  // Full PAN / Aadhaar: permissioned and written to the audit log every time.
  r.get('/customers/:id/kyc', requireCapability('view_kyc'), async (req, res) => {
    const c = await ownCustomerOr(req, res); if (!c) return;
    await logEvent(db, { actor: `admin:${req.admin.id}`, kind: 'kyc_viewed', detail: { customerId: c.id } });
    res.json({ pan: c.pan_enc ? open(c.pan_enc) : null, aadhaar: c.aadhaar_enc ? open(c.aadhaar_enc) : null });
  });

  // Undo a wrongly ticked EMI.
  r.post('/instalments/:id/unpay', async (req, res) => {
    const inst = await db.prepare('SELECT * FROM instalments WHERE id=?').get(Number(req.params.id));
    if (!inst) return res.status(404).json({ error: 'no instalment' });
    const plan = await db.prepare('SELECT * FROM emi_plans WHERE id=?').get(inst.plan_id);
    const dev = await ownDeviceOr(req, res, plan.device_id); if (!dev) return;
    if (!can(req.admin.role, 'create_plan', req.admin.permissions)) return res.status(403).json({ error: 'forbidden' });
    if (!inst.paid_at) return res.status(409).json({ error: 'not marked received' });
    await db.prepare("UPDATE instalments SET paid_at=NULL, status='due' WHERE id=?").run(inst.id);
    await logEvent(db, { deviceId: dev.id, actor: `admin:${req.admin.id}`, kind: 'instalment_unpaid', detail: { instalmentId: inst.id } });
    res.json({ ok: true });
  });

  // Take the phone out of management: lift every control, then tell the client app to
  // drop Device Owner so it can be uninstalled. Nothing else removes the app.
  r.post('/devices/:id/release', requireCapability('release_device'), async (req, res) => {
    const dev = await ownDeviceOr(req, res, Number(req.params.id)); if (!dev) return;
    if (dev.released_at) return res.status(409).json({ error: 'already released' });
    const now = new Date().toISOString();
    let commandId = null;
    await db.transaction(async (tx) => {
      await tx.prepare('DELETE FROM blocked_apps WHERE device_id=?').run(dev.id);
      await tx.prepare("UPDATE devices SET status='unlocked', camera_disabled=0, restrictions_json='{}', released_at=?, manual_unlock_at=? WHERE id=?").run(now, now, dev.id);
      await tx.prepare("UPDATE commands SET status='acked', acked_at=?, result_json=? WHERE device_id=? AND status IN ('pending','sent')")
        .run(now, JSON.stringify({ ok: false, detail: 'superseded by release' }), dev.id);
      if (dev.device_token_hash) commandId = Number(await enqueue(tx, dev.id, 'RELEASE', {}));
    });
    await logEvent(db, { deviceId: dev.id, actor: `admin:${req.admin.id}`, kind: 'released' });
    res.json({ ok: true, commandId, releasedAt: now });
  });
}
