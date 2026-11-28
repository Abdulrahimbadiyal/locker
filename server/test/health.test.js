import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';

test('health returns ok', async () => {
  const srv = createApp(openDb(':memory:')).listen(0);
  const res = await fetch(`http://127.0.0.1:${srv.address().port}/api/health`);
  assert.deepEqual(await res.json(), { ok: true });
  srv.close();
});
