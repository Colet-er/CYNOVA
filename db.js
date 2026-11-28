'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { createClient } = require('@libsql/client');

/*
 * Database: Turso (hosted libSQL/SQLite) when TURSO_DATABASE_URL is set,
 * otherwise a local SQLite file at data/cynova.db for development.
 */
const remoteUrl = process.env.TURSO_DATABASE_URL;
let url = remoteUrl;
if (!url) {
  const dataDir = path.join(__dirname, 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  url = 'file:' + path.join(dataDir, 'cynova.db').replace(/\\/g, '/');
}
const client = createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN });

/*
 * Business time zone. Servers (Vercel, Turso) run on UTC, so "now" is shifted
 * by this many hours everywhere: SQL defaults, date filters and JS dates.
 * Default +8 = Philippine time.
 */
const TZ_HOURS = Number.isFinite(Number(process.env.TZ_OFFSET_HOURS)) && process.env.TZ_OFFSET_HOURS !== ''
  ? Number(process.env.TZ_OFFSET_HOURS)
  : 8;
const NOW = `'now','${TZ_HOURS >= 0 ? '+' : ''}${TZ_HOURS} hours'`; // use as datetime(${NOW}) / date(${NOW})

const SCHEMA = `
CREATE TABLE IF NOT EXISTS admins (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  email         TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (datetime(${NOW}))
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  admin_id   INTEGER NOT NULL REFERENCES admins(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS visits (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  path       TEXT NOT NULL,
  visitor_id TEXT NOT NULL,
  referrer   TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime(${NOW}))
);
CREATE INDEX IF NOT EXISTS idx_visits_created ON visits(created_at);

CREATE TABLE IF NOT EXISTS inquiries (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  ref          TEXT NOT NULL UNIQUE,
  access_code  TEXT NOT NULL,
  name         TEXT NOT NULL,
  email        TEXT NOT NULL,
  phone        TEXT NOT NULL DEFAULT '',
  company      TEXT NOT NULL DEFAULT '',
  service      TEXT NOT NULL DEFAULT '',
  budget       TEXT NOT NULL DEFAULT '',
  timeline     TEXT NOT NULL DEFAULT '',
  payment_pref TEXT NOT NULL DEFAULT 'undecided',
  message      TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'new',
  created_at   TEXT NOT NULL DEFAULT (datetime(${NOW}))
);

CREATE TABLE IF NOT EXISTS messages (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  inquiry_id     INTEGER NOT NULL REFERENCES inquiries(id) ON DELETE CASCADE,
  sender         TEXT NOT NULL CHECK (sender IN ('client','admin','system')),
  body           TEXT NOT NULL,
  read_by_admin  INTEGER NOT NULL DEFAULT 0,
  read_by_client INTEGER NOT NULL DEFAULT 0,
  created_at     TEXT NOT NULL DEFAULT (datetime(${NOW}))
);
CREATE INDEX IF NOT EXISTS idx_messages_inquiry ON messages(inquiry_id);

CREATE TABLE IF NOT EXISTS payment_plans (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  inquiry_id   INTEGER NOT NULL REFERENCES inquiries(id) ON DELETE CASCADE,
  project_name TEXT NOT NULL,
  plan_type    TEXT NOT NULL CHECK (plan_type IN ('full','installment')),
  total_amount INTEGER NOT NULL,          -- cents
  down_payment INTEGER NOT NULL DEFAULT 0, -- cents
  months       INTEGER NOT NULL DEFAULT 1,
  start_date   TEXT NOT NULL,
  created_at   TEXT NOT NULL DEFAULT (datetime(${NOW}))
);

CREATE TABLE IF NOT EXISTS installments (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  plan_id     INTEGER NOT NULL REFERENCES payment_plans(id) ON DELETE CASCADE,
  seq         INTEGER NOT NULL,
  label       TEXT NOT NULL,
  due_date    TEXT NOT NULL,
  amount      INTEGER NOT NULL,           -- cents
  paid_amount INTEGER NOT NULL DEFAULT 0, -- cents
  status      TEXT NOT NULL DEFAULT 'unpaid' CHECK (status IN ('unpaid','partial','paid')),
  paid_at     TEXT
);

CREATE TABLE IF NOT EXISTS payments (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  plan_id        INTEGER NOT NULL REFERENCES payment_plans(id) ON DELETE CASCADE,
  installment_id INTEGER REFERENCES installments(id) ON DELETE SET NULL,
  amount         INTEGER NOT NULL,        -- cents
  method         TEXT NOT NULL DEFAULT '',
  reference      TEXT NOT NULL DEFAULT '',
  note           TEXT NOT NULL DEFAULT '',
  status         TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','confirmed','rejected')),
  submitted_by   TEXT NOT NULL CHECK (submitted_by IN ('client','admin')),
  created_at     TEXT NOT NULL DEFAULT (datetime(${NOW})),
  confirmed_at   TEXT
);
`;

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  const [salt, hash] = String(stored).split(':');
  if (!salt || !hash) return false;
  const test = crypto.scryptSync(password, salt, 64);
  const known = Buffer.from(hash, 'hex');
  return known.length === test.length && crypto.timingSafeEqual(known, test);
}

