// NotificationProvider interface: send(db, { deviceId, instalmentId, channel, stage, template, data }) -> notification row.
// The default StubNotificationProvider only records a row (no network, no credentials).
// A real SMS/push provider would be selected by env config and implement the same send().
import { logEvent } from './commands.js';

const rupees = (paise) => (Number(paise) / 100).toFixed(2);

const TEMPLATES = {
  reminder_upcoming: (d) => ({ title: 'EMI due soon', body: `Your EMI of Rs ${rupees(d.amount)} is due on ${d.dueDate}.` }),
  reminder_due: (d) => ({ title: 'EMI due today', body: `Your EMI of Rs ${rupees(d.amount)} is due today.` }),
  reminder_overdue: (d) => ({ title: 'EMI overdue', body: `Your EMI of Rs ${rupees(d.amount)} was due on ${d.dueDate}. Please pay to avoid a device lock.` }),
  manual_remind: (d) => ({ title: d.title || 'Payment reminder', body: d.body || 'Please pay your pending EMI.' }),
};

export function render(template, data = {}) {
  const fn = TEMPLATES[template];
  return fn ? fn(data) : { title: 'Notice', body: String(data.body || template) };
}

export class StubNotificationProvider {
  async send(db, { deviceId, instalmentId = null, channel = 'push', stage, template, data = {} }) {
    const now = new Date().toISOString();
    const info = await db.prepare(`INSERT IGNORE INTO notifications(device_id,instalment_id,channel,stage,template,data_json,created_at,status)
      VALUES(?,?,?,?,?,?,?,'pending')`)
      .run(deviceId, instalmentId, channel, stage, template, JSON.stringify(data), now);
    if (!info.changes) {
      // unique (instalment_id, stage) already satisfied: return the existing row, created: false
      return { ...(await db.prepare('SELECT * FROM notifications WHERE instalment_id=? AND stage=?').get(instalmentId, stage)), created: false };
    }
    // the stub has no transport, so an sms counts as sent at once; push waits for the device ack
    if (channel === 'sms') {
      await db.prepare("UPDATE notifications SET status='sent', sent_at=? WHERE id=?").run(now, info.lastInsertRowid);
    }
    await logEvent(db, { deviceId, kind: 'notification', detail: { channel, stage, template } });
    return { ...(await db.prepare('SELECT * FROM notifications WHERE id=?').get(info.lastInsertRowid)), created: true };
  }
}

let provider = new StubNotificationProvider();
export const setNotificationProvider = (p) => { provider = p; };
export const notify = (db, args) => provider.send(db, args);
