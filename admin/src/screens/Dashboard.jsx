import React, { useEffect, useState } from 'react';
import { api, paiseToRupees } from '../api.js';
import Retailers from './Retailers.jsx';
import EnrolDevice from './EnrolDevice.jsx';
import AppPolicy from './AppPolicy.jsx';
import Restrictions from './Restrictions.jsx';
import Location from './Location.jsx';
import SmsCommand from './SmsCommand.jsx';
import Automation from './Automation.jsx';
import Staff from './Staff.jsx';
import Reports from './Reports.jsx';
import { can } from '../capabilities.js';

const ErrLine = ({ err }) => (err ? <div style={{ color: '#b00020', fontSize: 13, margin: '6px 0' }}>{err}</div> : null);

function Instalments({ deviceId, onPaid }) {
  const [rows, setRows] = useState([]);
  const [err, setErr] = useState('');
  const [links, setLinks] = useState({});
  const load = async () => { try { setRows(await api.getInstalments(deviceId)); setErr(''); } catch (e) { setErr(e.message); } };
  const pay = async (id) => { try { await api.pay(id); await load(); onPaid(); } catch (e) { setErr(e.message); } };
  const link = async (id) => { try { const r = await api.paymentLink(id); setLinks(p => ({ ...p, [id]: r.url })); setErr(''); } catch (e) { setErr(e.message); } };
  useEffect(() => { load(); }, [deviceId]);
  if (!rows.length) return <><ErrLine err={err} /><em>No instalments</em></>;
  return (
    <>
    <ErrLine err={err} />
    <ul style={{ margin: 0, paddingLeft: 18 }}>
      {rows.map(i => (
        <li key={i.id}>
          #{i.seq} due {i.due_date}: {paiseToRupees(i.amount)} ({i.paid_at ? 'paid' : 'unpaid'}){' '}
          {!i.paid_at && <button onClick={() => pay(i.id)}>Mark paid</button>}{' '}
          {!i.paid_at && <button onClick={() => link(i.id)}>Payment link</button>}
          {links[i.id] && <> <code>{links[i.id]}</code></>}
        </li>
      ))}
    </ul>
    </>
  );
}

function Notifications({ deviceId, refreshKey }) {
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState('');
  useEffect(() => { api.deviceNotifications(deviceId).then(setRows).catch(e => setErr(e.message)); }, [deviceId, refreshKey]);
  if (err) return <ErrLine err={err} />;
  if (rows === null) return <em>Loading notifications...</em>;
  if (!rows.length) return <em>No notifications</em>;
  return (
    <ul style={{ margin: 0, paddingLeft: 18 }}>
      {rows.map(n => (
        <li key={n.id}>{n.created_at} {n.channel}/{n.stage || '-'} {n.template} ({n.status}{n.sent_at ? ', sent ' + n.sent_at : ''})</li>
      ))}
    </ul>
  );
}

