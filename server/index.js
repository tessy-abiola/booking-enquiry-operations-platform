import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import {
  PIPELINE_STAGES, canDelete, canManageCatalogue, canOperatePipeline,
  conversionRate, findConflict, generateSlots, isValidDateString,
  localDateString, minutesToTime, timeToMinutes, validateBookingInput,
  validateEnquiryInput, validateTransition, weekdayOf
} from './domain.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');
const dataDir = process.env.DATA_DIR || path.join(root, 'data');
fs.mkdirSync(dataDir, { recursive: true });
const db = new DatabaseSync(path.join(dataDir, 'booking-platform.sqlite'));
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('admin','staff')),
    password_hash TEXT NOT NULL, created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS services (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
    duration_minutes INTEGER NOT NULL, price_cents INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS staff (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL, role_title TEXT NOT NULL DEFAULT '',
    email TEXT NOT NULL DEFAULT '', active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS working_hours (
    staff_id INTEGER NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
    weekday INTEGER NOT NULL CHECK (weekday BETWEEN 0 AND 6),
    start_min INTEGER NOT NULL, end_min INTEGER NOT NULL,
    PRIMARY KEY (staff_id, weekday)
  );
  CREATE TABLE IF NOT EXISTS enquiries (
    id INTEGER PRIMARY KEY, reference TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
    email TEXT NOT NULL, phone TEXT NOT NULL DEFAULT '',
    service_id INTEGER REFERENCES services(id), staff_id INTEGER REFERENCES staff(id),
    message TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'new',
    source TEXT NOT NULL DEFAULT 'website', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS bookings (
    id INTEGER PRIMARY KEY, reference TEXT UNIQUE NOT NULL,
    enquiry_id INTEGER REFERENCES enquiries(id) ON DELETE SET NULL,
    service_id INTEGER NOT NULL REFERENCES services(id),
    staff_id INTEGER NOT NULL REFERENCES staff(id),
    customer_name TEXT NOT NULL, customer_email TEXT NOT NULL, customer_phone TEXT NOT NULL DEFAULT '',
    date TEXT NOT NULL, start_min INTEGER NOT NULL, end_min INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'confirmed', notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_bookings_staff_date ON bookings(staff_id, date, status);
  CREATE TABLE IF NOT EXISTS notifications (
    id INTEGER PRIMARY KEY, type TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL,
    is_read INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS activity_log (
    id INTEGER PRIMARY KEY, actor TEXT NOT NULL, action TEXT NOT NULL,
    entity TEXT NOT NULL, entity_id INTEGER, details TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );
`);

const nowIso = () => new Date().toISOString();
const hashPassword = (password, salt = crypto.randomBytes(16).toString('hex')) =>
  `${salt}:${crypto.scryptSync(password, salt, 64).toString('hex')}`;
const verifyPassword = (password, stored) => {
  const [salt, expected] = String(stored || '').split(':');
  if (!salt || !expected) return false;
  const actual = crypto.scryptSync(password, salt, 64);
  const expectedBuf = Buffer.from(expected, 'hex');
  return actual.length === expectedBuf.length && crypto.timingSafeEqual(actual, expectedBuf);
};
const reference = (prefix) => `${prefix}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

function logActivity(actor, action, entity, entityId, details = '') {
  db.prepare('INSERT INTO activity_log (actor, action, entity, entity_id, details, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(actor, action, entity, entityId ?? null, details, nowIso());
}
function notify(type, title, body) {
  // Simulated in-app notifications only. No email is sent by this demo.
  db.prepare('INSERT INTO notifications (type, title, body, created_at) VALUES (?, ?, ?, ?)')
    .run(type, title, body, nowIso());
}

// ---- Seed: fictional demo business, dates relative to seed time ----
function seed() {
  const demoUsers = [
    ['admin@edvaron.test', 'Adaeze Admin (demo)', 'admin'],
    ['staff@edvaron.test', 'Sam Staff (demo)', 'staff']
  ];
  for (const [email, name, role] of demoUsers) {
    if (!db.prepare('SELECT id FROM users WHERE email = ?').get(email)) {
      db.prepare('INSERT INTO users (email, name, role, password_hash, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(email, name, role, hashPassword('demo1234'), nowIso());
    }
  }
  if (db.prepare('SELECT COUNT(*) AS n FROM services').get().n > 0) return;

  const insertService = db.prepare('INSERT INTO services (name, description, duration_minutes, price_cents, active, created_at) VALUES (?, ?, ?, ?, 1, ?)');
  const services = [
    ['Initial Consultation', 'A first conversation to understand your goals and agree next steps.', 45, 7500],
    ['Follow-up Session', 'Review progress, answer questions and adjust the plan.', 30, 4500],
    ['Business Health Check', 'A structured review of operations, bookings and enquiry handling.', 60, 12000],
    ['Strategy Workshop', 'A working session that turns findings into a dated action plan.', 90, 22000]
  ].map(([name, desc, dur, price]) => Number(insertService.run(name, desc, dur, price, nowIso()).lastInsertRowid));

  const insertStaff = db.prepare('INSERT INTO staff (name, role_title, email, active, created_at) VALUES (?, ?, ?, 1, ?)');
  const staffRows = [
    ['Amara Osei', 'Lead Consultant', 'amara@northgate-demo.test'],
    ['Daniel Mensah', 'Operations Specialist', 'daniel@northgate-demo.test'],
    ['Priya Nair', 'Client Advisor', 'priya@northgate-demo.test']
  ].map(([name, title, email]) => Number(insertStaff.run(name, title, email, nowIso()).lastInsertRowid));

  const insertHours = db.prepare('INSERT INTO working_hours (staff_id, weekday, start_min, end_min) VALUES (?, ?, ?, ?)');
  const hours = [
    // Amara: Mon-Fri 9-5, Daniel: Mon-Fri 10-6, Priya: Tue-Sat 9-4
    ...[1, 2, 3, 4, 5].map(d => [staffRows[0], d, 9 * 60, 17 * 60]),
    ...[1, 2, 3, 4, 5].map(d => [staffRows[1], d, 10 * 60, 18 * 60]),
    ...[2, 3, 4, 5, 6].map(d => [staffRows[2], d, 9 * 60, 16 * 60])
  ];
  for (const row of hours) insertHours.run(...row);

  const day = (offset) => {
    const d = new Date(); d.setDate(d.getDate() + offset);
    return localDateString(d);
  };
  // Next date (from today) on which a staff member works, so seeded
  // bookings always sit inside real working hours.
  const nextWorkingDay = (staffId, fromOffset) => {
    for (let offset = fromOffset; offset < fromOffset + 14; offset++) {
      const date = day(offset);
      const row = db.prepare('SELECT * FROM working_hours WHERE staff_id = ? AND weekday = ?').get(staffId, weekdayOf(date));
      if (row) return { date, hours: row };
    }
    return { date: day(fromOffset), hours: { start_min: 9 * 60, end_min: 17 * 60 } };
  };

  const insertEnquiry = db.prepare(`INSERT INTO enquiries
    (reference, name, email, phone, service_id, staff_id, message, status, source, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const insertBooking = db.prepare(`INSERT INTO bookings
    (reference, enquiry_id, service_id, staff_id, customer_name, customer_email, customer_phone, date, start_min, end_min, status, notes, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);

  const people = [
    ['Grace Adeyemi', 'grace@example.test'], ['Tom Becker', 'tom@example.test'],
    ['Lena Fischer', 'lena@example.test'], ['Omar Haddad', 'omar@example.test'],
    ['Nina Petrova', 'nina@example.test'], ['Chris Doyle', 'chris@example.test'],
    ['Fatima Bello', 'fatima@example.test'], ['Jonas Weber', 'jonas@example.test'],
    ['Maya Singh', 'maya@example.test'], ['Paul Okafor', 'paul@example.test']
  ];
  const messages = [
    'We keep missing enquiries that come in after hours. Can you help us fix the process?',
    'I would like to book an initial consultation next week if possible.',
    'Do you offer a health check for a small team of six?',
    'Following up on our call, I would like the strategy workshop.',
    'What does the follow-up session cover, and how long is it?',
    'We double-booked two clients last week and need a better system.'
  ];

  // Bookings: past completed, today/upcoming confirmed, one cancelled.
  const bookingPlan = [
    { staff: 0, service: 0, from: -4, at: 10 * 60, status: 'completed', person: 0 },
    { staff: 1, service: 2, from: -2, at: 11 * 60, status: 'completed', person: 1 },
    { staff: 0, service: 1, from: 0, at: 14 * 60, status: 'confirmed', person: 2 },
    { staff: 2, service: 0, from: 0, at: 11 * 60, status: 'confirmed', person: 3 },
    { staff: 1, service: 3, from: 1, at: 10 * 60, status: 'confirmed', person: 4 },
    { staff: 0, service: 2, from: 2, at: 9 * 60 + 30, status: 'confirmed', person: 5 },
    { staff: 2, service: 1, from: 3, at: 13 * 60, status: 'confirmed', person: 6 },
    { staff: 1, service: 0, from: 4, at: 15 * 60, status: 'cancelled', person: 7 }
  ];
  const bookedEnquiryIds = [];
  for (const plan of bookingPlan) {
    const staffId = staffRows[plan.staff];
    const serviceId = services[plan.service];
    const duration = [45, 30, 60, 90][plan.service];
    const { date, hours: wh } = nextWorkingDay(staffId, plan.from);
    const start = Math.min(Math.max(plan.at, wh.start_min), wh.end_min - duration);
    const [name, email] = people[plan.person];
    const enquiryStatus = plan.status === 'completed' ? 'completed' : plan.status === 'cancelled' ? 'lost' : 'booked';
    const enquiryId = Number(insertEnquiry.run(
      reference('ENQ'), name, email, '', serviceId, staffId,
      messages[plan.person % messages.length], enquiryStatus, 'website', nowIso(), nowIso()
    ).lastInsertRowid);
    bookedEnquiryIds.push(enquiryId);
    insertBooking.run(
      reference('BKG'), enquiryId, serviceId, staffId, name, email, '',
      date, start, start + duration, plan.status, 'Seeded demo booking.', nowIso()
    );
  }

  // Enquiries still moving through the pipeline.
  const pipelineSeed = [
    { person: 8, service: 0, status: 'new' },
    { person: 9, service: 2, status: 'new' },
    { person: 3, service: 1, status: 'contacted' },
    { person: 5, service: 3, status: 'contacted' },
    { person: 7, service: 0, status: 'lost' }
  ];
  for (const item of pipelineSeed) {
    const [name, email] = people[item.person];
    insertEnquiry.run(
      reference('ENQ'), name, email, '', services[item.service], null,
      messages[(item.person + 2) % messages.length], item.status, 'website', nowIso(), nowIso()
    );
  }

  notify('enquiry', 'New enquiry received', 'Maya Singh asked about an Initial Consultation. (Simulated notification, no email sent.)');
  notify('booking', 'Booking confirmed', 'A demo booking was confirmed for this week. (Simulated notification, no email sent.)');
  logActivity('system', 'seeded', 'workspace', null, 'Demo business "Northgate Advisory (demo)" seeded with services, staff, bookings and enquiries.');
}
seed();

// ---- Auth ----
const secret = process.env.AUTH_SECRET || 'dev-only-change-me';
if (process.env.NODE_ENV === 'production' && secret === 'dev-only-change-me') {
  throw new Error('Set AUTH_SECRET before running in production.');
}
const signToken = (user) => {
  const payload = Buffer.from(JSON.stringify({
    sub: user.id, email: user.email, name: user.name, role: user.role, exp: Date.now() + 7 * 864e5
  })).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${sig}`;
};
const readToken = (req) => {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) return null;
  const [payload, sig] = header.slice(7).split('.');
  if (!payload || !sig) return null;
  const expected = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString());
    return data.exp > Date.now() ? data : null;
  } catch { return null; }
};

const app = express();
app.use(express.json({ limit: '32kb' }));
app.disable('x-powered-by');
app.use((_req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
  });
  next();
});
const rateBuckets = new Map();
const rateLimit = (limit, windowMs) => (req, res, next) => {
  const key = `${req.path}:${req.ip}`;
  const now = Date.now();
  const bucket = (rateBuckets.get(key) || []).filter(t => now - t < windowMs);
  if (bucket.length >= limit) return res.status(429).json({ error: 'Too many requests. Please wait a few minutes and try again.' });
  bucket.push(now); rateBuckets.set(key, bucket); next();
};

const requireAuth = (req, res, next) => {
  const user = readToken(req);
  if (!user) return res.status(401).json({ error: 'Sign in to continue.' });
  req.user = user; next();
};
const requireAdmin = (req, res, next) => {
  if (!canManageCatalogue(req.user?.role)) {
    return res.status(403).json({ error: 'Only an admin can do that. Staff accounts can run the pipeline and calendar.' });
  }
  next();
};

const serviceOut = (row) => row && ({
  id: row.id, name: row.name, description: row.description,
  duration_minutes: row.duration_minutes, price_cents: row.price_cents, active: Boolean(row.active)
});
const staffOut = (row) => row && ({
  id: row.id, name: row.name, role_title: row.role_title, email: row.email, active: Boolean(row.active),
  working_hours: db.prepare('SELECT weekday, start_min, end_min FROM working_hours WHERE staff_id = ? ORDER BY weekday')
    .all(row.id).map(h => ({ ...h, start: minutesToTime(h.start_min), end: minutesToTime(h.end_min) }))
});
const bookingOut = (row) => row && ({
  ...row, start: minutesToTime(row.start_min), end: minutesToTime(row.end_min)
});

app.get('/api/health', (_req, res) => res.json({ ok: true, service: 'booking-enquiry-platform' }));

const dummyHash = hashPassword('not-a-real-password');
app.post('/api/auth/login', rateLimit(10, 10 * 60_000), (req, res) => {
  const { email, password } = req.body || {};
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(String(email || '').trim().toLowerCase());
  const passwordOk = verifyPassword(String(password || ''), user?.password_hash || dummyHash);
  if (!user || !passwordOk) return res.status(401).json({ error: 'Email or password is not correct.' });
  res.json({ token: signToken(user), user: { email: user.email, name: user.name, role: user.role } });
});

// ---- Public booking surface ----
app.get('/api/public/services', (_req, res) => {
  res.json({ services: db.prepare('SELECT * FROM services WHERE active = 1 ORDER BY id').all().map(serviceOut) });
});
app.get('/api/public/staff', (_req, res) => {
  res.json({ staff: db.prepare('SELECT * FROM staff WHERE active = 1 ORDER BY id').all().map(staffOut) });
});
app.get('/api/public/availability', (req, res) => {
  const serviceId = Number(req.query.serviceId);
  const staffId = Number(req.query.staffId);
  const date = String(req.query.date || '');
  const service = db.prepare('SELECT * FROM services WHERE id = ? AND active = 1').get(serviceId);
  const member = db.prepare('SELECT * FROM staff WHERE id = ? AND active = 1').get(staffId);
  if (!service) return res.status(404).json({ error: 'That service was not found.' });
  if (!member) return res.status(404).json({ error: 'That team member was not found.' });
  if (!isValidDateString(date)) return res.status(400).json({ error: 'Choose a valid date.' });
  const hours = db.prepare('SELECT * FROM working_hours WHERE staff_id = ? AND weekday = ?').get(staffId, weekdayOf(date));
  const bookings = db.prepare('SELECT * FROM bookings WHERE staff_id = ? AND date = ?').all(staffId, date);
  const slots = generateSlots({ date, durationMinutes: service.duration_minutes, workingHours: hours, bookings });
  res.json({ date, service: serviceOut(service), staff: { id: member.id, name: member.name }, slots });
});

app.post('/api/public/bookings', rateLimit(20, 10 * 60_000), (req, res) => {
  const input = {
    ...req.body,
    serviceId: Number(req.body?.serviceId), staffId: Number(req.body?.staffId)
  };
  const check = validateBookingInput(input);
  if (!check.ok) return res.status(400).json({ error: check.errors[0], errors: check.errors });
  const { name, email, phone, message } = check.value;
  const start_min = timeToMinutes(input.start);

  // The conflict re-check and the insert run in one immediate transaction,
  // so two people racing for the same slot cannot both succeed.
  db.exec('BEGIN IMMEDIATE');
  try {
    const service = db.prepare('SELECT * FROM services WHERE id = ? AND active = 1').get(input.serviceId);
    const member = db.prepare('SELECT * FROM staff WHERE id = ? AND active = 1').get(input.staffId);
    if (!service) { db.exec('ROLLBACK'); return res.status(404).json({ error: 'That service was not found.' }); }
    if (!member) { db.exec('ROLLBACK'); return res.status(404).json({ error: 'That team member was not found.' }); }
    const end_min = start_min + service.duration_minutes;
    const hours = db.prepare('SELECT * FROM working_hours WHERE staff_id = ? AND weekday = ?')
      .get(input.staffId, weekdayOf(input.date));
    if (!hours || start_min < hours.start_min || end_min > hours.end_min) {
      db.exec('ROLLBACK');
      return res.status(400).json({ error: `${member.name} is not available at that time. Please choose another slot.` });
    }
    if (input.date < localDateString() ||
        (input.date === localDateString() && start_min <= new Date().getHours() * 60 + new Date().getMinutes())) {
      db.exec('ROLLBACK');
      return res.status(400).json({ error: 'That time has already passed. Please choose a future slot.' });
    }
    const existing = db.prepare('SELECT * FROM bookings WHERE staff_id = ? AND date = ?').all(input.staffId, input.date);
    if (findConflict({ start_min, end_min, bookings: existing })) {
      db.exec('ROLLBACK');
      return res.status(409).json({ error: 'That slot has just been taken. Please choose another time.' });
    }
    const enquiryId = Number(db.prepare(`INSERT INTO enquiries
      (reference, name, email, phone, service_id, staff_id, message, status, source, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'booked', 'booking-page', ?, ?)`)
      .run(reference('ENQ'), name, email, phone, input.serviceId, input.staffId, message, nowIso(), nowIso()).lastInsertRowid);
    const bookingRef = reference('BKG');
    const bookingId = Number(db.prepare(`INSERT INTO bookings
      (reference, enquiry_id, service_id, staff_id, customer_name, customer_email, customer_phone, date, start_min, end_min, status, notes, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'confirmed', ?, ?)`)
      .run(bookingRef, enquiryId, input.serviceId, input.staffId, name, email, phone, input.date, start_min, end_min, message, nowIso()).lastInsertRowid);
    notify('booking', 'New booking confirmed',
      `${name} booked ${service.name} with ${member.name} on ${input.date} at ${minutesToTime(start_min)}. (Simulated notification, no email sent.)`);
    logActivity('public', 'booking.created', 'booking', bookingId, `${bookingRef}: ${service.name} with ${member.name}, ${input.date} ${minutesToTime(start_min)}`);
    db.exec('COMMIT');
    res.status(201).json({
      booking: bookingOut(db.prepare('SELECT * FROM bookings WHERE id = ?').get(bookingId)),
      service: serviceOut(service), staff: { id: member.id, name: member.name }
    });
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch { /* already closed */ }
    res.status(500).json({ error: 'The booking could not be completed. Please try again.' });
  }
});

app.post('/api/public/enquiries', rateLimit(20, 10 * 60_000), (req, res) => {
  const input = { ...req.body, serviceId: req.body?.serviceId == null ? null : Number(req.body.serviceId) };
  const check = validateEnquiryInput(input);
  if (!check.ok) return res.status(400).json({ error: check.errors[0], errors: check.errors });
  if (input.serviceId != null && !db.prepare('SELECT id FROM services WHERE id = ? AND active = 1').get(input.serviceId)) {
    return res.status(404).json({ error: 'That service was not found.' });
  }
  const { name, email, phone, message } = check.value;
  const ref = reference('ENQ');
  const id = Number(db.prepare(`INSERT INTO enquiries
    (reference, name, email, phone, service_id, staff_id, message, status, source, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, NULL, ?, 'new', 'enquiry-form', ?, ?)`)
    .run(ref, name, email, phone, input.serviceId, message, nowIso(), nowIso()).lastInsertRowid);
  notify('enquiry', 'New enquiry received', `${name} sent an enquiry (${ref}). (Simulated notification, no email sent.)`);
  logActivity('public', 'enquiry.created', 'enquiry', id, `${ref} from ${name}`);
  res.status(201).json({ enquiry: db.prepare('SELECT * FROM enquiries WHERE id = ?').get(id) });
});

// ---- Signed-in operations surface ----
app.use('/api/admin', requireAuth);

app.get('/api/admin/dashboard', (_req, res) => {
  const today = localDateString();
  const inSeven = localDateString(new Date(Date.now() + 7 * 864e5));
  const enquiries = db.prepare('SELECT status FROM enquiries').all();
  const upcoming = db.prepare(`SELECT b.*, s.name AS service_name, st.name AS staff_name
    FROM bookings b JOIN services s ON s.id = b.service_id JOIN staff st ON st.id = b.staff_id
    WHERE b.date >= ? AND b.date <= ? AND b.status = 'confirmed'
    ORDER BY b.date, b.start_min LIMIT 8`).all(today, inSeven).map(bookingOut);
  res.json({
    metrics: {
      todayBookings: db.prepare("SELECT COUNT(*) AS n FROM bookings WHERE date = ? AND status != 'cancelled'").get(today).n,
      newEnquiries: enquiries.filter(e => e.status === 'new').length,
      totalEnquiries: enquiries.length,
      conversionRate: conversionRate(enquiries),
      upcomingBookings: db.prepare("SELECT COUNT(*) AS n FROM bookings WHERE date >= ? AND date <= ? AND status = 'confirmed'").get(today, inSeven).n,
      unreadNotifications: db.prepare('SELECT COUNT(*) AS n FROM notifications WHERE is_read = 0').get().n
    },
    pipelineCounts: Object.fromEntries(PIPELINE_STAGES.map(stage =>
      [stage, enquiries.filter(e => e.status === stage).length])),
    upcoming,
    recentActivity: db.prepare('SELECT * FROM activity_log ORDER BY id DESC LIMIT 8').all()
  });
});

app.get('/api/admin/enquiries', (req, res) => {
  const search = String(req.query.search || '').trim().toLowerCase();
  const status = String(req.query.status || '').trim();
  let rows = db.prepare(`SELECT e.*, s.name AS service_name, st.name AS staff_name
    FROM enquiries e LEFT JOIN services s ON s.id = e.service_id
    LEFT JOIN staff st ON st.id = e.staff_id ORDER BY e.created_at DESC, e.id DESC`).all();
  if (status && PIPELINE_STAGES.includes(status)) rows = rows.filter(r => r.status === status);
  if (search) {
    rows = rows.filter(r => [r.name, r.email, r.reference, r.message, r.service_name || '']
      .join(' ').toLowerCase().includes(search));
  }
  res.json({ enquiries: rows });
});

app.patch('/api/admin/enquiries/:id/status', (req, res) => {
  if (!canOperatePipeline(req.user.role)) return res.status(403).json({ error: 'Your role cannot move enquiries.' });
  const enquiry = db.prepare('SELECT * FROM enquiries WHERE id = ?').get(Number(req.params.id));
  if (!enquiry) return res.status(404).json({ error: 'That enquiry was not found.' });
  const to = String(req.body?.status || '');
  const check = validateTransition(enquiry.status, to);
  if (!check.ok) return res.status(400).json({ error: check.error });
  db.prepare('UPDATE enquiries SET status = ?, updated_at = ? WHERE id = ?').run(to, nowIso(), enquiry.id);
  logActivity(req.user.email, 'enquiry.status', 'enquiry', enquiry.id, `${enquiry.reference}: ${enquiry.status} to ${to}`);
  res.json({ enquiry: db.prepare('SELECT * FROM enquiries WHERE id = ?').get(enquiry.id) });
});

app.delete('/api/admin/enquiries/:id', (req, res) => {
  if (!canDelete(req.user.role)) return res.status(403).json({ error: 'Only an admin can delete enquiries.' });
  const enquiry = db.prepare('SELECT * FROM enquiries WHERE id = ?').get(Number(req.params.id));
  if (!enquiry) return res.status(404).json({ error: 'That enquiry was not found.' });
  db.prepare('DELETE FROM enquiries WHERE id = ?').run(enquiry.id);
  logActivity(req.user.email, 'enquiry.deleted', 'enquiry', enquiry.id, enquiry.reference);
  res.json({ ok: true });
});

app.get('/api/admin/bookings', (req, res) => {
  const date = String(req.query.date || '');
  const base = `SELECT b.*, s.name AS service_name, st.name AS staff_name
    FROM bookings b JOIN services s ON s.id = b.service_id JOIN staff st ON st.id = b.staff_id`;
  const rows = isValidDateString(date)
    ? db.prepare(`${base} WHERE b.date = ? ORDER BY b.start_min`).all(date)
    : db.prepare(`${base} ORDER BY b.date DESC, b.start_min LIMIT 100`).all();
  res.json({ bookings: rows.map(bookingOut) });
});

app.patch('/api/admin/bookings/:id/status', (req, res) => {
  const booking = db.prepare('SELECT * FROM bookings WHERE id = ?').get(Number(req.params.id));
  if (!booking) return res.status(404).json({ error: 'That booking was not found.' });
  const to = String(req.body?.status || '');
  if (!['confirmed', 'completed', 'cancelled'].includes(to)) {
    return res.status(400).json({ error: 'Booking status must be confirmed, completed or cancelled.' });
  }
  if (booking.status === 'cancelled' && to !== 'cancelled') {
    return res.status(400).json({ error: 'A cancelled booking cannot be reopened. Create a new booking instead.' });
  }
  db.prepare('UPDATE bookings SET status = ? WHERE id = ?').run(to, booking.id);
  if (booking.enquiry_id && to === 'completed') {
    db.prepare("UPDATE enquiries SET status = 'completed', updated_at = ? WHERE id = ? AND status = 'booked'")
      .run(nowIso(), booking.enquiry_id);
  }
  logActivity(req.user.email, 'booking.status', 'booking', booking.id, `${booking.reference}: ${booking.status} to ${to}`);
  res.json({ booking: bookingOut(db.prepare('SELECT * FROM bookings WHERE id = ?').get(booking.id)) });
});

app.delete('/api/admin/bookings/:id', (req, res) => {
  if (!canDelete(req.user.role)) return res.status(403).json({ error: 'Only an admin can delete bookings.' });
  const booking = db.prepare('SELECT * FROM bookings WHERE id = ?').get(Number(req.params.id));
  if (!booking) return res.status(404).json({ error: 'That booking was not found.' });
  db.prepare('DELETE FROM bookings WHERE id = ?').run(booking.id);
  logActivity(req.user.email, 'booking.deleted', 'booking', booking.id, booking.reference);
  res.json({ ok: true });
});

// Services and staff management: admin only, staff get a clear 403.
app.get('/api/admin/services', (_req, res) => {
  res.json({ services: db.prepare('SELECT * FROM services ORDER BY id').all().map(serviceOut) });
});
function readServiceInput(body = {}) {
  const name = String(body.name || '').trim();
  const description = String(body.description || '').trim();
  const duration = Number(body.duration_minutes);
  const price = Number(body.price_cents ?? 0);
  if (name.length < 2 || name.length > 80) return { error: 'Enter a service name (2 to 80 characters).' };
  if (description.length > 300) return { error: 'Description is too long (300 characters maximum).' };
  if (!Number.isInteger(duration) || duration < 10 || duration > 480) return { error: 'Duration must be between 10 and 480 minutes.' };
  if (!Number.isInteger(price) || price < 0 || price > 10000000) return { error: 'Enter a valid price.' };
  return { value: { name, description, duration, price, active: body.active === false ? 0 : 1 } };
}
app.post('/api/admin/services', requireAdmin, (req, res) => {
  const { error, value } = readServiceInput(req.body);
  if (error) return res.status(400).json({ error });
  const id = Number(db.prepare('INSERT INTO services (name, description, duration_minutes, price_cents, active, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(value.name, value.description, value.duration, value.price, value.active, nowIso()).lastInsertRowid);
  logActivity(req.user.email, 'service.created', 'service', id, value.name);
  res.status(201).json({ service: serviceOut(db.prepare('SELECT * FROM services WHERE id = ?').get(id)) });
});
app.patch('/api/admin/services/:id', requireAdmin, (req, res) => {
  const existing = db.prepare('SELECT * FROM services WHERE id = ?').get(Number(req.params.id));
  if (!existing) return res.status(404).json({ error: 'That service was not found.' });
  const merged = {
    name: req.body?.name ?? existing.name,
    description: req.body?.description ?? existing.description,
    duration_minutes: req.body?.duration_minutes ?? existing.duration_minutes,
    price_cents: req.body?.price_cents ?? existing.price_cents,
    active: req.body?.active ?? Boolean(existing.active)
  };
  const { error, value } = readServiceInput(merged);
  if (error) return res.status(400).json({ error });
  db.prepare('UPDATE services SET name = ?, description = ?, duration_minutes = ?, price_cents = ?, active = ? WHERE id = ?')
    .run(value.name, value.description, value.duration, value.price, value.active, existing.id);
  logActivity(req.user.email, 'service.updated', 'service', existing.id,
    `${value.name}${value.active ? '' : ' (deactivated)'}`);
  res.json({ service: serviceOut(db.prepare('SELECT * FROM services WHERE id = ?').get(existing.id)) });
});

app.get('/api/admin/staff', (_req, res) => {
  res.json({ staff: db.prepare('SELECT * FROM staff ORDER BY id').all().map(staffOut) });
});
function readStaffInput(body = {}) {
  const name = String(body.name || '').trim();
  const roleTitle = String(body.role_title || '').trim();
  const email = String(body.email || '').trim().toLowerCase();
  if (name.length < 2 || name.length > 80) return { error: 'Enter a staff name (2 to 80 characters).' };
  if (roleTitle.length > 80) return { error: 'Role title is too long.' };
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return { error: 'Enter a valid staff email, or leave it blank.' };
  let hours = null;
  if (body.working_hours != null) {
    if (!Array.isArray(body.working_hours)) return { error: 'Working hours must be a list.' };
    hours = [];
    for (const h of body.working_hours) {
      const weekday = Number(h.weekday);
      const start = timeToMinutes(h.start);
      const end = timeToMinutes(h.end);
      if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6 || start === null || end === null || end <= start) {
        return { error: 'Each working day needs a valid start before its end.' };
      }
      hours.push({ weekday, start_min: start, end_min: end });
    }
  }
  return { value: { name, roleTitle, email, active: body.active === false ? 0 : 1, hours } };
}
function replaceHours(staffId, hours) {
  if (!hours) return;
  db.prepare('DELETE FROM working_hours WHERE staff_id = ?').run(staffId);
  const insert = db.prepare('INSERT INTO working_hours (staff_id, weekday, start_min, end_min) VALUES (?, ?, ?, ?)');
  for (const h of hours) insert.run(staffId, h.weekday, h.start_min, h.end_min);
}
app.post('/api/admin/staff', requireAdmin, (req, res) => {
  const { error, value } = readStaffInput(req.body);
  if (error) return res.status(400).json({ error });
  const id = Number(db.prepare('INSERT INTO staff (name, role_title, email, active, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(value.name, value.roleTitle, value.email, value.active, nowIso()).lastInsertRowid);
  replaceHours(id, value.hours || [1, 2, 3, 4, 5].map(weekday => ({ weekday, start_min: 9 * 60, end_min: 17 * 60 })));
  logActivity(req.user.email, 'staff.created', 'staff', id, value.name);
  res.status(201).json({ staff: staffOut(db.prepare('SELECT * FROM staff WHERE id = ?').get(id)) });
});
app.patch('/api/admin/staff/:id', requireAdmin, (req, res) => {
  const existing = db.prepare('SELECT * FROM staff WHERE id = ?').get(Number(req.params.id));
  if (!existing) return res.status(404).json({ error: 'That team member was not found.' });
  const merged = {
    name: req.body?.name ?? existing.name,
    role_title: req.body?.role_title ?? existing.role_title,
    email: req.body?.email ?? existing.email,
    active: req.body?.active ?? Boolean(existing.active),
    working_hours: req.body?.working_hours
  };
  const { error, value } = readStaffInput(merged);
  if (error) return res.status(400).json({ error });
  db.prepare('UPDATE staff SET name = ?, role_title = ?, email = ?, active = ? WHERE id = ?')
    .run(value.name, value.roleTitle, value.email, value.active, existing.id);
  replaceHours(existing.id, value.hours);
  logActivity(req.user.email, 'staff.updated', 'staff', existing.id,
    `${value.name}${value.active ? '' : ' (deactivated)'}`);
  res.json({ staff: staffOut(db.prepare('SELECT * FROM staff WHERE id = ?').get(existing.id)) });
});

app.get('/api/admin/notifications', (_req, res) => {
  res.json({
    simulated: true,
    notifications: db.prepare('SELECT * FROM notifications ORDER BY id DESC LIMIT 50').all()
  });
});
app.patch('/api/admin/notifications/:id/read', (req, res) => {
  const row = db.prepare('SELECT * FROM notifications WHERE id = ?').get(Number(req.params.id));
  if (!row) return res.status(404).json({ error: 'That notification was not found.' });
  db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ?').run(row.id);
  res.json({ ok: true });
});
app.post('/api/admin/notifications/read-all', (_req, res) => {
  db.prepare('UPDATE notifications SET is_read = 1 WHERE is_read = 0').run();
  res.json({ ok: true });
});

app.get('/api/admin/activity', (_req, res) => {
  res.json({ activity: db.prepare('SELECT * FROM activity_log ORDER BY id DESC LIMIT 100').all() });
});

app.use('/api', (_req, res) => res.status(404).json({ error: 'That API route was not found.' }));
app.use((err, _req, res, _next) => {
  if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'The request was not valid JSON.' });
  if (err?.type === 'entity.too.large') return res.status(413).json({ error: 'That request was too large.' });
  res.status(500).json({ error: 'Something went wrong. Please try again.' });
});
const dist = path.join(root, 'client', 'dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get('*', (req, res, next) => req.path.startsWith('/api/') ? next() : res.sendFile(path.join(dist, 'index.html')));
}

const port = process.env.PORT || 4000;
if (process.env.NODE_ENV !== 'test') {
  app.listen(port, () => console.log(`Booking and Enquiry Operations Platform running on http://localhost:${port}`));
}
export default app;
