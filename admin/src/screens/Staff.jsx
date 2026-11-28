import React, { useEffect, useState } from 'react';
import { api } from '../api.js';

export default function Staff({ role, onLogout }) {
  const [rows, setRows] = useState([]);
  const [form, setForm] = useState({ email: '', password: '', role: 'staff', retailerId: '' });
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const isSuper = role === 'super';
  const fail = (e) => { if (e.status === 401) onLogout(); else setErr(e.message); };
  const load = async () => { try { setRows(await api.admins()); setErr(''); } catch (e) { fail(e); } };
  useEffect(() => { load(); }, []);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const create = async () => {
    setErr(''); setMsg('');
    const body = { email: form.email, password: form.password };
    if (isSuper) { body.role = form.role; body.retailerId = Number(form.retailerId); }
    try {
      await api.createAdmin(body);
      setMsg('Created ' + form.email);
      setForm({ ...form, email: '', password: '' });
      await load();
    } catch (e) { fail(e); }
  };
  return (
    <section>
      <h3>Staff</h3>
      {err && <div style={{ color: '#b00020', fontSize: 13, margin: '6px 0' }}>{err}</div>}
      {msg && <div style={{ fontSize: 13, margin: '6px 0' }}>{msg}</div>}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <input placeholder="email" value={form.email} onChange={set('email')} />
        <input placeholder="password (min 8)" type="password" value={form.password} onChange={set('password')} />
        {isSuper && (
          <>
            <select value={form.role} onChange={set('role')}>
              <option value="staff">staff</option>
              <option value="retailer">retailer</option>
            </select>
            <input placeholder="retailer id" type="number" min="1" value={form.retailerId} onChange={set('retailerId')} />
          </>
        )}
        <button onClick={create}>{isSuper ? 'Create admin' : 'Create staff'}</button>
      </div>
      <table border="1" cellPadding="6" style={{ width: '100%', marginTop: 12, borderCollapse: 'collapse' }}>
        <thead><tr><th>ID</th><th>Email</th><th>Role</th><th>Retailer</th><th>Created</th></tr></thead>
        <tbody>
          {rows.map(a => (
            <tr key={a.id}><td>{a.id}</td><td>{a.email}</td><td>{a.role}</td><td>{a.retailer_id ?? '-'}</td><td>{a.created_at}</td></tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
