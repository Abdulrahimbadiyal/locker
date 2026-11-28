export function logEvent(db, { deviceId = null, actor = 'system', kind, detail = {} }) {
  db.prepare('INSERT INTO events(device_id,actor,kind,detail_json,created_at) VALUES(?,?,?,?,?)')
    .run(deviceId, actor, kind, JSON.stringify(detail), new Date().toISOString());
}

export function enqueue(db, deviceId, type, payload = {}) {
  const info = db.prepare(
    'INSERT INTO commands(device_id,type,payload_json,status,created_at) VALUES(?,?,?,?,?)'
  ).run(deviceId, type, JSON.stringify(payload), 'pending', new Date().toISOString());
  logEvent(db, { deviceId, kind: 'command_enqueued', detail: { type } });
  return info.lastInsertRowid;
}

export function takePending(db, deviceId) {
  const rows = db.prepare("SELECT id,type,payload_json FROM commands WHERE device_id=? AND status='pending' ORDER BY id").all(deviceId);
  const mark = db.prepare("UPDATE commands SET status='sent' WHERE id=?");
  const out = [];
  const tx = db.transaction(() => {
    for (const r of rows) { mark.run(r.id); out.push({ id: r.id, type: r.type, payload: JSON.parse(r.payload_json || '{}') }); }
  });
  tx();
  return out;
}

export function ack(db, commandId, deviceId, { ok, detail }) {
  const info = db.prepare("UPDATE commands SET status='acked', acked_at=?, result_json=? WHERE id=? AND device_id=?")
    .run(new Date().toISOString(), JSON.stringify({ ok, detail }), commandId, deviceId);
  return info.changes;
}
