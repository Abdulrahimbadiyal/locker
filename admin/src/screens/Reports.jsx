import React, { useEffect, useState } from 'react';
import { api, paiseToRupees } from '../api.js';

const Tile = ({ label, value }) => (
  <div style={{ border: '1px solid #ccc', padding: '8px 14px', minWidth: 110 }}>
    <div style={{ fontSize: 12, color: '#555' }}>{label}</div>
    <div style={{ fontSize: 20, fontWeight: 600 }}>{value}</div>
  </div>
);

export default function Reports({ onLogout }) {
  const [range, setRange] = useState({ from: '', to: '' });
  const [summary, setSummary] = useState(null);
  const [filter, setFilter] = useState({ deviceId: '', kind: '', from: '', to: '' });
  const [events, setEvents] = useState([]);
  const [err, setErr] = useState('');
  const fail = (e) => { if (e.status === 401) onLogout(); else setErr(e.message); };
  const loadSummary = async () => { try { setSummary(await api.reportsSummary(range)); setErr(''); } catch (e) { fail(e); } };
  const loadEvents = async () => { try { setEvents(await api.reportsEvents(filter)); setErr(''); } catch (e) { fail(e); } };
  useEffect(() => { loadSummary(); loadEvents(); }, []);
  const setR = (k) => (e) => setRange({ ...range, [k]: e.target.value });
  const setF = (k) => (e) => setFilter({ ...filter, [k]: e.target.value });
  return (
    <section>
      <h3>Reports</h3>
      {err && <div style={{ color: '#b00020', fontSize: 13, margin: '6px 0' }}>{err}</div>}
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <label>From <input type="date" value={range.from} onChange={setR('from')} /></label>
        <label>To <input type="date" value={range.to} onChange={setR('to')} /></label>
        <button onClick={loadSummary}>Apply</button>
      </div>
      {summary && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 12 }}>
          <Tile label="Total devices" value={summary.total} />
          <Tile label="Locked" value={summary.locked} />
          <Tile label="Unlocked" value={summary.unlocked} />
          <Tile label="Online" value={summary.online} />
          <Tile label="Overdue" value={summary.overdue} />
          <Tile label="Outstanding" value={paiseToRupees(summary.outstanding)} />
          <Tile label="Collections" value={paiseToRupees(summary.collections)} />
        </div>
      )}
      <h3>Events</h3>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <input placeholder="device id" value={filter.deviceId} onChange={setF('deviceId')} style={{ width: 90 }} />
        <input placeholder="kind" value={filter.kind} onChange={setF('kind')} />
        <label>From <input type="date" value={filter.from} onChange={setF('from')} /></label>
        <label>To <input type="date" value={filter.to} onChange={setF('to')} /></label>
        <button onClick={loadEvents}>Filter</button>
      </div>
      <table border="1" cellPadding="6" style={{ width: '100%', marginTop: 12, borderCollapse: 'collapse' }}>
        <thead><tr><th>Time</th><th>Kind</th><th>Device</th><th>Actor</th><th>Detail</th></tr></thead>
        <tbody>
          {events.map(ev => (
            <tr key={ev.id}>
              <td>{ev.created_at}</td><td>{ev.kind}</td><td>{ev.device_id ?? '-'}</td><td>{ev.actor}</td>
              <td style={{ fontSize: 12 }}><code>{ev.detail_json || ''}</code></td>
            </tr>
          ))}
          {!events.length && <tr><td colSpan="5"><em>No events</em></td></tr>}
        </tbody>
      </table>
    </section>
  );
}
