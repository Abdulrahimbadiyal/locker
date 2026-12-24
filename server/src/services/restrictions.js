// Fixed set of admin-toggleable device restrictions (each maps to a DevicePolicyManager user restriction on the device).
export const KEYS = ['wifiConfig', 'usbTransfer', 'appInstall', 'uninstall', 'factoryReset', 'safeBoot', 'devOptions'];

const blank = () => Object.fromEntries(KEYS.map(k => [k, false]));

export async function getRestrictions(db, deviceId) {
  const out = blank();
  const row = await db.prepare('SELECT restrictions_json FROM devices WHERE id=?').get(deviceId);
  let stored = {};
  try { stored = JSON.parse(row?.restrictions_json || '{}') || {}; } catch (e) { stored = {}; }
  for (const k of KEYS) out[k] = stored[k] === true;
  return out;
}

// Replace semantics (the admin panel sends all 7 keys). Replaces the whole map; keys not supplied become false. Throws on an unknown key.
export async function setRestrictions(db, deviceId, map) {
  if (!map || typeof map !== 'object' || Array.isArray(map)) throw new Error('restrictions must be an object');
  const unknown = Object.keys(map).filter(k => !KEYS.includes(k));
  if (unknown.length) throw new Error(`unknown restriction: ${unknown.join(', ')}`);
  const nonBool = Object.keys(map).filter(k => typeof map[k] !== 'boolean');
  if (nonBool.length) throw new Error(`restriction values must be boolean: ${nonBool.join(', ')}`);
  const out = blank();
  for (const k of KEYS) out[k] = map[k] === true;
  await db.prepare('UPDATE devices SET restrictions_json=? WHERE id=?').run(JSON.stringify(out), deviceId);
  return out;
}
