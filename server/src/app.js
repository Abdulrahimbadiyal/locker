import express from 'express';
import cookieParser from 'cookie-parser';
import bcrypt from 'bcryptjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { signAdmin, requireAdmin } from './auth.js';
import { adminRouter } from './routes/admin.js';
import { deviceRouter } from './routes/device.js';
import { paymentsRouter } from './routes/payments.js';

export function createApp(db) {
  const app = express();
  app.use(express.json());
  app.use(cookieParser());

  app.post('/api/admin/login', (req, res) => {
    const { email, password } = req.body || {};
    const admin = db.prepare('SELECT * FROM admins WHERE email=?').get(email);
    if (!admin || !bcrypt.compareSync(password || '', admin.password_hash)) {
      return res.status(401).json({ error: 'invalid credentials' });
    }
    const token = signAdmin({ id: admin.id, role: admin.role, retailerId: admin.retailer_id });
    res.cookie('locker_admin', token, { httpOnly: true, sameSite: 'lax' });
    res.json({ id: admin.id, role: admin.role, retailerId: admin.retailer_id });
  });

  app.post('/api/admin/logout', (req, res) => { res.clearCookie('locker_admin'); res.json({ ok: true }); });
  app.get('/api/admin/me', requireAdmin, (req, res) => res.json(req.admin));

  app.use('/api/admin', adminRouter(db));
  app.use('/api/device', deviceRouter(db));
  app.use('/api/payments', paymentsRouter(db));

  app.get('/api/health', (req, res) => res.json({ ok: true }));
  const __dir = path.dirname(fileURLToPath(import.meta.url));
  const spa = path.join(__dir, '..', 'public', 'admin');
  app.use('/admin', express.static(spa));
  app.get('/admin/*', (req, res) => res.sendFile(path.join(spa, 'index.html')));

  app.locals.db = db;
  return app;
}
