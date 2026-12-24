import { openDb } from './db.js';
import { createApp } from './app.js';
import { seedSuperAdmin, seedDemoStores } from './seed.js';

const secret = process.env.JWT_SECRET;
if (!secret || secret === 'change-me-in-production') {
  throw new Error('JWT_SECRET must be set to a non-default value before starting the server');
}

const db = await openDb();
await seedSuperAdmin(db);
await seedDemoStores(db);
const port = Number(process.env.PORT || 4000);
createApp(db).listen(port, () => console.log(`locker server on :${port}`));
