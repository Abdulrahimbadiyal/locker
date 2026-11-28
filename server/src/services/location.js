export const LOCATION_HISTORY_CAP = 50;

// Store a fix, mirror it onto the device row, and keep only the newest N per device.
export function storeLocation(db, deviceId, { lat, lng, accuracy = null }, now = new Date()) {
  const at = now.toISOString();
  db.transaction(() => {
    db.prepare('INSERT INTO device_locations(device_id,lat,lng,accuracy,at) VALUES(?,?,?,?,?)')
      .run(deviceId, lat, lng, accuracy, at);
    db.prepare('UPDATE devices SET last_lat=?, last_lng=?, last_loc_at=?, online_last_seen=? WHERE id=?')
      .run(lat, lng, at, at, deviceId);
    db.prepare(`DELETE FROM device_locations WHERE device_id=? AND id NOT IN
      (SELECT id FROM device_locations WHERE device_id=? ORDER BY id DESC LIMIT ?)`)
      .run(deviceId, deviceId, LOCATION_HISTORY_CAP);
  })();
  return at;
}
