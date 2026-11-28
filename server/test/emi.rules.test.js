import test from 'node:test';
import assert from 'node:assert/strict';
import { isOverdue, anyOverdue, shouldAutoUnlock } from '../src/services/emi.js';

const now = new Date('2026-03-01T00:00:00Z');

test('overdue when past due and unpaid', () => {
  assert.equal(isOverdue({ due_date: '2026-02-15', paid_at: null }, now), true);
  assert.equal(isOverdue({ due_date: '2026-02-15', paid_at: '2026-02-16' }, now), false);
  assert.equal(isOverdue({ due_date: '2026-04-15', paid_at: null }, now), false);
});

test('auto-unlock only when locked and nothing overdue', () => {
  const paid = [{ due_date: '2026-02-15', paid_at: '2026-02-16' }];
  const overdue = [{ due_date: '2026-02-15', paid_at: null }];
  assert.equal(shouldAutoUnlock({ deviceStatus: 'locked', instalments: paid, now }), true);
  assert.equal(shouldAutoUnlock({ deviceStatus: 'locked', instalments: overdue, now }), false);
  assert.equal(shouldAutoUnlock({ deviceStatus: 'unlocked', instalments: paid, now }), false);
});
