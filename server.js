'use strict';
const express = require('express');
const path = require('path');
const crypto = require('crypto');
const { db, NOW, TZ_HOURS, hashPassword, verifyPassword } = require('./db');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const CURRENCY = process.env.CURRENCY || 'PHP';
const SESSION_HOURS = 12;

app.disable('x-powered-by');
// On Vercel, requests arrive through Vercel's proxy (one hop); locally only trust a loopback proxy.
app.set('trust proxy', process.env.VERCEL ? 1 : 'loopback');
app.use(express.json({ limit: '100kb' }));

// Let async route handlers pass errors to the error handler (Express 4 doesn't do this on its own).
for (const method of ['get', 'post', 'patch', 'delete']) {
  const original = app[method].bind(app);
  app[method] = (...args) => original(...args.map((fn) =>
    typeof fn === 'function' && fn.length < 4
      ? (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next)
      : fn));
}

/* ------------------------------------------------------------------ helpers */
const str = (v, max = 500) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const isEmail = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
const toCents = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : NaN;
};
const money = (cents) =>
  new Intl.NumberFormat('en', { style: 'currency', currency: CURRENCY }).format(cents / 100);
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

// Business-time dates (see TZ_OFFSET_HOURS in db.js). Read shifted dates with UTC getters only.
const tzNow = () => new Date(Date.now() + TZ_HOURS * 3600 * 1000);
const ymd = (d) => d.toISOString().slice(0, 10);
const stamp = (d) => d.toISOString().slice(0, 19).replace('T', ' ');
const today = () => ymd(tzNow());

function randomCode(len) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (const b of crypto.randomBytes(len)) out += alphabet[b % alphabet.length];
  return out;
}

function safeEqual(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function addMonths(dateStr, n) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const target = new Date(Date.UTC(y, m - 1 + n, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, lastDay));
  return ymd(target);
}

function systemMessage(inquiryId, body) {
  return db.run("INSERT INTO messages (inquiry_id, sender, body, read_by_admin, read_by_client) VALUES (?, 'system', ?, 1, 0)",
    inquiryId, body);
}

/* ------------------------------------------------------------- payment logic */
function buildSchedule(totalC, type, months, downC, startDate) {
  if (type === 'full') return [{ label: 'Full payment', due: startDate, amount: totalC }];
  const rows = [];
  if (downC > 0) rows.push({ label: 'Down payment', due: startDate, amount: downC });
  const remaining = totalC - downC;
  const base = Math.floor(remaining / months);
  for (let i = 0; i < months; i++) {
    const amount = i === months - 1 ? remaining - base * (months - 1) : base;
    rows.push({ label: `Month ${i + 1} of ${months}`, due: addMonths(startDate, downC > 0 ? i + 1 : i), amount });
  }
  return rows;
}

async function refreshInstallment(id) {
  if (!id) return;
  const inst = await db.get('SELECT * FROM installments WHERE id = ?', id);
  if (!inst) return;
  const paid = (await db.get("SELECT COALESCE(SUM(amount),0) AS s FROM payments WHERE installment_id = ? AND status = 'confirmed'", id)).s;
  const status = paid >= inst.amount ? 'paid' : paid > 0 ? 'partial' : 'unpaid';
  const paidAt = status === 'paid' ? inst.paid_at || stamp(tzNow()) : null;
  await db.run('UPDATE installments SET paid_amount = ?, status = ?, paid_at = ? WHERE id = ?', paid, status, paidAt, id);
}

async function planDetails(plan) {
  const [installments, payments] = await Promise.all([
    db.all('SELECT * FROM installments WHERE plan_id = ? ORDER BY seq', plan.id),
    db.all(`
      SELECT p.*, i.label AS installment_label FROM payments p
      LEFT JOIN installments i ON i.id = p.installment_id
      WHERE p.plan_id = ? ORDER BY p.id DESC`, plan.id),
  ]);
  const paid = payments.filter((p) => p.status === 'confirmed').reduce((a, p) => a + p.amount, 0);
  const now = today();
  const next = installments.find((i) => i.status !== 'paid');
  const overdue = installments.filter((i) => i.status !== 'paid' && i.due_date < now).length;
  return {
    ...plan,
    installments,
    payments,
    paid,
    balance: Math.max(plan.total_amount - paid, 0),
    next_due: next ? next.due_date : null,
    next_amount: next ? next.amount - next.paid_amount : 0,
    overdue,
    status: paid >= plan.total_amount ? 'paid' : overdue ? 'overdue' : 'active',
  };
}

