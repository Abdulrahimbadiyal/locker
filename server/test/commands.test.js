import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { enqueue, takePending, ack } from '../src/services/commands.js';

function seedDevice(db) {
  db.prepare("INSERT INTO retailers(id,name,created_at) VALUES(1,'R','t')").run();
  db.prepare("INSERT INTO devices(id,retailer_id,status) VALUES(1,1,'unlocked')").run();
}

test('enqueue then take marks sent and is not returned twice', () => {
  const db = openDb(':memory:'); seedDevice(db);
  const id = enqueue(db, 1, 'LOCK', { reason: 'overdue' });
  const first = takePending(db, 1);
  assert.equal(first.length, 1);
  assert.equal(first[0].type, 'LOCK');
  assert.deepEqual(first[0].payload, { reason: 'overdue' });
  assert.equal(takePending(db, 1).length, 0); // already sent
  ack(db, id, 1, { ok: true, detail: 'locked' });
  const row = db.prepare('SELECT status FROM commands WHERE id=?').get(id);
  assert.equal(row.status, 'acked');
});
