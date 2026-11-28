import React, { useEffect, useState } from 'react';
import { api } from '../api.js';

export default function AppPolicy({ deviceId, onBack, onLogout }) {
  const [apps, setApps] = useState(null);
  const [blocked, setBlocked] = useState(new Set());
  const [camera, setCamera] = useState(false);
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);

  const fail = (e) => { if (e.status === 401) onLogout(); else setErr(e.message); };

  useEffect(() => {
    (async () => {
      try {
        const [list, pol] = await Promise.all([api.deviceApps(deviceId), api.getAppPolicy(deviceId)]);
        setApps(list);
        setBlocked(new Set(pol.blockedPackages));
        setCamera(!!pol.cameraDisabled);
        setErr('');
      } catch (e) { fail(e); }
    })();
  }, [deviceId]);

  const toggle = (pkg) => setBlocked(prev => {
    const n = new Set(prev);
    if (n.has(pkg)) n.delete(pkg); else n.add(pkg);
    return n;
  });

  const save = async () => {
    setSaving(true);
    setErr('');
    try { await api.setAppPolicy(deviceId, [...blocked], camera); onBack(); }
    catch (e) { fail(e); setSaving(false); }
  };

  return (
    <section style={{ marginTop: 12 }}>
      <button onClick={onBack}>Back</button>
      <h3>App policy for device {deviceId}</h3>
      {err && <div style={{ color: '#b00020', fontSize: 13, margin: '6px 0' }}>{err}</div>}
      {apps === null && !err && <p>Loading apps...</p>}
      {apps !== null && (
        <>
          <label><input type="checkbox" checked={camera} onChange={e => setCamera(e.target.checked)} /> Disable camera</label>
          {apps.length === 0 && <p>No apps reported yet. The device reports its apps shortly after activation.</p>}
          <ul style={{ listStyle: 'none', paddingLeft: 0 }}>
            {apps.map(a => (
              <li key={a.package} style={{ margin: '4px 0' }}>
                <label>
                  <input type="checkbox" disabled={!a.blockable} checked={!!(a.blockable && blocked.has(a.package))} onChange={() => toggle(a.package)} />{' '}
                  {a.label || a.package} <small>{a.package}{a.blockable ? '' : ' (protected)'}</small>
                </label>
              </li>
            ))}
          </ul>
          <button onClick={save} disabled={saving}>Save</button>
        </>
      )}
    </section>
  );
}
