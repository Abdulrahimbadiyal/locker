import express from 'express';
import crypto from 'node:crypto';
import { requireAdmin } from '../auth.js';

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

  return r;
}