const plansFor = async (inquiryId) =>
  Promise.all((await db.all('SELECT * FROM payment_plans WHERE inquiry_id = ? ORDER BY id DESC', inquiryId)).map(planDetails));

/* ---------------------------------------------------------------- receipts */
const COMPANY = {
  name: process.env.COMPANY_NAME || 'CYNOVA',
  tagline: 'Smart Systems. Real Growth.',
  address: process.env.COMPANY_ADDRESS || '',
  email: process.env.COMPANY_EMAIL || '',
  phone: process.env.COMPANY_PHONE || '',
  tin: process.env.COMPANY_TIN || '',
  website: process.env.COMPANY_WEBSITE || '',
};

/** Receipt for one confirmed payment, or null. `inquiryId` limits it to that client's payments. */
async function receiptFor(paymentId, inquiryId) {
  const p = await db.get(`
    SELECT p.*, pl.project_name, pl.plan_type, pl.months, pl.total_amount, pl.inquiry_id,
           ins.label AS installment_label, ins.due_date AS installment_due, ins.amount AS installment_amount,
           i.ref, i.name AS client_name, i.company AS client_company, i.email AS client_email, i.phone AS client_phone
    FROM payments p
    JOIN payment_plans pl ON pl.id = p.plan_id
    JOIN inquiries i ON i.id = pl.inquiry_id
    LEFT JOIN installments ins ON ins.id = p.installment_id
    WHERE p.id = ? AND p.status = 'confirmed'`, paymentId);
  if (!p || (inquiryId != null && p.inquiry_id !== inquiryId)) return null;

  // Totals as of this receipt: confirmed payments on the same plan up to and including this one
  const upTo = (await db.get(`SELECT COALESCE(SUM(amount),0) AS s FROM payments
    WHERE plan_id = ? AND status = 'confirmed' AND id <= ?`, p.plan_id, p.id)).s;
  const issued = p.confirmed_at || p.created_at;
  return {
    number: `RCPT-${issued.slice(0, 4)}-${String(p.id).padStart(5, '0')}`,
    issued_at: issued,
    paid_at: p.created_at,
    currency: CURRENCY,
    company: COMPANY,
    client: { name: p.client_name, company: p.client_company, email: p.client_email, phone: p.client_phone, ref: p.ref },
    project: { name: p.project_name, plan_type: p.plan_type, months: p.months, total: p.total_amount },
    item: { label: p.installment_label || 'Payment', due_date: p.installment_due, amount_due: p.installment_amount },
    payment: { amount: p.amount, method: p.method, reference: p.reference, note: p.note, recorded_by: p.submitted_by },
    totals: { paid_to_date: upTo, balance: Math.max(p.total_amount - upTo, 0) },
  };
}

/* ================================================================ PUBLIC API */
app.get('/api/config', (req, res) => res.json({ currency: CURRENCY }));

// Visitor tracking (called by public pages only)
app.post('/api/track', async (req, res) => {
  const p = str(req.body.path, 200) || '/';
  const fallbackId = sha256((req.ip || '') + (req.headers['user-agent'] || '')).slice(0, 32);
  const visitorId = str(req.body.visitorId, 64) || fallbackId;
  let refHost = '';
  try {
    const ref = str(req.body.referrer, 500);
    if (ref) refHost = new URL(ref).hostname;
  } catch { /* ignore bad referrer */ }
  if (refHost === req.hostname) refHost = '';
  await db.run('INSERT INTO visits (path, visitor_id, referrer) VALUES (?, ?, ?)', p, visitorId, refHost);
  res.json({ ok: true });
});

