// PaymentProvider interface: createPaymentLink(instalmentId) -> url, verifyWebhook(body) -> bool.
// The default StubPaymentProvider is local only; a real provider verifies its own signature.
import { shouldAutoUnlock } from './emi.js';
import { logEvent, enqueue } from './commands.js';

export class StubPaymentProvider {
  createPaymentLink(instalmentId) { return `/_stub/pay/${instalmentId}`; }
  verifyWebhook(body) { return !!body && body.signature === 'test-sig'; }
}

let provider = new StubPaymentProvider();
export const setPaymentProvider = (p) => { provider = p; };
export const createPaymentLink = (instalmentId) => provider.createPaymentLink(instalmentId);
export const verifyWebhook = (body) => provider.verifyWebhook(body);

// Shared by the admin pay route and the payment webhook: mark paid, then run the Phase 1 auto-unlock.
export function settleInstalment(db, inst, { actor }) {
  const plan = db.prepare('SELECT * FROM emi_plans WHERE id=?').get(inst.plan_id);
  const dev = db.prepare('SELECT * FROM devices WHERE id=?').get(plan.device_id);
  db.prepare("UPDATE instalments SET paid_at=?, status='paid' WHERE id=?").run(new Date().toISOString(), inst.id);
  logEvent(db, { deviceId: dev.id, actor, kind: 'instalment_paid', detail: { instalmentId: inst.id } });
  const all = db.prepare('SELECT * FROM instalments WHERE plan_id=?').all(plan.id);
  let autoUnlocked = false;
  if (shouldAutoUnlock({ deviceStatus: dev.status, instalments: all, now: new Date() })) {
    db.prepare("UPDATE devices SET status='unlocked' WHERE id=?").run(dev.id);
    enqueue(db, dev.id, 'UNLOCK', { reason: 'paid' });
    logEvent(db, { deviceId: dev.id, actor: 'system', kind: 'auto_unlocked' });
    autoUnlocked = true;
  }
  return { autoUnlocked };
}
