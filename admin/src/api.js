export const rupeesToPaise = (n) => Math.round(Number(n) * 100);
export const isValidAmount = (n) => String(n).trim() !== '' && Number.isFinite(Number(n));
export const paiseToRupees = (n) => Number(n) / 100;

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
  pay: (instalmentId) => req('POST', `/api/admin/instalments/${instalmentId}/pay`)
};
