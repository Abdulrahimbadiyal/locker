import express from 'express';
import 'express-async-errors'; // route/middleware promise rejections flow to the error handler
import cookieParser from 'cookie-parser';
import bcrypt from 'bcryptjs';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { signAdmin, requireAdmin } from './auth.js';
import { adminRouter } from './routes/admin.js';
import { deviceRouter } from './routes/device.js';
import { paymentsRouter } from './routes/payments.js';

export function createApp(db) {
  const app = express();
  // Device app reports carry base64 launcher icons for every installed app, so allow a
  // generous JSON body. (APK uploads use express.raw on their own route.)
  app.use(express.json({ limit: '25mb' }));
  app.use(cookieParser());

  app.post('/api/admin/login', async (req, res) => {
    const { email, password } = req.body || {};
    const admin = await db.prepare('SELECT * FROM admins WHERE email=?').get(email);
    if (!admin || !bcrypt.compareSync(password || '', admin.password_hash)) {
      return res.status(401).json({ error: 'invalid credentials' });
    }
    const token = signAdmin({ id: admin.id, role: admin.role, retailerId: admin.retailer_id });
    res.cookie('locker_admin', token, { httpOnly: true, sameSite: 'lax' });
    // The web console uses the cookie; the native admin app stores `token` and
    // sends it as `Authorization: Bearer <token>`.
    res.json({ id: admin.id, role: admin.role, retailerId: admin.retailer_id, name: admin.name, token });
  });

  app.post('/api/admin/logout', (req, res) => { res.clearCookie('locker_admin'); res.json({ ok: true }); });
  app.get('/api/admin/me', requireAdmin, (req, res) => res.json(req.admin));

  app.use('/api/admin', adminRouter(db));
  app.use('/api/device', deviceRouter(db));
  app.use('/api/payments', paymentsRouter(db));

  app.get('/api/health', (req, res) => res.json({ ok: true }));

  // The console is the front door.
  app.get('/', (req, res) => res.redirect('/admin/'));

  // Client APK downloads (admin is the web console at /admin — no admin APK).
  const downloadsDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'downloads');
  app.get('/downloads', (req, res) => {
    let files = [];
    // Only the installable APKs are listed; support files like version.json stay hidden.
    try { files = fs.readdirSync(downloadsDir).filter(f => !f.startsWith('.') && f.endsWith('.apk')); } catch { /* none */ }
    const esc = (x) => String(x).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const isAdmin = (f) => /admin/i.test(f);
    const link = (f) => `<li><a class="btn" href="/downloads/${encodeURIComponent(f)}">${esc(f)}</a></li>`;
    const clientFiles = files.filter(f => !isAdmin(f));
    const adminFiles = files.filter(isAdmin);
    const rows = clientFiles.length ? clientFiles.map(link).join('') : '<li class="muted">No files uploaded yet.</li>';
    const adminRows = adminFiles.length ? adminFiles.map(link).join('') : '';
    res.set('Content-Type', 'text/html; charset=utf-8').send(`<!doctype html><html><head><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>Locker downloads</title><style>body{font:15px/1.5 -apple-system,system-ui,sans-serif;background:#0b0f14;color:#f4f7fa;max-width:720px;margin:0 auto;padding:24px}h1{font-size:24px}a{color:#2f80ed}.muted{color:#9aa7b5}.card{background:#141b24;border:1px solid #263241;border-radius:14px;padding:18px;margin:16px 0}ul{list-style:none;padding:0}.btn{display:inline-block;background:#2f80ed;color:#fff;text-decoration:none;padding:12px 18px;border-radius:10px;font-weight:600;margin:6px 0}ol{padding-left:20px}</style></head><body><h1>Locker</h1><div class="card"><h2>Client app (Android)</h2><ul>${rows}</ul><ol><li>Open this page on the Android phone in Chrome and tap <b>${esc(clientFiles.find(f => f.endsWith('.apk')) || 'the APK')}</b>.</li><li>When asked, allow Chrome to install unknown apps, then tap Install (or <b>Update</b> if Locker is already installed &mdash; it updates in place and stays activated). If Play Protect warns, tap &ldquo;More details &rarr; Install anyway&rdquo;.</li><li>Open Locker and tap <b>Allow</b> on each prompt: it asks for every permission it needs straight away.</li><li>Enter the activation code from the admin console. The Server URL is pre-filled (https://${esc(req.get('host') || '')}).</li><li class="muted">Only if Android says &ldquo;App not installed&rdquo; (an old build signed differently): Settings &rarr; Security &rarr; Device admin apps &rarr; turn off Locker, uninstall it, then install again.</li></ol></div><div class="card"><h2>Admin</h2><p>The admin console runs in the browser at <a href="/admin">/admin</a> (add it to your home screen).</p>${adminRows ? `<p>Or install the Android admin app:</p><ul>${adminRows}</ul><p class="muted">Sign in with your admin email and password; the server URL is pre-filled (https://${esc(req.get('host') || '')}).</p>` : ''}</div></body></html>`);
  });
  // Direct, force-download link: /download/<filename>
  app.get('/download/:file', (req, res) => {
    const name = path.basename(req.params.file);
    const full = path.join(downloadsDir, name);
    if (!name || name.startsWith('.') || !fs.existsSync(full)) return res.status(404).send('not found');
    res.download(full, name);
  });
  // APKs: correct MIME, save-as-file, and no caching so a replaced build is always fetched fresh.
  app.use('/downloads', express.static(downloadsDir, {
    setHeaders(res, file) {
      if (file.endsWith('.apk')) {
        res.set('Content-Type', 'application/vnd.android.package-archive');
        res.set('Content-Disposition', `attachment; filename="${path.basename(file)}"`);
        res.set('Cache-Control', 'no-cache');
      } else if (file.endsWith('version.json')) {
        // The update manifest must never be served stale, so existing clients see new builds.
        res.set('Cache-Control', 'no-cache');
      }
    },
  }));
  const __dir = path.dirname(fileURLToPath(import.meta.url));
  const spa = path.join(__dir, '..', 'public', 'admin');
  // /admin is the Locker Control console. The older React panel stays at /admin/index.html.
  // (Express matches '/admin' and '/admin/' with one route, so tell them apart by the URL.)
  // Admin console HTML must revalidate so a redeployed console reaches admins at once.
  const noCacheHtml = (res, file) => { if (file.endsWith('.html')) res.set('Cache-Control', 'no-cache'); };
  app.get('/admin', (req, res) => (req.originalUrl.split('?')[0].endsWith('/')
    ? res.set('Cache-Control', 'no-cache').sendFile(path.join(spa, 'control.html')) : res.redirect('/admin/')));
  app.use('/admin', express.static(spa, { redirect: false, setHeaders: noCacheHtml }));
  app.get('/admin/*', (req, res) => res.set('Cache-Control', 'no-cache').sendFile(path.join(spa, 'index.html')));

  // JSON error handler: async route/middleware rejections land here (via express-async-errors).
  app.use((err, req, res, next) => {
    console.error('[error]', err && err.stack ? err.stack : err);
    if (res.headersSent) return next(err);
    res.status(err.status || 500).json({ error: err.message || 'server error' });
  });

  app.locals.db = db;
  return app;
}
