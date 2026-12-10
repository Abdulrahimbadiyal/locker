// Latest published app versions, read from public/downloads/version.json (written at
// deploy from the built APKs). Cached and re-read when the file changes on disk. Shape:
//   { "client": {versionCode, versionName, file}, "admin": {versionCode, versionName, file} }
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const VERSION_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'public', 'downloads', 'version.json');

let cache = null;
let cachedMtime = 0;

export function readVersions() {
  try {
    const st = fs.statSync(VERSION_FILE);
    if (cache && st.mtimeMs === cachedMtime) return cache;
    const raw = JSON.parse(fs.readFileSync(VERSION_FILE, 'utf8'));
    cache = raw && typeof raw === 'object' ? raw : {};
    cachedMtime = st.mtimeMs;
    return cache;
  } catch {
    return cache || {};
  }
}

// One role's latest, with an absolute download URL built from the request host.
export function latestFor(role, req) {
  const v = readVersions()[role];
  if (!v || typeof v.versionCode !== 'number') return null;
  const host = (req && req.get && req.get('host')) || '';
  const proto = (req && (req.get && req.get('x-forwarded-proto'))) || 'https';
  const file = v.file || (role === 'admin' ? 'locker-admin.apk' : 'locker-client.apk');
  return {
    versionCode: v.versionCode,
    versionName: v.versionName || '',
    url: host ? `${proto}://${host}/downloads/${file}` : `/downloads/${file}`,
  };
}
