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

describe('restrictions api', () => {
  const keys = ['wifiConfig', 'usbTransfer', 'appInstall', 'uninstall', 'factoryReset', 'safeBoot', 'devOptions'];
  it('deviceRestrictions GETs the restrictions url', async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) });
    await api.deviceRestrictions(7);
    expect(global.fetch.mock.calls[0][0]).toBe('/api/admin/devices/7/restrictions');
    expect(global.fetch.mock.calls[0][1].method).toBe('GET');
  });
  it('setRestrictions POSTs the full map with real booleans', async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) });
    const map = Object.fromEntries(keys.map((k, i) => [k, i % 2 === 0]));
    await api.setRestrictions(7, map);
    const [url, opts] = global.fetch.mock.calls[0];
    expect(url).toBe('/api/admin/devices/7/restrictions');
    expect(opts.method).toBe('POST');
    const body = JSON.parse(opts.body);
    expect(body).toEqual(map);
    expect(Object.keys(body)).toHaveLength(7);
    Object.values(body).forEach(v => expect(typeof v).toBe('boolean'));
  });
  it('simAck POSTs to sim-ack', async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
    await api.simAck(7);
    expect(global.fetch.mock.calls[0][0]).toBe('/api/admin/devices/7/sim-ack');
    expect(global.fetch.mock.calls[0][1].method).toBe('POST');
  });
});

describe('location and sms api', () => {
  it('deviceLocations GETs the locations url', async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ([]) });
    await api.deviceLocations(7);
    expect(global.fetch.mock.calls[0][0]).toBe('/api/admin/devices/7/locations');
    expect(global.fetch.mock.calls[0][1].method).toBe('GET');
  });
  it('smsCommand POSTs the cmd', async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ text: 'LOCKER:LOCK:1:ab' }) });
    const r = await api.smsCommand(7, 'LOCK');
    const [url, opts] = global.fetch.mock.calls[0];
    expect(url).toBe('/api/admin/devices/7/sms-command');
    expect(opts.method).toBe('POST');
    expect(JSON.parse(opts.body)).toEqual({ cmd: 'LOCK' });
    expect(r.text).toBe('LOCKER:LOCK:1:ab');
  });
});

describe('phase 6 api', () => {
  const ok = () => { global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ([]) }); };
  it('admins GETs the list', async () => {
    ok(); await api.admins();
    const [url, opts] = global.fetch.mock.calls[0];
    expect(url).toBe('/api/admin/admins'); expect(opts.method).toBe('GET');
  });
  it('createAdmin POSTs the body', async () => {
    ok(); await api.createAdmin({ email: 'a@b.c', password: 'password1' });
    const [url, opts] = global.fetch.mock.calls[0];
    expect(url).toBe('/api/admin/admins'); expect(opts.method).toBe('POST');
    expect(JSON.parse(opts.body)).toEqual({ email: 'a@b.c', password: 'password1' });
  });
  it('reportsSummary builds a query and omits blanks', async () => {
    ok();
    await api.reportsSummary({ from: '2026-01-01', to: '' });
    await api.reportsSummary();
    expect(global.fetch.mock.calls[0][0]).toBe('/api/admin/reports/summary?from=2026-01-01');
    expect(global.fetch.mock.calls[1][0]).toBe('/api/admin/reports/summary');
    expect(global.fetch.mock.calls[0][1].method).toBe('GET');
  });
  it('reportsEvents builds a full query', async () => {
    ok();
    await api.reportsEvents({ deviceId: 7, kind: 'locked', from: '2026-01-01', to: '2026-02-01' });
    expect(global.fetch.mock.calls[0][0]).toBe('/api/admin/reports/events?deviceId=7&kind=locked&from=2026-01-01&to=2026-02-01');
  });
});
