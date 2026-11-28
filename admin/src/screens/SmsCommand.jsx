import React, { useState } from 'react';
import { api } from '../api.js';

export default function SmsCommand({ deviceId, onLogout }) {
  const [cmd, setCmd] = useState('');
  const [text, setText] = useState('');
  const [err, setErr] = useState('');

  const sign = async (c) => {
    setErr(''); setText('');
    try { const r = await api.smsCommand(deviceId, c); setCmd(c); setText(r.text); }
    catch (e) { if (e.status === 401) onLogout(); else setErr(e.message); }
  };

  return (
    <div>
      <button onClick={() => sign('LOCK')}>Sign LOCK SMS</button>{' '}
      <button onClick={() => sign('UNLOCK')}>Sign UNLOCK SMS</button>
      {err && <div style={{ color: '#b00020', fontSize: 13, margin: '6px 0' }}>{err}</div>}
      {text && (
        <div style={{ marginTop: 6 }}>
          <input readOnly value={text} style={{ width: '100%' }} onFocus={e => e.target.select()} />
          <div style={{ fontSize: 12, color: '#555' }}>
            Send this SMS to the device to {cmd === 'UNLOCK' ? 'unlock' : 'lock'} it offline
          </div>
        </div>
      )}
    </div>
  );
}
