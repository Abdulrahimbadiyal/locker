import React, { useEffect, useState } from 'react';
import { api } from '../api.js';

const mapUrl = (lat, lng) => `https://www.google.com/maps?q=${lat},${lng}`;
const fmt = (at) => (at ? new Date(at).toLocaleString() : '-');

export default function Location({ deviceId, onBack, onLogout }) {
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState('');

  useEffect(() => {
    (async () => {
      try { setRows(await api.deviceLocations(deviceId)); setErr(''); }
      catch (e) { if (e.status === 401) onLogout(); else setErr(e.message); }
    })();
  }, [deviceId]);

  const last = rows && rows.length ? rows[0] : null;

  return (
    <section style={{ marginTop: 12 }}>
      <button onClick={onBack}>Back</button>
      <h3>Location for device {deviceId}</h3>
      {err && <div style={{ color: '#b00020', fontSize: 13, margin: '6px 0' }}>{err}</div>}
      {rows === null && !err && <p>Loading location...</p>}
      {rows !== null && !last && <p>No location reported</p>}
      {last && (
        <>
          <p>
            Last location: {last.lat}, {last.lng} at {fmt(last.at)}{' '}
            <a href={mapUrl(last.lat, last.lng)} target="_blank" rel="noreferrer">Open in map</a>
          </p>
          <h4>Recent locations</h4>
          <table border="1" cellPadding="6" style={{ borderCollapse: 'collapse' }}>
            <thead><tr><th>Time</th><th>Lat</th><th>Lng</th><th>Accuracy (m)</th><th>Map</th></tr></thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i}>
                  <td>{fmt(r.at)}</td><td>{r.lat}</td><td>{r.lng}</td>
                  <td>{r.accuracy == null ? '-' : r.accuracy}</td>
                  <td><a href={mapUrl(r.lat, r.lng)} target="_blank" rel="noreferrer">Map</a></td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </section>
  );
}
