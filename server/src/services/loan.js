import { isOverdue } from './emi.js';

// What the customer acknowledges at activation: every control the financier gets over the device.
export const CONTROLS = [
  { key: 'lock', label: 'Lock the device when instalments are overdue (emergency calls always work)' },
  { key: 'appBlock', label: 'Suspend selected apps and disable the camera' },
  { key: 'restrictions', label: 'Restrict factory reset, safe boot, USB, Wi-Fi setup, app install and uninstall' },
  { key: 'reminders', label: 'Send payment reminders, show a lock-screen message and sound an alarm' },
  { key: 'location', label: 'Read the device location and detect a SIM change' },
  { key: 'offline', label: 'Lock by signed SMS, or automatically when the device stays offline past a due date' },
];

export const termsVersion = () => process.env.TERMS_VERSION || '2026-11-28';

// Plan + balance figures (all amounts in paise). Null when the device has no EMI plan.
export async function loanSummary(db, deviceId, now = new Date()) {
  const plan = await db.prepare('SELECT * FROM emi_plans WHERE device_id=?').get(deviceId);
  if (!plan) return null;
  const insts = await db.prepare('SELECT * FROM instalments WHERE plan_id=? ORDER BY seq').all(plan.id);
  const unpaid = insts.filter(i => !i.paid_at);
  const overdue = unpaid.filter(i => isOverdue(i, now));
  const sum = (rows) => rows.reduce((s, i) => s + i.amount, 0);
  return {
    totalPrice: plan.total_price, downPayment: plan.down_payment,
    instalmentAmount: plan.instalment_amount, months: plan.months, startDate: plan.start_date,
    principal: plan.principal ?? (plan.total_price - plan.down_payment),
    annualRatePct: plan.annual_rate_pct || 0, interestType: plan.interest_type || 'none',
    processingFee: plan.processing_fee || 0, feeFinanced: !!plan.fee_financed,
    interestTotal: sum(insts.filter(i => i.interest != null).map(i => ({ amount: i.interest }))),
    totalRepayable: sum(insts), paidAmount: sum(insts.filter(i => i.paid_at)),
    paidCount: insts.length - unpaid.length, balanceCount: unpaid.length,
    outstanding: sum(unpaid), overdueAmount: sum(overdue), overdueCount: overdue.length,
    nextDue: unpaid[0]?.due_date || null, nextAmount: unpaid[0]?.amount ?? null,
  };
}

// Latest acknowledgement the customer gave for this device, or null.
export async function getAcknowledgement(db, deviceId) {
  const c = await db.prepare('SELECT * FROM consents WHERE device_id=? AND agreed=1 ORDER BY id DESC').get(deviceId);
  if (!c) return null;
  let detail = {};
  try { detail = JSON.parse(c.ack_json || '{}') || {}; } catch { detail = {}; }
  return { customerName: c.customer_name, signatureText: c.signature_text, agreedAt: c.agreed_at,
    termsVersion: c.terms_version, controls: Array.isArray(detail.controls) ? detail.controls : [],
    loan: detail.loan || null };
}
