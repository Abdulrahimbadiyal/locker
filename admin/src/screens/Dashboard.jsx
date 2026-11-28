import React, { useEffect, useState } from 'react';
import { api, paiseToRupees } from '../api.js';
import Retailers from './Retailers.jsx';
import EnrolDevice from './EnrolDevice.jsx';
import AppPolicy from './AppPolicy.jsx';

const ErrLine = ({ err }) => (err ? <div style={{ color: '#b00020', fontSize: 13, margin: '6px 0' }}>{err}</div> : null);

function Instalments({ deviceId, onPaid }) {
  const [rows, setRows] = useState([]);
  const [err, setErr] = useState('');
  const load = async () => { try { setRows(await api.getInstalments(deviceId)); setErr(''); } catch (e) { setErr(e.message); } };
  const pay = async (id) => { try { await api.pay(id); await load(); onPaid(); } catch (e) { setErr(e.message); } };
  useEffect(() => { load(); }, [deviceId]);
  if (!rows.length) return <><ErrLine err={err} /><em>No instalments</em></>;
  return (
    <>
    <ErrLine err={err} />
    <ul style={{ margin: 0, paddingLeft: 18 }}>
      {rows.map(i => (
        <li key={i.id}>
          #{i.seq} due {i.due_date}: {paiseToRupees(i.amount)} ({i.paid_at ? 'paid' : 'unpaid'}){' '}
          {!i.paid_at && <button onClick={() => pay(i.id)}>Mark paid</button>}
        </li>
      ))}
    </ul>
    </>
  );
}

export default function Dashboard({ admin, onLogout }) {
  const [tab, setTab] = useState('devices');
  const [devices, setDevices] = useState([]);
  const [open, setOpen] = useState(null);
  const [appsFor, setAppsFor] = useState(null);
  const [err, setErr] = useState('');
  const reload = async () => {
    try { setDevices(await api.listDevices()); setErr(''); }
    catch (e) { if (e.status === 401) onLogout(); else setErr(e.message); }
  };
  const act = (fn, id) => async () => {
    try { await fn(id); setErr(''); } catch (e) { setErr(e.message); }
    reload();
  };
  useEffect(() => { reload(); const t = setInterval(reload, 10000); return () => clearInterval(t); }, []);
  return (
    <div style={{ fontFamily: 'system-ui', maxWidth: 900, margin: '20px auto', padding: 12 }}>
      <header style={{ display: 'flex', justifyContent: 'space-between' }}>
        <strong>Locker Admin ({admin.role})</strong>
        <nav style={{ display: 'flex', gap: 8 }}>
          <button onClick={() => setTab('devices')}>Devices</button>
          {admin.role === 'super' && <button onClick={() => setTab('retailers')}>Retailers</button>}
          <button onClick={() => setTab('enrol')}>Enrol</button>
          <button onClick={onLogout}>Logout</button>
        </nav>
      </header>
      <ErrLine err={err} />
      {tab === 'retailers' && <Retailers />}
      {tab === 'enrol' && <EnrolDevice onDone={() => { setTab('devices'); reload(); }} />}
      {tab === 'devices' && appsFor !== null && (
        <AppPolicy deviceId={appsFor} onBack={() => { setAppsFor(null); reload(); }} onLogout={onLogout} />
      )}
      {tab === 'devices' && appsFor === null && (
        <table border="1" cellPadding="6" style={{ width: '100%', marginTop: 12, borderCollapse: 'collapse' }}>
          <thead><tr><th>ID</th><th>Model</th><th>Phone</th><th>Online</th><th>Locked</th><th>Next due</th><th>Balance</th><th>Actions</th></tr></thead>
          <tbody>
            {devices.map(d => (
              <React.Fragment key={d.id}>
                <tr>
                  <td>{d.id}</td><td>{d.model}</td><td>{d.phone_number}</td>
                  <td>{d.online ? 'online' : 'offline'}</td>
                  <td>
                    {d.locked ? 'LOCKED' : 'unlocked'}
                    {(d.blockedCount > 0 || d.cameraDisabled) && (
                      <div style={{ fontSize: 12, color: '#555' }}>
                        {[d.blockedCount > 0 ? `${d.blockedCount} blocked` : '', d.cameraDisabled ? 'Cam off' : ''].filter(Boolean).join(', ')}
                      </div>
                    )}
                  </td>
                  <td>{d.nextDue || '-'}</td>
                  <td>{d.balance ? paiseToRupees(d.balance) : 0}</td>
                  <td>
                    <button onClick={act(api.lock, d.id)}>Lock</button>
                    <button onClick={act(api.unlock, d.id)}>Unlock</button>
                    <button onClick={() => setOpen(open === d.id ? null : d.id)}>Instalments</button>
                    <button onClick={() => setAppsFor(d.id)}>Apps</button>
                  </td>
                </tr>
                {open === d.id && (
                  <tr><td colSpan="8"><Instalments deviceId={d.id} onPaid={reload} /></td></tr>
                )}
              </React.Fragment>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
