export async function logEvent(db, { deviceId = null, actor = 'system', kind, detail = {} }) {
  await db.prepare('INSERT INTO events(device_id,actor,kind,detail_json,created_at) VALUES(?,?,?,?,?)')
    .run(deviceId, actor, kind, JSON.stringify(detail), new Date().toISOString());
}

export async function enqueue(db, deviceId, type, payload = {}) {
  const info = await db.prepare(
    'INSERT INTO commands(device_id,type,payload_json,status,created_at) VALUES(?,?,?,?,?)'
  ).run(deviceId, type, JSON.stringify(payload), 'pending', new Date().toISOString());
  await logEvent(db, { deviceId, kind: 'command_enqueued', detail: { type } });
  return info.lastInsertRowid;
}

export async function takePending(db, deviceId) {
  const rows = await db.prepare("SELECT id,type,payload_json FROM commands WHERE device_id=? AND status='pending' ORDER BY id").all(deviceId);
  const out = [];
  await db.transaction(async (tx) => {
    const mark = tx.prepare("UPDATE commands SET status='sent' WHERE id=?");
    for (const r of rows) { await mark.run(r.id); out.push({ id: r.id, type: r.type, payload: JSON.parse(r.payload_json || '{}') }); }
  });
  return out;
}

export async function ack(db, commandId, deviceId, { ok, detail }) {
  const info = await db.prepare("UPDATE commands SET status='acked', acked_at=?, result_json=? WHERE id=? AND device_id=?")
    .run(new Date().toISOString(), JSON.stringify({ ok, detail }), commandId, deviceId);
  return info.changes;
}
