import { openDb } from './db.js';
import { createApp } from './app.js';
import { seedSuperAdmin } from './seed.js';

const db = openDb();
seedSuperAdmin(db);
const port = Number(process.env.PORT || 4000);
createApp(db).listen(port, () => console.log(`locker server on :${port}`));
