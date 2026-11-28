import React, { useEffect, useState } from 'react';
import { api } from '../api.js';

export default function Retailers() {
  const [retailers, setRetailers] = useState([]);
  const [keys, setKeys] = useState([]);
  const [name, setName] = useState(''); const [phone, setPhone] = useState('');
  const [sel, setSel] = useState(''); const [count, setCount] = useState(1);
  const reload = async () => { setRetailers(await api.listRetailers()); setKeys(await api.listKeys()); };
  useEffect(() => { reload(); }, []);
  return (
    <section>
      <h3>Retailers</h3>
      <div style={{ display: 'flex', gap: 8 }}>
        <input placeholder="name" value={name} onChange={e => setName(e.target.value)} />
        <input placeholder="phone" value={phone} onChange={e => setPhone(e.target.value)} />
        <button onClick={async () => { await api.createRetailer(name, phone); setName(''); setPhone(''); reload(); }}>Add retailer</button>
      </div>
      <ul>{retailers.map(r => <li key={r.id}>#{r.id} {r.name} {r.phone}</li>)}</ul>
      <h3>License keys</h3>
      <div style={{ display: 'flex', gap: 8 }}>
        <select value={sel} onChange={e => setSel(e.target.value)}>
          <option value="">pick retailer</option>
          {retailers.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select>
        <input type="number" min="1" value={count} onChange={e => setCount(Number(e.target.value))} />
        <button disabled={!sel} onClick={async () => { await api.createKeys(Number(sel), count); reload(); }}>Generate keys</button>
      </div>
      <ul>{keys.map(k => <li key={k.key}><code>{k.key}</code> - {k.status} (retailer {k.retailer_id})</li>)}</ul>
    </section>
  );
}