export default function Dashboard({ admin, onLogout }) {
  const role = admin.role;
  const [tab, setTab] = useState('devices');
  const [devices, setDevices] = useState([]);
  const [open, setOpen] = useState(null);
  const [appsFor, setAppsFor] = useState(null);
  const [restrFor, setRestrFor] = useState(null);
  const [locFor, setLocFor] = useState(null);
  const [smsFor, setSmsFor] = useState(null);
  const [notesFor, setNotesFor] = useState(null);
  const [msgFor, setMsgFor] = useState(null);
  const [msgForm, setMsgForm] = useState({ lockMessage: '', contactNumber: '' });
  const [info, setInfo] = useState('');
  const [notesKey, setNotesKey] = useState(0);
  const [err, setErr] = useState('');
  const reload = async () => {
    try { setDevices(await api.listDevices()); setErr(''); }
    catch (e) { if (e.status === 401) onLogout(); else setErr(e.message); }
  };
  const act = (fn, id) => async () => {
    try { await fn(id); setErr(''); } catch (e) { setErr(e.message); }
    reload();
  };
  const cmd = (fn, id, label) => async () => {
    try { await fn(id); setErr(''); setInfo(label + ' sent to device ' + id); setNotesKey(k => k + 1); } catch (e) { setErr(e.message); setInfo(''); }
  };
  const openMsg = (d) => { setMsgFor(msgFor === d.id ? null : d.id); setMsgForm({ lockMessage: d.lock_message || '', contactNumber: d.contact_number || '' }); };
  const sendMsg = async (id) => {
    try { await api.setMessage(id, msgForm.lockMessage, msgForm.contactNumber); setErr(''); setInfo('Message updated for device ' + id); setMsgFor(null); }
    catch (e) { setErr(e.message); setInfo(''); }
  };
  useEffect(() => { reload(); const t = setInterval(reload, 10000); return () => clearInterval(t); }, []);
  return (
    <div style={{ fontFamily: 'system-ui', maxWidth: 900, margin: '20px auto', padding: 12 }}>
      <header style={{ display: 'flex', justifyContent: 'space-between' }}>
        <strong>Locker Admin ({admin.role})</strong>
        <nav style={{ display: 'flex', gap: 8 }}>
          <button onClick={() => setTab('devices')}>Devices</button>
          {role === 'super' && <button onClick={() => setTab('retailers')}>Retailers</button>}
          {can(role, 'create_device') && <button onClick={() => setTab('enrol')}>Enrol</button>}
          {can(role, 'set_automation') && <button onClick={() => setTab('automation')}>Automation</button>}
          {can(role, 'manage_admins') && <button onClick={() => setTab('staff')}>Staff</button>}
          {can(role, 'view_reports') && <button onClick={() => setTab('reports')}>Reports</button>}
          <a href="/admin/control.html"><button type="button">Live control</button></a>
          <button onClick={onLogout}>Logout</button>
        </nav>
      </header>
      <ErrLine err={err} />
      {info && <div style={{ fontSize: 13, margin: '6px 0' }}>{info}</div>}
      {tab === 'retailers' && role === 'super' && <Retailers />}
      {tab === 'staff' && can(role, 'manage_admins') && <Staff role={role} onLogout={onLogout} />}
      {tab === 'reports' && <Reports onLogout={onLogout} />}
      {tab === 'automation' && can(role, 'set_automation') && <Automation onLogout={onLogout} />}
      {tab === 'enrol' && can(role, 'create_device') && <EnrolDevice onDone={() => { setTab('devices'); reload(); }} />}
      {tab === 'devices' && appsFor !== null && (
        <AppPolicy deviceId={appsFor} onBack={() => { setAppsFor(null); reload(); }} onLogout={onLogout} />
      )}
      {tab === 'devices' && restrFor !== null && (
        <Restrictions deviceId={restrFor} onBack={() => { setRestrFor(null); reload(); }} onLogout={onLogout} />
      )}
      {tab === 'devices' && locFor !== null && (
        <Location deviceId={locFor} onBack={() => { setLocFor(null); reload(); }} onLogout={onLogout} />
      )}
      {tab === 'devices' && appsFor === null && restrFor === null && locFor === null && (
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
                    {d.lastLocation && (
                      <div style={{ fontSize: 12, color: '#555' }}>
                        <a href={`https://www.google.com/maps?q=${d.lastLocation.lat},${d.lastLocation.lng}`} target="_blank" rel="noreferrer">Last location</a>
                      </div>
                    )}
                    {d.restrictionCount > 0 && (
                      <div style={{ fontSize: 12, color: '#555' }}>{d.restrictionCount} restricted</div>
                    )}
                    {d.simChanged && (
                      <div style={{ fontSize: 12, color: '#b00020', fontWeight: 600 }}>
                        SIM changed <button onClick={act(api.simAck, d.id)}>Acknowledge</button>
                      </div>
                    )}
                  </td>
                  <td>{d.nextDue || '-'}</td>
                  <td>{d.balance ? paiseToRupees(d.balance) : 0}</td>
                  <td>
                    <button onClick={act(api.lock, d.id)}>Lock</button>
                    <button onClick={act(api.unlock, d.id)}>Unlock</button>
                    <button onClick={() => setOpen(open === d.id ? null : d.id)}>Instalments</button>
                    {can(role, 'set_app_policy') && <button onClick={() => setAppsFor(d.id)}>Apps</button>}
                    {can(role, 'set_restrictions') && <button onClick={() => setRestrFor(d.id)}>Restrictions</button>}
                    <button onClick={() => setLocFor(d.id)}>Location</button>
                    {can(role, 'sms_command') && <button onClick={() => setSmsFor(smsFor === d.id ? null : d.id)}>SMS command</button>}
                    <button onClick={cmd(api.remind, d.id, 'Reminder')}>Remind</button>
                    <button onClick={cmd(api.alarm, d.id, 'Alarm')}>Alarm</button>
                    <button onClick={() => openMsg(d)}>Message</button>
                    <button onClick={() => setNotesFor(notesFor === d.id ? null : d.id)}>Notifications</button>
                  </td>
                </tr>
                {msgFor === d.id && (
                  <tr><td colSpan="8">
                    <input placeholder="Lock message" value={msgForm.lockMessage} onChange={e => setMsgForm({ ...msgForm, lockMessage: e.target.value })} />{' '}
                    <input placeholder="Contact number" value={msgForm.contactNumber} onChange={e => setMsgForm({ ...msgForm, contactNumber: e.target.value })} />{' '}
                    <button onClick={() => sendMsg(d.id)}>Save message</button>
                  </td></tr>
                )}
                {smsFor === d.id && (
                  <tr><td colSpan="8"><SmsCommand deviceId={d.id} onLogout={onLogout} /></td></tr>
                )}
                {notesFor === d.id && (
                  <tr><td colSpan="8"><Notifications deviceId={d.id} refreshKey={notesKey} /></td></tr>
                )}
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
