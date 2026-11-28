import React, { useState } from 'react';
import { api, rupeesToPaise, isValidAmount } from '../api.js';

export function planPayload(f) {
  return {
    totalPrice: rupeesToPaise(f.totalPrice), downPayment: rupeesToPaise(f.downPayment),
    instalmentAmount: rupeesToPaise(f.instalmentAmount), months: Number(f.months), startDate: f.startDate
  };
}

export function planError(f) {
  for (const k of ['totalPrice', 'downPayment', 'instalmentAmount']) {
    if (!isValidAmount(f[k])) return `Enter a valid number for ${k}`;
  }
  if (!(Number(f.totalPrice) > 0)) return 'Total price must be positive';
  if (Number(f.downPayment) < 0) return 'Down payment cannot be negative';
  if (!(Number(f.instalmentAmount) > 0)) return 'Instalment amount must be positive';
  if (!Number.isInteger(Number(f.months)) || Number(f.months) < 1) return 'Months must be at least 1';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.startDate || '')) return 'Start date must be YYYY-MM-DD';
  return '';
}

export default function EnrolDevice({ onDone }) {
  const [form, setForm] = useState({ licenseKey: '', imei: '', model: '', phoneNumber: '', lockMessage: 'EMI overdue', contactNumber: '' });
  const [device, setDevice] = useState(null);
  const [plan, setPlan] = useState({ totalPrice: '', downPayment: '', instalmentAmount: '', months: 3, startDate: '' });
  const [err, setErr] = useState('');
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const setP = (k) => (e) => setPlan({ ...plan, [k]: e.target.value });
  return (
    <section>
      <h3>Enrol device</h3>
      {err && <div style={{ color: '#b00020', fontSize: 13, margin: '6px 0' }}>{err}</div>}
      {!device && <div style={{ display: 'grid', gap: 6, maxWidth: 360 }}>
        {['licenseKey','imei','model','phoneNumber','lockMessage','contactNumber'].map(k =>
          <input key={k} placeholder={k} value={form[k]} onChange={set(k)} />)}
        <button onClick={async () => { try { setDevice(await api.enrolDevice(form)); setErr(''); } catch (e) { setErr(e.message); } }}>Create device</button>
      </div>}
      {device && <div>
        <p>Device #{device.id} created. Enrol code: <code>{device.enrolCode}</code></p>
        <h4>EMI plan (rupees)</h4>
        <div style={{ display: 'grid', gap: 6, maxWidth: 360 }}>
          <input placeholder="total price" value={plan.totalPrice} onChange={setP('totalPrice')} />
          <input placeholder="down payment" value={plan.downPayment} onChange={setP('downPayment')} />
          <input placeholder="instalment amount" value={plan.instalmentAmount} onChange={setP('instalmentAmount')} />
          <input placeholder="months" type="number" value={plan.months} onChange={setP('months')} />
          <input placeholder="start date YYYY-MM-DD" value={plan.startDate} onChange={setP('startDate')} />
          <button onClick={async () => {
            const pe = planError(plan);
            if (pe) { setErr(pe); return; }
            try { await api.createPlan(device.id, planPayload(plan)); setErr(''); onDone?.(); } catch (e) { setErr(e.message); }
          }}>Save plan</button>
        </div>
      </div>}
    </section>
  );
}
