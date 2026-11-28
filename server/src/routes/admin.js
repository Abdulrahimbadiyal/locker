import express from 'express';
import crypto from 'node:crypto';
import { requireAdmin } from '../auth.js';
import { buildSchedule } from '../services/emi.js';
import { logEvent } from '../services/commands.js';

const genKey = () => 'LK-' + crypto.randomBytes(5).toString('hex').toUpperCase();
export const scopeRetailer = (req) => (req.admin.role === 'super' ? null : req.admin.retailerId);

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
    const key = db.prepare("SELECT * FROM license_keys WHERE key=?").get(licenseKey);
    if (!key || key.status === 'activated') return res.status(400).json({ error: 'invalid or used key' });
    const scope = scopeRetailer(req);
    if (scope && key.retailer_id !== scope) return res.status(403).json({ error: 'key not yours' });
    const info = db.prepare(`INSERT INTO devices(retailer_id,imei,model,phone_number,status,lock_message,contact_number)
      VALUES(?,?,?,?,'unlocked',?,?)`).run(key.retailer_id, imei, model, phoneNumber, lockMessage || 'EMI overdue', contactNumber || null);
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
      return { ...d, locked: d.status === 'locked', online: !!online, nextDue, balance };
    }));
  });

  r.post('/devices/:id/plan', (req, res) => {
    const id = Number(req.params.id);
    const dev = db.prepare('SELECT * FROM devices WHERE id=?').get(id);
    if (!dev) return res.status(404).json({ error: 'no device' });
    const scope = scopeRetailer(req);
    if (scope && dev.retailer_id !== scope) return res.status(403).json({ error: 'not yours' });
    const { totalPrice, downPayment, instalmentAmount, months, startDate } = req.body || {};
    const planInfo = db.prepare(`INSERT INTO emi_plans(device_id,total_price,down_payment,instalment_amount,months,start_date)
      VALUES(?,?,?,?,?,?)`).run(id, totalPrice, downPayment, instalmentAmount, months, startDate);
    const planId = planInfo.lastInsertRowid;
    const rows = buildSchedule({ totalPrice, downPayment, instalmentAmount, months, startDate });
    const ins = db.prepare('INSERT INTO instalments(plan_id,seq,due_date,amount,status) VALUES(?,?,?,?,?)');
    for (const row of rows) ins.run(planId, row.seq, row.dueDate, row.amount, 'due');
    logEvent(db, { deviceId: id, actor: `admin:${req.admin.id}`, kind: 'plan_created', detail: { planId } });
    res.status(201).json({ planId, instalments: rows });
  });

  return r;
}
