// PaymentProvider interface: createPaymentLink(instalmentId) -> url, verifyWebhook(body) -> bool.
// The default StubPaymentProvider is local only; a real provider verifies its own signature.
import crypto from 'node:crypto';
import { shouldAutoUnlock } from './emi.js';
import { logEvent, enqueue } from './commands.js';

// The stub webhook is a dev/test tool: off in production unless ENABLE_STUB_PAYMENTS=1.
export const stubPaymentsEnabled = () =>
  process.env.ENABLE_STUB_PAYMENTS === '1' || process.env.NODE_ENV !== 'production';

// Expected signature: STUB_PAYMENT_SIGNATURE, defaulting to 'test-sig' outside production only.
const expectedSignature = () =>
  process.env.STUB_PAYMENT_SIGNATURE || (process.env.NODE_ENV !== 'production' ? 'test-sig' : null);

export class StubPaymentProvider {
  createPaymentLink(instalmentId) { return `/_stub/pay/${instalmentId}`; }
  verifyWebhook(body) {
    const expected = expectedSignature();
    const got = body && body.signature;
    if (!expected || typeof got !== 'string') return false;
    const a = Buffer.from(got), b = Buffer.from(expected);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }
}

let provider = new StubPaymentProvider();
export const setPaymentProvider = (p) => { provider = p; };
export const createPaymentLink = (instalmentId) => provider.createPaymentLink(instalmentId);
export const verifyWebhook = (body) => provider.verifyWebhook(body);

// Shared by the admin pay route and the payment webhook: mark paid, then run the Phase 1 auto-unlock.
export async function settleInstalment(db, inst, { actor }) {
  const plan = await db.prepare('SELECT * FROM emi_plans WHERE id=?').get(inst.plan_id);
  const dev = await db.prepare('SELECT * FROM devices WHERE id=?').get(plan.device_id);
  await db.prepare("UPDATE instalments SET paid_at=?, status='paid' WHERE id=?").run(new Date().toISOString(), inst.id);
  await logEvent(db, { deviceId: dev.id, actor, kind: 'instalment_paid', detail: { instalmentId: inst.id } });
  const all = await db.prepare('SELECT * FROM instalments WHERE plan_id=?').all(plan.id);
  let autoUnlocked = false;
  if (shouldAutoUnlock({ deviceStatus: dev.status, instalments: all, now: new Date() })) {
    await db.prepare("UPDATE devices SET status='unlocked' WHERE id=?").run(dev.id);
    await enqueue(db, dev.id, 'UNLOCK', { reason: 'paid' });
    await logEvent(db, { deviceId: dev.id, actor: 'system', kind: 'auto_unlocked' });
    autoUnlocked = true;
  }
  return { autoUnlocked };
}
