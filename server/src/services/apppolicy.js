// Packages that must never be suspended: calling, settings, launcher, and the locker app.
export const DENYLIST = new Set([
  'com.android.dialer', 'com.google.android.dialer', 'com.android.phone', 'com.android.server.telecom',
  'com.android.settings',
  'com.android.launcher', 'com.android.launcher3', 'com.google.android.apps.nexuslauncher',
  'com.locker.locker_app',
]);

export const isBlockable = (pkg) => !!pkg && !DENYLIST.has(pkg);

export function reportApps(db, deviceId, apps) {
  const now = new Date().toISOString();
  const valid = (Array.isArray(apps) ? apps : [])
    .filter(a => a && typeof a.package === 'string' && a.package.trim() !== '')
    .map(a => ({ package: a.package.trim(), label: a.label == null ? null : String(a.label), system: !!a.system }));
  if (valid.length === 0) return 0; // never wipe the picker list on an empty/bad report
  db.transaction(() => {
    db.prepare('DELETE FROM device_apps WHERE device_id=?').run(deviceId);
    const ins = db.prepare('INSERT OR REPLACE INTO device_apps(device_id,package,label,is_system,reported_at) VALUES(?,?,?,?,?)');
    for (const a of valid) ins.run(deviceId, a.package, a.label || null, a.system ? 1 : 0, now);
  })();
  return new Set(valid.map(a => a.package)).size;
}

export function setPolicy(db, deviceId, blockedPackages, cameraDisabled) {
  const unique = [...new Set(blockedPackages)];
  const now = new Date().toISOString();
  db.transaction(() => {
    db.prepare('DELETE FROM blocked_apps WHERE device_id=?').run(deviceId);
    const ins = db.prepare('INSERT OR REPLACE INTO blocked_apps(device_id,package,created_at) VALUES(?,?,?)');
    for (const p of unique) ins.run(deviceId, p, now);
    db.prepare('UPDATE devices SET camera_disabled=? WHERE id=?').run(cameraDisabled ? 1 : 0, deviceId);
  })();
  return unique;
}

export function getPolicy(db, deviceId) {
  const blockedPackages = db.prepare('SELECT package FROM blocked_apps WHERE device_id=? ORDER BY package').all(deviceId).map(r => r.package).filter(isBlockable);
  const dev = db.prepare('SELECT camera_disabled FROM devices WHERE id=?').get(deviceId);
  return { blockedPackages, cameraDisabled: !!(dev && dev.camera_disabled) };
}

export function getPickerList(db, deviceId) {
  const blocked = new Set(db.prepare('SELECT package FROM blocked_apps WHERE device_id=?').all(deviceId).map(r => r.package));
  return db.prepare('SELECT package,label,is_system FROM device_apps WHERE device_id=? ORDER BY is_system, label').all(deviceId)
    .map(a => ({ package: a.package, label: a.label, system: !!a.is_system, blocked: blocked.has(a.package), blockable: isBlockable(a.package) }));
}