// libSQL rows -> plain objects (safe to spread and JSON-encode)
const toObjects = (rs) => rs.rows.map((row) => Object.fromEntries(rs.columns.map((c, i) => [c, row[i]])));
const toRun = (rs) => ({ changes: rs.rowsAffected, lastInsertRowid: rs.lastInsertRowid == null ? null : Number(rs.lastInsertRowid) });

async function init() {
  if (!remoteUrl) await client.execute('PRAGMA journal_mode = WAL');
  await client.executeMultiple(SCHEMA);

  // Migrations for databases created before a column existed
  const cols = (await client.execute('PRAGMA table_info(payments)')).rows.map((r) => r.name);
  if (!cols.includes('confirmed_at')) {
    await client.execute('ALTER TABLE payments ADD COLUMN confirmed_at TEXT');
    await client.execute("UPDATE payments SET confirmed_at = created_at WHERE status = 'confirmed'");
  }

  // Seed the first admin account
  const rs = await client.execute('SELECT COUNT(*) AS c FROM admins');
  if (Number(rs.rows[0][0]) === 0) {
    const email = process.env.ADMIN_EMAIL || 'admin@cynova.com';
    const password = process.env.ADMIN_PASSWORD || 'Cynova@2026';
    await client.execute({ sql: 'INSERT INTO admins (email, password_hash) VALUES (?, ?)', args: [email, hashPassword(password)] });
    console.log(`\n  Created admin account -> email: ${email}`);
    if (!process.env.ADMIN_PASSWORD) console.log(`  Default password: ${password}  (change it under Admin > Settings)\n`);
  }
}

let ready;
const ensureReady = () => (ready ||= init().catch((e) => { ready = undefined; throw e; }));

async function exec(sql, args) {
  await ensureReady();
  return client.execute({ sql, args });
}

const db = {
  ready: ensureReady,
  /** First row or undefined */
  async get(sql, ...args) { return toObjects(await exec(sql, args))[0]; },
  /** All rows */
  async all(sql, ...args) { return toObjects(await exec(sql, args)); },
  /** INSERT/UPDATE/DELETE -> { changes, lastInsertRowid } */
  async run(sql, ...args) { return toRun(await exec(sql, args)); },
  /** Several write statements, all-or-nothing. stmts: [[sql, ...args], ...] */
  async batch(stmts) {
    await ensureReady();
    return (await client.batch(stmts.map(([sql, ...args]) => ({ sql, args })), 'write')).map(toRun);
  },
  /** Interactive transaction: fn receives { get, all, run }; commits on success, rolls back on error */
  async transaction(fn) {
    await ensureReady();
    const tx = await client.transaction('write');
    try {
      const t = {
        async get(sql, ...args) { return toObjects(await tx.execute({ sql, args }))[0]; },
        async all(sql, ...args) { return toObjects(await tx.execute({ sql, args })); },
        async run(sql, ...args) { return toRun(await tx.execute({ sql, args })); },
      };
      const out = await fn(t);
      await tx.commit();
      return out;
    } catch (e) {
      await tx.rollback().catch(() => {});
      throw e;
    } finally {
      tx.close();
    }
  },
};

module.exports = { db, NOW, TZ_HOURS, hashPassword, verifyPassword };
