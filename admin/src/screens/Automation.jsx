import React, { useEffect, useState } from 'react';
import { api } from '../api.js';

export default function Automation({ onLogout }) {
  const [enabled, setEnabled] = useState(false);
  const [grace, setGrace] = useState(0);
  const [scope, setScope] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [runMsg, setRunMsg] = useState('');

  const fail = (e) => { if (e.status === 401) onLogout(); else setErr(e.message); };

  useEffect(() => {
    (async () => {
      try {
        const s = await api.automationSettings();
        setEnabled(!!s.autoLockEnabled);
        setGrace(Number(s.graceDays) || 0);
        setScope(s.scope === 'global' ? 'Global default (applies to all retailers)' : 'Settings for your retailer');
        setLoaded(true);
        setErr('');
      } catch (e) { fail(e); }
    })();
  }, []);

  const save = async () => {
    setErr(''); setMsg('');
    try {
      await api.setAutomationSettings({ autoLockEnabled: enabled, graceDays: Number(grace) });
      setMsg('Saved');
    } catch (e) { fail(e); }
  };

  const run = async () => {
    setErr(''); setRunMsg('Running...');
    try { setRunMsg('Done: ' + JSON.stringify(await api.runAutomation())); }
    catch (e) { setRunMsg(''); fail(e); }
  };

  return (
    <section style={{ marginTop: 12 }}>
      <h3>Automation</h3>
      {err && <div style={{ color: '#b00020', fontSize: 13, margin: '6px 0' }}>{err}</div>}
      {scope && <p><strong>{scope}</strong></p>}
      {!loaded && !err && <p>Loading...</p>}
      {loaded && (
        <>
          <div><label><input type="checkbox" checked={enabled} onChange={e => setEnabled(e.target.checked)} /> Auto-lock overdue devices</label></div>
          <div style={{ margin: '8px 0' }}>
            <label>Grace days after due date{' '}
              <input type="number" min="0" value={grace} onChange={e => setGrace(e.target.value)} style={{ width: 70 }} />
            </label>
          </div>
          <button onClick={save}>Save</button> {msg && <span>{msg}</span>}
        </>
      )}
      <hr />
      <button onClick={run}>Run automation now</button>
      {runMsg && <div style={{ fontSize: 13, margin: '6px 0' }}>{runMsg}</div>}
    </section>
  );
}
