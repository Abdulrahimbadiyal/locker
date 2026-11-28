import React, { useEffect, useState } from 'react';
import { api } from '../api.js';

export const RESTRICTION_LABELS = [
  ['wifiConfig', 'Block Wi-Fi config'],
  ['usbTransfer', 'Block USB file transfer'],
  ['appInstall', 'Block app install'],
  ['uninstall', 'Block uninstall'],
  ['factoryReset', 'Block factory reset'],
  ['safeBoot', 'Block safe mode'],
  ['devOptions', 'Block developer options']
];

export default function Restrictions({ deviceId, onBack, onLogout }) {
  const [map, setMap] = useState(null);
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);

  const fail = (e) => { if (e.status === 401) onLogout(); else setErr(e.message); };

  useEffect(() => {
    (async () => {
      try {
        const r = await api.deviceRestrictions(deviceId);
        const m = {};
        RESTRICTION_LABELS.forEach(([k]) => { m[k] = r[k] === true; });
        setMap(m);
        setErr('');
      } catch (e) { fail(e); }
    })();
  }, [deviceId]);

  const save = async () => {
    setSaving(true);
    setErr('');
    const body = {};
    RESTRICTION_LABELS.forEach(([k]) => { body[k] = map[k] === true; });
    try { await api.setRestrictions(deviceId, body); onBack(); }
    catch (e) { fail(e); setSaving(false); }
  };

  return (
    <section style={{ marginTop: 12 }}>
      <button onClick={onBack}>Back</button>
      <h3>Restrictions for device {deviceId}</h3>
      {err && <div style={{ color: '#b00020', fontSize: 13, margin: '6px 0' }}>{err}</div>}
      {map === null && !err && <p>Loading restrictions...</p>}
      {map !== null && (
        <>
          <ul style={{ listStyle: 'none', paddingLeft: 0 }}>
            {RESTRICTION_LABELS.map(([k, label]) => (
              <li key={k} style={{ margin: '4px 0' }}>
                <label><input type="checkbox" checked={map[k]} onChange={e => setMap({ ...map, [k]: e.target.checked })} /> {label}</label>
              </li>
            ))}
          </ul>
          <button onClick={save} disabled={saving}>Save</button>
        </>
      )}
    </section>
  );
}
