import { describe, it, expect, vi } from 'vitest';
import { api, rupeesToPaise, paiseToRupees } from './api.js';

describe('money helpers', () => {
  it('converts rupees and paise', () => {
    expect(rupeesToPaise(1200)).toBe(120000);
    expect(paiseToRupees(120000)).toBe(1200);
  });
});

describe('api.login', () => {
  it('throws on non-2xx with server message', async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: false, json: async () => ({ error: 'invalid credentials' }) });
    await expect(api.login('a', 'b')).rejects.toThrow('invalid credentials');
  });
  it('returns json on success', async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ role: 'super' }) });
    expect(await api.login('a', 'b')).toEqual({ role: 'super' });
  });
});
