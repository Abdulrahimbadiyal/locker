export const LOCATION_HISTORY_CAP = 50;

// Store a fix, mirror it onto the device row, and keep only the newest N per device.
// MySQL forbids referencing the delete target directly in a subquery (error 1093), so the
// "keep newest N" subselect is wrapped one level deeper to materialise it first.
export async function storeLocation(db, deviceId, { lat, lng, accuracy = null }, now = new Date()) {
  const at = now.toISOString();
  await db.transaction(async (tx) => {
    await tx.prepare('INSERT INTO device_locations(device_id,lat,lng,accuracy,at) VALUES(?,?,?,?,?)')
      .run(deviceId, lat, lng, accuracy, at);
    await tx.prepare('UPDATE devices SET last_lat=?, last_lng=?, last_loc_at=?, online_last_seen=? WHERE id=?')
      .run(lat, lng, at, at, deviceId);
    await tx.prepare(`DELETE FROM device_locations WHERE device_id=? AND id NOT IN
      (SELECT id FROM (SELECT id FROM device_locations WHERE device_id=? ORDER BY id DESC LIMIT ?) keep)`)
      .run(deviceId, deviceId, LOCATION_HISTORY_CAP);
  });
  return at;
}
