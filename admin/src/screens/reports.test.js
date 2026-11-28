import { describe, it, expect } from 'vitest';
import { summaryTiles, eventRow } from './Reports.jsx';

describe('Reports field mapping (real server shapes)', () => {
  it('shows outstanding and collections in rupees, never NaN', () => {
    const tiles = Object.fromEntries(summaryTiles({
      total: 4, locked: 1, unlocked: 3, online: 2, overdue: 1,
      outstandingBalance: 250000, collections: 120000, range: { from: null, to: null }
    }));
    expect(tiles.Outstanding).toBe(2500);
    expect(tiles.Collections).toBe(1200);
    expect(tiles.Total).toBeUndefined();
    expect(tiles['Total devices']).toBe(4);
  });
  it('maps an event row from camelCase fields with stringified detail', () => {
    const row = eventRow({ id: 1, deviceId: 7, actor: 'admin:1', kind: 'locked', detail: { reason: 'overdue' }, createdAt: '2026-11-29T10:00:00Z' });
    expect(row).toEqual({ time: '2026-11-29T10:00:00Z', device: 7, actor: 'admin:1', kind: 'locked', detail: '{"reason":"overdue"}' });
  });
  it('handles missing device and detail', () => {
    const row = eventRow({ id: 2, deviceId: null, actor: 'system', kind: 'x', detail: null, createdAt: 't' });
    expect(row.device).toBe('-'); expect(row.detail).toBe('');
  });
});
