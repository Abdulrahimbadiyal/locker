import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSchedule } from '../src/services/emi.js';

test('schedule covers financed amount exactly and dates step monthly', () => {
  const rows = buildSchedule({
    totalPrice: 1200000, downPayment: 200000,
    instalmentAmount: 333334, months: 3, startDate: '2026-01-15'
  });
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.map(r => r.dueDate), ['2026-02-15','2026-03-15','2026-04-15']);
  assert.equal(rows.reduce((s, r) => s + r.amount, 0), 1000000); // financed
  assert.equal(rows[0].amount, 333334);
  assert.equal(rows[2].amount, 1000000 - 333334 * 2); // last absorbs remainder
});

test('month overflow rolls year', () => {
  const rows = buildSchedule({
    totalPrice: 300000, downPayment: 0, instalmentAmount: 100000, months: 2, startDate: '2026-12-10'
  });
  assert.deepEqual(rows.map(r => r.dueDate), ['2027-01-10','2027-02-10']);
});
