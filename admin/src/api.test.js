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

describe('app policy api', () => {
  it('setAppPolicy posts to the app-policy endpoint', async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
    await api.setAppPolicy(7, ['com.instagram.android'], true);
    const [url, opts] = global.fetch.mock.calls[0];
    expect(url).toBe('/api/admin/devices/7/app-policy');
    expect(opts.method).toBe('POST');
    expect(JSON.parse(opts.body)).toEqual({ blockedPackages: ['com.instagram.android'], cameraDisabled: true });
  });
  it('deviceApps and getAppPolicy use GET on the right urls', async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ([]) });
    await api.deviceApps(7);
    await api.getAppPolicy(7);
    expect(global.fetch.mock.calls[0][0]).toBe('/api/admin/devices/7/apps');
    expect(global.fetch.mock.calls[1][0]).toBe('/api/admin/devices/7/app-policy');
    expect(global.fetch.mock.calls[0][1].method).toBe('GET');
    expect(global.fetch.mock.calls[1][1].method).toBe('GET');
  });
});

describe('phase 3 api', () => {
  const ok = () => { global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) }); };
  const last = () => global.fetch.mock.calls[0];
  it('automationSettings GET and setAutomationSettings PUT', async () => {
    ok(); await api.automationSettings();
    expect(last()[0]).toBe('/api/admin/automation-settings');
    expect(last()[1].method).toBe('GET');
    ok(); await api.setAutomationSettings({ autoLockEnabled: true, graceDays: 5 });
    expect(last()[1].method).toBe('PUT');
    expect(JSON.parse(last()[1].body)).toEqual({ autoLockEnabled: true, graceDays: 5 });
  });
  it('runAutomation POSTs', async () => {
    ok(); await api.runAutomation();
    expect(last()[0]).toBe('/api/admin/run-automation');
    expect(last()[1].method).toBe('POST');
  });
  it('remind and alarm POST to device urls', async () => {
    ok(); await api.remind(4);
    expect(last()[0]).toBe('/api/admin/devices/4/remind');
    expect(last()[1].method).toBe('POST');
    ok(); await api.alarm(4);
    expect(last()[0]).toBe('/api/admin/devices/4/alarm');
    expect(last()[1].method).toBe('POST');
  });
  it('setMessage posts lockMessage and contactNumber', async () => {
    ok(); await api.setMessage(4, 'Pay now', '9999');
    expect(last()[0]).toBe('/api/admin/devices/4/message');
    expect(last()[1].method).toBe('POST');
    expect(JSON.parse(last()[1].body)).toEqual({ lockMessage: 'Pay now', contactNumber: '9999' });
  });
  it('paymentLink POSTs and deviceNotifications GETs', async () => {
    ok(); await api.paymentLink(9);
    expect(last()[0]).toBe('/api/admin/instalments/9/payment-link');
    expect(last()[1].method).toBe('POST');
    ok(); await api.deviceNotifications(4);
    expect(last()[0]).toBe('/api/admin/devices/4/notifications');
    expect(last()[1].method).toBe('GET');
  });
});
