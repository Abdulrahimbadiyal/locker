import { isOverdue } from './emi.js';
import { enqueue, logEvent } from './commands.js';
import { notify } from './notifications.js';

const DAY = 86400000;
const UPCOMING_DAYS = 3;

// Effective settings: a retailer value overrides the global settings row when not NULL.
export function getSettings(db, retailerId = null) {
  const g = Object.fromEntries(db.prepare('SELECT key,value FROM settings').all().map(r => [r.key, r.value]));
  const global = { autoLockEnabled: g.auto_lock_enabled === '1', graceDays: Number(g.auto_lock_grace_days) };
  const r = retailerId == null ? null : db.prepare('SELECT auto_lock_enabled, auto_lock_grace_days FROM retailers WHERE id=?').get(retailerId);
  return {
    autoLockEnabled: r && r.auto_lock_enabled != null ? !!r.auto_lock_enabled : global.autoLockEnabled,
    graceDays: r && r.auto_lock_grace_days != null ? r.auto_lock_grace_days : global.graceDays,
    inherited: { autoLockEnabled: !(r && r.auto_lock_enabled != null), graceDays: !(r && r.auto_lock_grace_days != null) },
    global,
  };
}

const dueMs = (inst) => new Date(inst.due_date + 'T00:00:00Z').getTime();

export function evaluateDevice(db, deviceId, now = new Date()) {
  const dev = db.prepare('SELECT * FROM devices WHERE id=?').get(deviceId);
  const result = { autoLocked: false, reminders: 0 };
  if (!dev || !dev.device_token_hash || !dev.enrolled_at) return result; // only enrolled devices
  const plan = db.prepare('SELECT id FROM emi_plans WHERE device_id=?').get(deviceId);
  if (!plan) return result;
  const insts = db.prepare('SELECT * FROM instalments WHERE plan_id=? ORDER BY seq').all(plan.id);
  const t = now.getTime();

  // (a) auto-lock. Only instalments that crossed the lock threshold after the last manual unlock count,
  // so an admin unlock is not undone on the very next poll.
  const s = getSettings(db, dev.retailer_id);
  if (s.autoLockEnabled && dev.status !== 'locked') {
    const since = dev.manual_unlock_at ? new Date(dev.manual_unlock_at).getTime() : -Infinity;
    const trigger = insts.some(i => isOverdue(i, now) && dueMs(i) + s.graceDays * DAY <= t && dueMs(i) + s.graceDays * DAY > since);
    if (trigger) {
      db.transaction(() => {
        db.prepare("UPDATE devices SET status='locked' WHERE id=?").run(deviceId);
        enqueue(db, deviceId, 'LOCK', { message: dev.lock_message, reason: 'overdue' });
        logEvent(db, { deviceId, actor: 'system', kind: 'auto_locked', detail: { graceDays: s.graceDays } });
      })();
      result.autoLocked = true;
    }
  }

  // (b) reminders: one per instalment per stage (unique index), only the stage that applies right now
  const todayMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  for (const inst of insts) {
    if (inst.paid_at) continue;
    const d = dueMs(inst);
    const stage = todayMs > d ? 'overdue' : todayMs === d ? 'due' : (d - todayMs <= UPCOMING_DAYS * DAY ? 'upcoming' : null);
    if (!stage) continue;
    const n = notify(db, { deviceId, instalmentId: inst.id, channel: 'push', stage, template: `reminder_${stage}`,
      data: { amount: inst.amount, dueDate: inst.due_date, seq: inst.seq } });
    if (n.created) result.reminders++;
  }
  return result;
}

export function runAll(db, now = new Date(), retailerId = null) {
  const devs = retailerId == null
    ? db.prepare('SELECT id FROM devices ORDER BY id').all()
    : db.prepare('SELECT id FROM devices WHERE retailer_id=? ORDER BY id').all(retailerId);
  const out = { devices: devs.length, autoLocked: 0, reminders: 0 };
  for (const { id } of devs) {
    const r = evaluateDevice(db, id, now);
    if (r.autoLocked) out.autoLocked++;
    out.reminders += r.reminders;
  }
  return out;
}

// When an offline device should lock itself: the earliest unpaid instalment's due date plus grace.
// Null when auto-lock is off, there is no plan or nothing unpaid. Pure read; changes no state.
export function offlineLockAfter(db, deviceId) {
  const dev = db.prepare('SELECT * FROM devices WHERE id=?').get(deviceId);
  if (!dev) return null;
  const plan = db.prepare('SELECT id FROM emi_plans WHERE device_id=?').get(deviceId);
  if (!plan) return null;
  const s = getSettings(db, dev.retailer_id);
  if (!s.autoLockEnabled) return null;
  const since = dev.manual_unlock_at ? new Date(dev.manual_unlock_at).getTime() : -Infinity;
  const times = db.prepare('SELECT * FROM instalments WHERE plan_id=? AND paid_at IS NULL').all(plan.id)
    .map(i => dueMs(i) + s.graceDays * DAY).filter(t => t > since);
  return times.length ? new Date(Math.min(...times)).toISOString() : null;
}
