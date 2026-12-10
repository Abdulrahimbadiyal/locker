// Storage for admin-pushed APKs (install/update any app on a device). Files live
// beside the sqlite DB so they persist across deploys (data/ is preserved).
import fs from 'node:fs';
import path from 'node:path';

export const APKS_DIR = path.join(path.dirname(process.env.DB_PATH || 'locker.sqlite'), 'apks');

export function ensureApksDir() {
  try { fs.mkdirSync(APKS_DIR, { recursive: true }); } catch { /* ignore */ }
}

// id is a hex uuid; basename guards against any path traversal.
export function apkPath(id) {
  return path.join(APKS_DIR, path.basename(String(id)) + '.apk');
}
