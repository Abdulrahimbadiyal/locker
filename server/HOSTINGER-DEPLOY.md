# Deploying the Locker server to Hostinger (Node + MySQL)

The server now uses **MySQL** (via `mysql2`) instead of SQLite, so it runs natively on
Hostinger shared hosting as a Node "Web App". No PHP conversion.

## 1. Create the MySQL database (hPanel -> Databases -> MySQL)
- Create a database and a database user, and grant the user to the database.
- Note the **database name**, **user**, **password**, and **host** (usually `localhost`).

## 2. Create the Node Web App (hPanel -> Websites / Web Apps -> Node.js)
- App root: this `server/` folder (after cloning the repo).
- Startup file: `src/index.js`  ·  Start command: `npm start`
- Node version: 18 or newer.

## 3. Environment variables (set in the Node app panel, or a `.env` file)
See `.env.example`. At minimum:
- `JWT_SECRET` = a long random string (the server refuses the default value)
- `DB_HOST`, `DB_PORT` (3306), `DB_USER`, `DB_PASSWORD`, `DB_NAME`
- `DB_ALLOW_PUBLIC_KEY=1` (safe for the localhost MySQL connection on Hostinger)

## 4. Install and start
```
npm install --omit=dev
npm start
```
On first start the server creates every table and seeds the super admin and the two demo
store admins. Point the subdomain **locker.jodiban.com** at the app in hPanel.

## Notes
- The schema is created automatically (`CREATE TABLE IF NOT EXISTS`); a fresh database is
  all that's needed — no migration step.
- `deploy-locker.sh` (systemd + nginx on EC2) is **not** used on Hostinger shared hosting.
- The `test/` suite still targets the old SQLite driver and does not run under MySQL yet;
  it needs a separate conversion pass and is not required to run the server.
