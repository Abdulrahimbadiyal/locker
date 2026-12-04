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

test('/admin serves the Locker Control console; the old panel stays at /admin/index.html', async () => {
  const srv = createApp(openDb(':memory:')).listen(0);
  const base = `http://127.0.0.1:${srv.address().port}`;
  const bare = await fetch(base + '/admin', { redirect: 'manual' });
  assert.equal(bare.status, 302);
  assert.equal(bare.headers.get('location'), '/admin/');
  const page = await fetch(base + '/admin/', { redirect: 'manual' });
  assert.equal(page.status, 200);
  assert.match(await page.text(), /<title>Locker Control<\/title>/);
  assert.equal((await fetch(base + '/', { redirect: 'manual' })).headers.get('location'), '/admin/');
  assert.equal((await fetch(base + '/admin/index.html')).status, 200);
  srv.close();
});