// Contact / project inquiry form
app.post('/api/inquiries', async (req, res) => {
  const b = req.body || {};
  if (b.website) return res.status(400).json({ error: 'Submission rejected.' }); // honeypot
  const name = str(b.name, 120);
  const email = str(b.email, 160);
  const message = str(b.message, 5000);
  if (!name || !isEmail(email) || message.length < 10) {
    return res.status(400).json({ error: 'Please enter your name, a valid email, and a project description of at least 10 characters.' });
  }
  const paymentPref = ['full', 'installment', 'undecided'].includes(b.paymentPref) ? b.paymentPref : 'undecided';

  let ref;
  do ref = 'CYN-' + randomCode(6);
  while (await db.get('SELECT 1 FROM inquiries WHERE ref = ?', ref));
  const accessCode = randomCode(8);

  await db.batch([
    [`INSERT INTO inquiries (ref, access_code, name, email, phone, company, service, budget, timeline, payment_pref, message)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ref, accessCode, name, email, str(b.phone, 40), str(b.company, 160), str(b.service, 80),
    str(b.budget, 60), str(b.timeline, 60), paymentPref, message],
    ["INSERT INTO messages (inquiry_id, sender, body, read_by_client) VALUES (last_insert_rowid(), 'client', ?, 1)", message],
  ]);

  res.json({ ok: true, ref, accessCode });
});

/* --------------------------------------------------------- CLIENT PORTAL API */
async function portalAuth(req, res, next) {
  const ref = str(req.params.ref, 20).toUpperCase();
  const code = str(req.get('x-access-code') || '', 20).toUpperCase();
  const inq = await db.get('SELECT * FROM inquiries WHERE ref = ?', ref);
  if (!inq || !code || !safeEqual(inq.access_code, code)) {
    return res.status(401).json({ error: 'Invalid project reference or access code.' });
  }
  req.inquiry = inq;
  next();
}

app.get('/api/portal/:ref', portalAuth, async (req, res) => {
  const i = req.inquiry;
  await db.run("UPDATE messages SET read_by_client = 1 WHERE inquiry_id = ? AND sender != 'client'", i.id);
  const [messages, plans] = await Promise.all([
    db.all('SELECT id, sender, body, created_at FROM messages WHERE inquiry_id = ? ORDER BY id', i.id),
    plansFor(i.id),
  ]);
  res.json({
    inquiry: {
      ref: i.ref, name: i.name, email: i.email, company: i.company, service: i.service,
      status: i.status, created_at: i.created_at,
    },
    messages,
    plans,
  });
});

app.post('/api/portal/:ref/messages', portalAuth, async (req, res) => {
  const body = str(req.body.body, 4000);
  if (!body) return res.status(400).json({ error: 'Message cannot be empty.' });
  await db.run("INSERT INTO messages (inquiry_id, sender, body, read_by_client) VALUES (?, 'client', ?, 1)", req.inquiry.id, body);
  res.json({ ok: true });
});

app.post('/api/portal/:ref/payments', portalAuth, async (req, res) => {
  const inst = await db.get(`
    SELECT ins.*, pl.inquiry_id FROM installments ins JOIN payment_plans pl ON pl.id = ins.plan_id
    WHERE ins.id = ?`, Number(req.body.installmentId));
  if (!inst || inst.inquiry_id !== req.inquiry.id) return res.status(400).json({ error: 'Please choose a valid installment.' });
  const amount = toCents(req.body.amount);
  if (!amount || Number.isNaN(amount)) return res.status(400).json({ error: 'Please enter a valid amount.' });
  const method = str(req.body.method, 60);
  const reference = str(req.body.reference, 120);
  if (!method || !reference) return res.status(400).json({ error: 'Payment method and reference number are required.' });

  await db.batch([
    [`INSERT INTO payments (plan_id, installment_id, amount, method, reference, note, status, submitted_by)
      VALUES (?, ?, ?, ?, ?, ?, 'pending', 'client')`,
    inst.plan_id, inst.id, amount, method, reference, str(req.body.note, 500)],
    ["INSERT INTO messages (inquiry_id, sender, body, read_by_client) VALUES (?, 'client', ?, 1)",
      req.inquiry.id, `[Payment notice] ${money(amount)} via ${method} for "${inst.label}" (ref: ${reference}). Awaiting confirmation.`],
  ]);
  res.json({ ok: true });
});

app.get('/api/portal/:ref/receipts/:id', portalAuth, async (req, res) => {
  const r = await receiptFor(Number(req.params.id), req.inquiry.id);
  if (!r) return res.status(404).json({ error: 'Receipt not found. Receipts are issued once a payment is confirmed.' });
  res.json(r);
});

/* ================================================================= ADMIN API */
const loginFailures = new Map(); // ip -> { count, until }  (per server instance)

app.post('/api/admin/login', async (req, res) => {
  const ip = req.ip || 'unknown';
  const f = loginFailures.get(ip);
  if (f && f.count >= 8 && f.until > Date.now()) {
    return res.status(429).json({ error: 'Too many failed attempts. Try again in 15 minutes.' });
  }
  const email = str(req.body.email, 160).toLowerCase();
  const admin = await db.get('SELECT * FROM admins WHERE lower(email) = ?', email);
  if (!admin || !verifyPassword(String(req.body.password || ''), admin.password_hash)) {
    const cur = f && f.until > Date.now() ? f : { count: 0 };
    loginFailures.set(ip, { count: cur.count + 1, until: Date.now() + 15 * 60 * 1000 });
    return res.status(401).json({ error: 'Incorrect email or password.' });
  }
  loginFailures.delete(ip);
  const token = crypto.randomBytes(32).toString('hex');
  const expires = new Date(tzNow().getTime() + SESSION_HOURS * 3600 * 1000);
  await db.batch([
    [`DELETE FROM sessions WHERE expires_at < datetime(${NOW})`],
    ['INSERT INTO sessions (token_hash, admin_id, expires_at) VALUES (?, ?, ?)', sha256(token), admin.id, stamp(expires)],
  ]);
  res.setHeader('Set-Cookie',
    `cyn_sess=${token}; HttpOnly; Path=/; SameSite=Strict; Max-Age=${SESSION_HOURS * 3600}${req.secure ? '; Secure' : ''}`);
  res.json({ ok: true });
});

async function requireAdmin(req, res, next) {
  const token = parseCookies(req).cyn_sess;
  const s = token && await db.get(`
    SELECT a.id, a.email FROM sessions s JOIN admins a ON a.id = s.admin_id
    WHERE s.token_hash = ? AND s.expires_at > datetime(${NOW})`, sha256(token));
  if (!s) return res.status(401).json({ error: 'Not signed in.' });
  req.admin = s;
  req.sessionHash = sha256(token);
  next();
}

app.use('/api/admin', (req, res, next) =>
  (req.path === '/login' ? next() : requireAdmin(req, res, next).catch(next)));

app.post('/api/admin/logout', async (req, res) => {
  await db.run('DELETE FROM sessions WHERE token_hash = ?', req.sessionHash);
  res.setHeader('Set-Cookie', 'cyn_sess=; HttpOnly; Path=/; SameSite=Strict; Max-Age=0');
  res.json({ ok: true });
});

app.get('/api/admin/me', (req, res) => res.json({ email: req.admin.email, currency: CURRENCY }));

app.post('/api/admin/password', async (req, res) => {
  const admin = await db.get('SELECT * FROM admins WHERE id = ?', req.admin.id);
  if (!verifyPassword(String(req.body.current || ''), admin.password_hash)) {
    return res.status(400).json({ error: 'Current password is incorrect.' });
  }
  const next = String(req.body.next || '');
  if (next.length < 8) return res.status(400).json({ error: 'New password must be at least 8 characters.' });
  await db.batch([
    ['UPDATE admins SET password_hash = ? WHERE id = ?', hashPassword(next), admin.id],
    ['DELETE FROM sessions WHERE admin_id = ? AND token_hash != ?', admin.id, req.sessionHash],
  ]);
  res.json({ ok: true });
});

/* ------------------------------------------------------------------- stats */
app.get('/api/admin/stats', async (req, res) => {
  const [visits, todayV, month, rows, topPages, topReferrers, inquiries, unread, collected, pending, contracted, overdue, recent] =
    await Promise.all([
      db.get(`SELECT COUNT(*) AS total, COUNT(DISTINCT visitor_id) AS uniq FROM visits`),
      db.get(`SELECT COUNT(*) AS total, COUNT(DISTINCT visitor_id) AS uniq FROM visits WHERE date(created_at) = date(${NOW})`),
      db.get(`SELECT COUNT(*) AS total, COUNT(DISTINCT visitor_id) AS uniq FROM visits WHERE strftime('%Y-%m', created_at) = strftime('%Y-%m',${NOW})`),
      db.all(`
        SELECT date(created_at) AS d, COUNT(*) AS views, COUNT(DISTINCT visitor_id) AS visitors
        FROM visits WHERE date(created_at) >= date(${NOW},'-29 days') GROUP BY d`),
      db.all(`SELECT path, COUNT(*) AS views FROM visits GROUP BY path ORDER BY views DESC LIMIT 6`),
      db.all(`SELECT referrer, COUNT(*) AS views FROM visits WHERE referrer != '' GROUP BY referrer ORDER BY views DESC LIMIT 6`),
      db.get(`SELECT COUNT(*) AS total, SUM(status = 'new') AS fresh FROM inquiries`),
      db.get(`SELECT COUNT(*) AS c FROM messages WHERE sender = 'client' AND read_by_admin = 0`),
      db.get(`SELECT COALESCE(SUM(amount),0) AS s FROM payments WHERE status = 'confirmed'`),
      db.get(`SELECT COUNT(*) AS c, COALESCE(SUM(amount),0) AS s FROM payments WHERE status = 'pending'`),
      db.get(`SELECT COALESCE(SUM(total_amount),0) AS s FROM payment_plans`),
      db.get(`SELECT COUNT(*) AS c FROM installments WHERE status != 'paid' AND due_date < date(${NOW})`),
      db.all(`SELECT id, ref, name, service, status, created_at FROM inquiries ORDER BY id DESC LIMIT 5`),
    ]);

  const byDay = Object.fromEntries(rows.map((r) => [r.d, r]));
  const daily = [];
  const base = tzNow().getTime();
  for (let i = 29; i >= 0; i--) {
    const key = ymd(new Date(base - i * 86400 * 1000));
    daily.push({ date: key, views: byDay[key]?.views || 0, visitors: byDay[key]?.visitors || 0 });
  }

  res.json({
    visits: { total: visits.total, unique: visits.uniq, today: todayV.total, todayUnique: todayV.uniq, month: month.total, monthUnique: month.uniq },
    daily, topPages, topReferrers,
    inquiries: { total: inquiries.total, fresh: inquiries.fresh || 0 },
    unread: unread.c,
    payments: {
      collected: collected.s,
      outstanding: Math.max(contracted.s - collected.s, 0),
      pendingCount: pending.c,
      pendingAmount: pending.s,
      overdue: overdue.c,
    },
    recent,
  });
});

app.get('/api/admin/unread', async (req, res) => {
  const [unread, pending] = await Promise.all([
    db.get(`SELECT COUNT(*) AS c FROM messages WHERE sender = 'client' AND read_by_admin = 0`),
    db.get(`SELECT COUNT(*) AS c FROM payments WHERE status = 'pending'`),
  ]);
  res.json({ unread: unread.c, pending: pending.c });
});

/* --------------------------------------------------------------- inquiries */
const STATUSES = ['new', 'in_discussion', 'proposal_sent', 'in_progress', 'completed', 'closed'];

app.get('/api/admin/inquiries', async (req, res) => {
  res.json(await db.all(`
    SELECT i.id, i.ref, i.name, i.email, i.company, i.service, i.budget, i.timeline, i.payment_pref, i.status, i.created_at,
      (SELECT COUNT(*) FROM messages m WHERE m.inquiry_id = i.id AND m.sender = 'client' AND m.read_by_admin = 0) AS unread,
      (SELECT body FROM messages m WHERE m.inquiry_id = i.id ORDER BY m.id DESC LIMIT 1) AS last_message,
      (SELECT sender FROM messages m WHERE m.inquiry_id = i.id ORDER BY m.id DESC LIMIT 1) AS last_sender,
      (SELECT created_at FROM messages m WHERE m.inquiry_id = i.id ORDER BY m.id DESC LIMIT 1) AS last_at
    FROM inquiries i ORDER BY COALESCE(last_at, i.created_at) DESC`));
});

async function loadInquiry(req, res) {
  const inq = await db.get('SELECT * FROM inquiries WHERE id = ?', Number(req.params.id));
  if (!inq) res.status(404).json({ error: 'Inquiry not found.' });
  return inq;
}

app.get('/api/admin/inquiries/:id', async (req, res) => {
  const inq = await loadInquiry(req, res);
  if (!inq) return;
  await db.run("UPDATE messages SET read_by_admin = 1 WHERE inquiry_id = ? AND sender = 'client'", inq.id);
  const [messages, plans] = await Promise.all([
    db.all('SELECT id, sender, body, created_at, read_by_client FROM messages WHERE inquiry_id = ? ORDER BY id', inq.id),
    plansFor(inq.id),
  ]);
  res.json({ inquiry: inq, messages, plans });
});

app.patch('/api/admin/inquiries/:id', async (req, res) => {
  const inq = await loadInquiry(req, res);
  if (!inq) return;
  if (!STATUSES.includes(req.body.status)) return res.status(400).json({ error: 'Invalid status.' });
  await db.run('UPDATE inquiries SET status = ? WHERE id = ?', req.body.status, inq.id);
  await systemMessage(inq.id, `Project status updated to: ${req.body.status.replace(/_/g, ' ')}`);
  res.json({ ok: true });
});

// Related rows are deleted explicitly, so this works whether or not the database enforces foreign keys.
const plansOf = 'SELECT id FROM payment_plans WHERE inquiry_id = ?';

app.delete('/api/admin/inquiries/:id', async (req, res) => {
  const inq = await loadInquiry(req, res);
  if (!inq) return;
  await db.batch([
    [`DELETE FROM payments WHERE plan_id IN (${plansOf})`, inq.id],
    [`DELETE FROM installments WHERE plan_id IN (${plansOf})`, inq.id],
    ['DELETE FROM payment_plans WHERE inquiry_id = ?', inq.id],
    ['DELETE FROM messages WHERE inquiry_id = ?', inq.id],
    ['DELETE FROM inquiries WHERE id = ?', inq.id],
  ]);
  res.json({ ok: true });
});

app.post('/api/admin/inquiries/:id/messages', async (req, res) => {
  const inq = await loadInquiry(req, res);
  if (!inq) return;
  const body = str(req.body.body, 4000);
  if (!body) return res.status(400).json({ error: 'Message cannot be empty.' });
  await db.run("INSERT INTO messages (inquiry_id, sender, body, read_by_admin) VALUES (?, 'admin', ?, 1)", inq.id, body);
  if (inq.status === 'new') await db.run("UPDATE inquiries SET status = 'in_discussion' WHERE id = ?", inq.id);
  res.json({ ok: true });
});

/* ------------------------------------------------------------ payment plans */
app.get('/api/admin/plans', async (req, res) => {
  const rows = await db.all(`
    SELECT pl.*, i.ref, i.name AS client_name FROM payment_plans pl
    JOIN inquiries i ON i.id = pl.inquiry_id ORDER BY pl.id DESC`);
  const plans = await Promise.all(rows.map(planDetails));
  for (const p of plans) delete p.payments;
  res.json(plans);
});

app.post('/api/admin/plans', async (req, res) => {
  const b = req.body || {};
  const inq = await db.get('SELECT * FROM inquiries WHERE id = ?', Number(b.inquiryId));
  if (!inq) return res.status(400).json({ error: 'Client inquiry not found.' });
  const projectName = str(b.projectName, 160);
  const type = b.planType === 'installment' ? 'installment' : 'full';
  const total = toCents(b.total);
  const down = type === 'installment' ? toCents(b.downPayment || 0) : 0;
  const months = type === 'installment' ? Math.trunc(Number(b.months)) : 1;
  const start = str(b.startDate, 10);

  if (!projectName) return res.status(400).json({ error: 'Project name is required.' });
  if (!total || Number.isNaN(total)) return res.status(400).json({ error: 'Enter a valid total amount.' });
  if (!isDate(start)) return res.status(400).json({ error: 'Enter a valid start date.' });
  if (type === 'installment') {
    if (!(months >= 2 && months <= 60)) return res.status(400).json({ error: 'Installment months must be between 2 and 60.' });
    if (Number.isNaN(down) || down >= total) return res.status(400).json({ error: 'Down payment must be less than the total.' });
  }

  const schedule = buildSchedule(total, type, months, down, start);
  await db.transaction(async (tx) => {
    const r = await tx.run(`INSERT INTO payment_plans (inquiry_id, project_name, plan_type, total_amount, down_payment, months, start_date)
                            VALUES (?, ?, ?, ?, ?, ?, ?)`, inq.id, projectName, type, total, down, months, start);
    for (const [i, s] of schedule.entries()) {
      await tx.run('INSERT INTO installments (plan_id, seq, label, due_date, amount) VALUES (?, ?, ?, ?, ?)',
        r.lastInsertRowid, i + 1, s.label, s.due, s.amount);
    }
  });
  const desc = type === 'full'
    ? `full payment of ${money(total)} due ${start}`
    : `${money(total)} in ${months} monthly installments${down ? ` with ${money(down)} down payment` : ''}, starting ${start}`;
  await systemMessage(inq.id, `Payment plan created for "${projectName}": ${desc}. See the Payments panel for the schedule.`);
  res.json({ ok: true });
});

app.delete('/api/admin/plans/:id', async (req, res) => {
  const plan = await db.get('SELECT * FROM payment_plans WHERE id = ?', Number(req.params.id));
  if (!plan) return res.status(404).json({ error: 'Plan not found.' });
  await db.batch([
    ['DELETE FROM payments WHERE plan_id = ?', plan.id],
    ['DELETE FROM installments WHERE plan_id = ?', plan.id],
    ['DELETE FROM payment_plans WHERE id = ?', plan.id],
  ]);
  await systemMessage(plan.inquiry_id, `Payment plan "${plan.project_name}" was removed.`);
  res.json({ ok: true });
});

/* ----------------------------------------------------------------- payments */
app.get('/api/admin/payments', async (req, res) => {
  res.json(await db.all(`
    SELECT p.*, pl.project_name, pl.inquiry_id, i.ref, i.name AS client_name, ins.label AS installment_label
    FROM payments p
    JOIN payment_plans pl ON pl.id = p.plan_id
    JOIN inquiries i ON i.id = pl.inquiry_id
    LEFT JOIN installments ins ON ins.id = p.installment_id
    ORDER BY (p.status = 'pending') DESC, p.id DESC`));
});

app.post('/api/admin/payments', async (req, res) => {
  const inst = await db.get(`SELECT ins.*, pl.inquiry_id FROM installments ins JOIN payment_plans pl ON pl.id = ins.plan_id WHERE ins.id = ?`,
    Number(req.body.installmentId));
  if (!inst) return res.status(400).json({ error: 'Installment not found.' });
  const amount = toCents(req.body.amount);
  if (!amount || Number.isNaN(amount)) return res.status(400).json({ error: 'Enter a valid amount.' });
  const method = str(req.body.method, 60) || 'Cash';
  await db.run(`INSERT INTO payments (plan_id, installment_id, amount, method, reference, note, status, submitted_by, confirmed_at)
                VALUES (?, ?, ?, ?, ?, ?, 'confirmed', 'admin', datetime(${NOW}))`,
  inst.plan_id, inst.id, amount, method, str(req.body.reference, 120), str(req.body.note, 500));
  await refreshInstallment(inst.id);
  await systemMessage(inst.inquiry_id, `Payment received: ${money(amount)} via ${method} for "${inst.label}". Thank you!`);
  res.json({ ok: true });
});

app.get('/api/admin/payments/:id/receipt', async (req, res) => {
  const r = await receiptFor(Number(req.params.id));
  if (!r) return res.status(404).json({ error: 'Receipt not found. Receipts are issued for confirmed payments only.' });
  res.json(r);
});

app.patch('/api/admin/payments/:id', async (req, res) => {
  const p = await db.get(`SELECT p.*, pl.inquiry_id, ins.label FROM payments p JOIN payment_plans pl ON pl.id = p.plan_id
                          LEFT JOIN installments ins ON ins.id = p.installment_id WHERE p.id = ?`, Number(req.params.id));
  if (!p) return res.status(404).json({ error: 'Payment not found.' });
  const status = req.body.status;
  if (!['confirmed', 'rejected', 'pending'].includes(status)) return res.status(400).json({ error: 'Invalid status.' });
  await db.run(`UPDATE payments SET status = ?,
                confirmed_at = CASE WHEN ? = 'confirmed' THEN COALESCE(confirmed_at, datetime(${NOW})) ELSE NULL END
                WHERE id = ?`, status, status, p.id);
  await refreshInstallment(p.installment_id);
  if (status === 'confirmed') await systemMessage(p.inquiry_id, `Payment confirmed: ${money(p.amount)} for "${p.label || 'project'}" (ref: ${p.reference || 'n/a'}). Thank you!`);
  if (status === 'rejected') await systemMessage(p.inquiry_id, `Payment notice of ${money(p.amount)} (ref: ${p.reference || 'n/a'}) could not be verified. Please message us so we can sort it out.`);
  res.json({ ok: true });
});

/* -------------------------------------------------------------- static site */
// Local only: on Vercel, files in public/ are served by the CDN (see vercel.json).
app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));
app.get('/admin', (req, res) => res.sendFile(path.join(__dirname, 'public', 'admin', 'index.html')));

app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Something went wrong on our side.' });
});

module.exports = app;

if (require.main === module) {
  db.ready().then(() => {
    app.listen(PORT, () => {
      console.log(`CYNOVA running at  http://localhost:${PORT}`);
      console.log(`Admin dashboard at http://localhost:${PORT}/admin`);
    });
  }).catch((e) => {
    console.error('Could not connect to the database:', e.message);
    process.exit(1);
  });
}
