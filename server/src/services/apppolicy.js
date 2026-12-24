// Only the Locker app itself is protected from blocking — suspending our own control
// app would break enforcement and recovery. Everything else (calls, Settings, Google,
// other system apps) can be blocked, per the financier's choice for EMI phones.
export const DENYLIST = new Set([
  'com.locker.locker_app',
]);

export const isBlockable = (pkg) => !!pkg && !DENYLIST.has(pkg);

export async function reportApps(db, deviceId, apps) {
  const now = new Date().toISOString();
  const valid = (Array.isArray(apps) ? apps : [])
    .filter(a => a && typeof a.package === 'string' && a.package.trim() !== '')
    .map(a => ({
      package: a.package.trim(),
      label: a.label == null ? null : String(a.label),
      system: !!a.system,
      icon: typeof a.icon === 'string' && a.icon.length > 0 && a.icon.length < 200000 ? a.icon : null,
    }));
  if (valid.length === 0) return 0; // never wipe the picker list on an empty/bad report
  await db.transaction(async (tx) => {
    // Preserve any icon we already have if this report omits it (some reports are label-only).
    const prevIcon = new Map(
      (await tx.prepare('SELECT package, icon FROM device_apps WHERE device_id=?').all(deviceId)).map(r => [r.package, r.icon]));
    await tx.prepare('DELETE FROM device_apps WHERE device_id=?').run(deviceId);
    const ins = tx.prepare('REPLACE INTO device_apps(device_id,package,label,is_system,icon,reported_at) VALUES(?,?,?,?,?,?)');
    for (const a of valid) await ins.run(deviceId, a.package, a.label || null, a.system ? 1 : 0, a.icon || prevIcon.get(a.package) || null, now);
  });
  return new Set(valid.map(a => a.package)).size;
}

export async function setPolicy(db, deviceId, blockedPackages, cameraDisabled) {
  const unique = [...new Set(blockedPackages)];
  const now = new Date().toISOString();
  await db.transaction(async (tx) => {
    await tx.prepare('DELETE FROM blocked_apps WHERE device_id=?').run(deviceId);
    const ins = tx.prepare('REPLACE INTO blocked_apps(device_id,package,created_at) VALUES(?,?,?)');
    for (const p of unique) await ins.run(deviceId, p, now);
    await tx.prepare('UPDATE devices SET camera_disabled=? WHERE id=?').run(cameraDisabled ? 1 : 0, deviceId);
  });
  return unique;
}

export async function getPolicy(db, deviceId) {
  const blockedPackages = (await db.prepare('SELECT package FROM blocked_apps WHERE device_id=? ORDER BY package').all(deviceId)).map(r => r.package).filter(isBlockable);
  const dev = await db.prepare('SELECT camera_disabled FROM devices WHERE id=?').get(deviceId);
  return { blockedPackages, cameraDisabled: !!(dev && dev.camera_disabled) };
}

export async function getPickerList(db, deviceId) {
  const blocked = new Set((await db.prepare('SELECT package FROM blocked_apps WHERE device_id=?').all(deviceId)).map(r => r.package));
  return (await db.prepare('SELECT package,label,is_system,icon FROM device_apps WHERE device_id=? ORDER BY is_system, label').all(deviceId))
    .map(a => ({ package: a.package, label: a.label, system: !!a.is_system, icon: a.icon || null, blocked: blocked.has(a.package), blockable: isBlockable(a.package) }));
}
