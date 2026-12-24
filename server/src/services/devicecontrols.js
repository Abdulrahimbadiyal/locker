// Per-device control set: which enforcement features the admin enables for a given
// phone, chosen when the device is added (and editable later). A null/absent column
// means every control is enabled (the historical default), so existing devices keep
// working unchanged. The device /state masks anything disabled here, so a turned-off
// control can never be enforced on the phone regardless of how a status got set.

export const DEVICE_CONTROLS = [
  { key: 'lock', label: 'Remote lock / unlock' },
  { key: 'apps', label: 'Block apps' },
  { key: 'camera', label: 'Disable camera' },
  { key: 'location', label: 'Location tracking' },
];

const KEYS = DEVICE_CONTROLS.map(c => c.key);

// The stored set merged over the all-enabled default.
export async function getControls(db, deviceId) {
  const row = await db.prepare('SELECT controls_json FROM devices WHERE id=?').get(deviceId);
  const out = {};
  for (const k of KEYS) out[k] = true;
  if (row && row.controls_json) {
    try {
      const saved = JSON.parse(row.controls_json);
      for (const k of KEYS) if (typeof saved[k] === 'boolean') out[k] = saved[k];
    } catch { /* corrupt: fall back to all-enabled */ }
  }
  return out;
}

// Merge a partial {key:bool} over the current set and persist it.
export async function setControls(db, deviceId, partial) {
  const cur = await getControls(db, deviceId);
  if (partial && typeof partial === 'object' && !Array.isArray(partial)) {
    for (const k of KEYS) if (typeof partial[k] === 'boolean') cur[k] = partial[k];
  }
  await db.prepare('UPDATE devices SET controls_json=? WHERE id=?').run(JSON.stringify(cur), deviceId);
  return cur;
}
