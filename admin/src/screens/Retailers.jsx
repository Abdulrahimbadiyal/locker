import React, { useEffect, useState } from 'react';
import { api } from '../api.js';

export default function Retailers() {
  const [retailers, setRetailers] = useState([]);
  const [keys, setKeys] = useState([]);
  const [name, setName] = useState(''); const [phone, setPhone] = useState('');
  const [sel, setSel] = useState(''); const [count, setCount] = useState(1);
  const [err, setErr] = useState('');
  const reload = async () => {
    try { setRetailers(await api.listRetailers()); setKeys(await api.listKeys()); setErr(''); }
    catch (e) { setErr(e.message); }
  };
  const run = (fn) => async () => { try { await fn(); } catch (e) { setErr(e.message); return; } reload(); };
  useEffect(() => { reload(); }, []);
  return (
    <section>
      <h3>Retailers</h3>
      {err && <div style={{ color: '#b00020', fontSize: 13, margin: '6px 0' }}>{err}</div>}
      <div style={{ display: 'flex', gap: 8 }}>
        <input placeholder="name" value={name} onChange={e => setName(e.target.value)} />
        <input placeholder="phone" value={phone} onChange={e => setPhone(e.target.value)} />
        <button onClick={run(async () => { await api.createRetailer(name, phone); setName(''); setPhone(''); })}>Add retailer</button>
      </div>
      <ul>{retailers.map(r => <li key={r.id}>#{r.id} {r.name} {r.phone}</li>)}</ul>
      <h3>License keys</h3>
      <div style={{ display: 'flex', gap: 8 }}>
        <select value={sel} onChange={e => setSel(e.target.value)}>
          <option value="">pick retailer</option>
          {retailers.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select>
        <input type="number" min="1" value={count} onChange={e => setCount(Number(e.target.value))} />
        <button disabled={!sel} onClick={run(() => api.createKeys(Number(sel), count))}>Generate keys</button>
      </div>
      <ul>{keys.map(k => <li key={k.key}><code>{k.key}</code> - {k.status} (retailer {k.retailer_id})</li>)}</ul>
    </section>
  );
}
