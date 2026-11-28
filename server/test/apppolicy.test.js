import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';

test('schema has app policy tables and camera_disabled column', () => {
  const db = openDb(':memory:');
  const cols = db.prepare('PRAGMA table_info(devices)').all().map(c => c.name);
  assert.ok(cols.includes('camera_disabled'));
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(t => t.name);
  assert.ok(tables.includes('device_apps'));
  assert.ok(tables.includes('blocked_apps'));
});
