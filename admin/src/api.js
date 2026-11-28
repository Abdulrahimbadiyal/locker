export const rupeesToPaise = (n) => Math.round(Number(n) * 100);
export const isValidAmount = (n) => String(n).trim() !== '' && Number.isFinite(Number(n));
export const paiseToRupees = (n) => Number(n) / 100;

const qs = (params) => {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(params || {})) {
    if (v !== undefined && v !== null && String(v).trim() !== '') u.set(k, String(v).trim());
  }
  const s = u.toString();
  return s ? `?${s}` : '';
};

async function req(method, url, body) {
  const res = await fetch(url, {
    method, credentials: 'include',
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

export const api = {
  login: (email, password) => req('POST', '/api/admin/login', { email, password }),
  me: () => req('GET', '/api/admin/me'),
  logout: () => req('POST', '/api/admin/logout'),
  listRetailers: () => req('GET', '/api/admin/retailers'),
  createRetailer: (name, phone) => req('POST', '/api/admin/retailers', { name, phone }),
  listKeys: () => req('GET', '/api/admin/license-keys'),
  createKeys: (retailerId, count) => req('POST', '/api/admin/license-keys', { retailerId, count }),
  listDevices: () => req('GET', '/api/admin/devices'),
  enrolDevice: (body) => req('POST', '/api/admin/devices', body),
  createPlan: (deviceId, body) => req('POST', `/api/admin/devices/${deviceId}/plan`, body),
  getInstalments: (id) => req('GET', `/api/admin/devices/${id}/instalments`),
  lock: (id) => req('POST', `/api/admin/devices/${id}/lock`),
  unlock: (id) => req('POST', `/api/admin/devices/${id}/unlock`),
  deviceApps: (id) => req('GET', `/api/admin/devices/${id}/apps`),
  getAppPolicy: (id) => req('GET', `/api/admin/devices/${id}/app-policy`),
  setAppPolicy: (id, blockedPackages, cameraDisabled) =>
    req('POST', `/api/admin/devices/${id}/app-policy`, { blockedPackages, cameraDisabled }),
  deviceRestrictions: (id) => req('GET', `/api/admin/devices/${id}/restrictions`),
  setRestrictions: (id, map) => req('POST', `/api/admin/devices/${id}/restrictions`, map),
  simAck: (id) => req('POST', `/api/admin/devices/${id}/sim-ack`),
  pay: (instalmentId) => req('POST', `/api/admin/instalments/${instalmentId}/pay`),
  automationSettings: () => req('GET', '/api/admin/automation-settings'),
  setAutomationSettings: (body) => req('PUT', '/api/admin/automation-settings', body),
  runAutomation: () => req('POST', '/api/admin/run-automation'),
  remind: (id) => req('POST', `/api/admin/devices/${id}/remind`),
  alarm: (id) => req('POST', `/api/admin/devices/${id}/alarm`),
  setMessage: (id, lockMessage, contactNumber) =>
    req('POST', `/api/admin/devices/${id}/message`, { lockMessage, contactNumber }),
  paymentLink: (instalmentId) => req('POST', `/api/admin/instalments/${instalmentId}/payment-link`),
  deviceNotifications: (id) => req('GET', `/api/admin/devices/${id}/notifications`),
  deviceLocations: (id) => req('GET', `/api/admin/devices/${id}/locations`),
  smsCommand: (id, cmd) => req('POST', `/api/admin/devices/${id}/sms-command`, { cmd }),
  admins: () => req('GET', '/api/admin/admins'),
  createAdmin: (body) => req('POST', '/api/admin/admins', body),
  reportsSummary: (params) => req('GET', `/api/admin/reports/summary${qs(params)}`),
  reportsEvents: (params) => req('GET', `/api/admin/reports/events${qs(params)}`)
};
