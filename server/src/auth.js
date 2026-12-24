import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';

const secret = () => process.env.JWT_SECRET || 'change-me-in-production';

export const hashToken = (raw) => crypto.createHash('sha256').update(raw).digest('hex');
export function newDeviceToken() {
  const raw = crypto.randomBytes(32).toString('hex');
  return { raw, hash: hashToken(raw) };
}
export function newSmsSecret() {
  const raw = crypto.randomBytes(24).toString('hex');
  return { raw, hash: hashToken(raw) };
}
export const signAdmin = (payload) => jwt.sign(payload, secret(), { expiresIn: '12h' });
export function verifyAdmin(token) {
  try { return jwt.verify(token, secret(), { algorithms: ['HS256'] }); } catch { return null; }
}

export function requireAdmin(req, res, next) {
  // Web console sends the JWT as an httpOnly cookie; the native admin app sends
  // it as `Authorization: Bearer <token>`. Accept either.
  const h = req.headers.authorization || '';
  const bearer = h.startsWith('Bearer ') ? h.slice(7) : null;
  const token = req.cookies?.locker_admin || bearer;
  const admin = token && verifyAdmin(token);
  if (!admin) return res.status(401).json({ error: 'unauthorized' });
  req.admin = admin;
  next();
}

export function requireDevice(db) {
  return async (req, res, next) => {
    try {
      const h = req.headers.authorization || '';
      const raw = h.startsWith('Bearer ') ? h.slice(7) : null;
      if (!raw) return res.status(401).json({ error: 'no token' });
      const device = await db.prepare('SELECT * FROM devices WHERE device_token_hash=?').get(hashToken(raw));
      if (!device) return res.status(401).json({ error: 'bad token' });
      req.device = device;
      next();
    } catch (e) { next(e); }
  };
}
