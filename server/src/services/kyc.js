// Customer identity numbers (PAN, Aadhaar). Stored encrypted (AES-256-GCM); every list
// shows only a masked form. The full value is released by one audited, permissioned route.
import crypto from 'node:crypto';

const key = () => crypto.createHash('sha256').update('kyc:' + (process.env.KYC_KEY || process.env.JWT_SECRET || 'change-me-in-production')).digest();

export function seal(plain) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const body = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), body].map(b => b.toString('base64')).join('.');
}

export function open(sealed) {
  try {
    const [iv, tag, body] = String(sealed).split('.').map(s => Buffer.from(s, 'base64'));
    const d = crypto.createDecipheriv('aes-256-gcm', key(), iv);
    d.setAuthTag(tag);
    return Buffer.concat([d.update(body), d.final()]).toString('utf8');
  } catch { return null; }
}

export const normPan = (v) => String(v || '').toUpperCase().replace(/\s+/g, '');
export const normAadhaar = (v) => String(v || '').replace(/[\s-]+/g, '');
export const validPan = (v) => /^[A-Z]{5}[0-9]{4}[A-Z]$/.test(v);
export const validAadhaar = (v) => /^[2-9][0-9]{11}$/.test(v);
export const validImei = (v) => /^[0-9]{15}$/.test(v);
export const maskPan = (last4) => (last4 ? 'XXXXXX' + last4 : null);
export const maskAadhaar = (last4) => (last4 ? 'XXXX XXXX ' + last4 : null);
