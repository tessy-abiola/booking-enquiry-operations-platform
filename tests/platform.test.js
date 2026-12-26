import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  canDelete, canManageCatalogue, conversionRate, findConflict, generateSlots,
  localDateString, validateBookingInput, validateTransition
} from '../server/domain.js';

test('slot generation respects working hours and existing bookings', () => {
  const future = new Date(Date.now() + 7 * 864e5);
  const date = localDateString(future);
  const slots = generateSlots({
    date, durationMinutes: 45,
    workingHours: { start_min: 9 * 60, end_min: 12 * 60 },
    bookings: [
      { start_min: 10 * 60, end_min: 10 * 60 + 45, status: 'confirmed' },
      { start_min: 11 * 60 + 30, end_min: 12 * 60, status: 'cancelled' }
    ]
  });
  const starts = slots.map(s => s.start);
  assert.ok(starts.includes('09:00'));
  assert.ok(!starts.includes('09:30'), 'overlaps the 10:00 booking');
  assert.ok(!starts.includes('10:00'));
  assert.ok(!starts.includes('10:30'));
  assert.ok(starts.includes('11:00'), 'cancelled booking does not block');
  assert.ok(!starts.includes('11:30'), 'would end after closing');
});

test('slot generation excludes past times today and days off', () => {
  const now = new Date(); now.setHours(11, 15, 0, 0);
  const slots = generateSlots({
    date: localDateString(now), durationMinutes: 30,
    workingHours: { start_min: 9 * 60, end_min: 17 * 60 }, bookings: [], now
  });
  assert.ok(slots.every(s => s.start_min > 11 * 60 + 15));
  assert.equal(generateSlots({
    date: localDateString(new Date(Date.now() + 864e5)), durationMinutes: 30,
    workingHours: null, bookings: []
  }).length, 0);
});

test('double-booking conflict detection ignores cancelled bookings', () => {
  const bookings = [
    { start_min: 600, end_min: 645, status: 'confirmed' },
    { start_min: 660, end_min: 690, status: 'cancelled' }
  ];
  assert.ok(findConflict({ start_min: 630, end_min: 675, bookings }));
  assert.equal(findConflict({ start_min: 645, end_min: 690, bookings }), null);
});

test('pipeline transitions are validated', () => {
  assert.equal(validateTransition('new', 'contacted').ok, true);
  assert.equal(validateTransition('booked', 'completed').ok, true);
  assert.equal(validateTransition('completed', 'new').ok, false);
  assert.equal(validateTransition('new', 'completed').ok, false);
  assert.equal(validateTransition('new', 'new').ok, false);
  assert.equal(validateTransition('lost', 'contacted').ok, true);
});

test('role permissions separate admin from staff', () => {
  assert.equal(canManageCatalogue('admin'), true);
  assert.equal(canManageCatalogue('staff'), false);
  assert.equal(canDelete('admin'), true);
  assert.equal(canDelete('staff'), false);
});

test('booking input validation and conversion rate', () => {
  const bad = validateBookingInput({ name: 'A', email: 'nope', serviceId: 0, staffId: 1, date: '2026-02-30', start: '25:00' });
  assert.equal(bad.ok, false);
  assert.ok(bad.errors.length >= 4);
  assert.equal(conversionRate([
    { status: 'booked' }, { status: 'completed' }, { status: 'new' }, { status: 'lost' }
  ]), 50);
});

// ---- Integration: real HTTP against the seeded app ----
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'booking-platform-test-'));
process.env.DATA_DIR = dataDir;
process.env.NODE_ENV = 'test';
const { default: app } = await import('../server/index.js');
const server = app.listen(0);
await new Promise(resolve => server.once('listening', resolve));
const base = `http://127.0.0.1:${server.address().port}`;
test.after(() => { server.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

async function call(pathname, options = {}) {
  const res = await fetch(`${base}${pathname}`, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) }
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}
const login = (email, password = 'demo1234') =>
  call('/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) });

test('auth accepts demo accounts and rejects wrong passwords', async () => {
  const admin = await login('admin@edvaron.test');
  assert.equal(admin.status, 200);
  assert.equal(admin.data.user.role, 'admin');
  const staff = await login('staff@edvaron.test');
  assert.equal(staff.status, 200);
  assert.equal(staff.data.user.role, 'staff');
  assert.equal((await login('admin@edvaron.test', 'wrong')).status, 401);
  assert.equal((await call('/api/admin/dashboard')).status, 401);
});

test('booking creation, conflict block, pipeline move, staff limits and dashboard', async () => {
  const { data: servicesData } = await call('/api/public/services');
  const { data: staffData } = await call('/api/public/staff');
  const service = servicesData.services[0];
  const member = staffData.staff[0];

  // Find the next day with a free slot for this staff member.
  let chosen = null;
  for (let offset = 1; offset <= 14 && !chosen; offset++) {
    const date = localDateString(new Date(Date.now() + offset * 864e5));
    const { data } = await call(`/api/public/availability?serviceId=${service.id}&staffId=${member.id}&date=${date}`);
    if (data.slots.length) chosen = { date, slot: data.slots[0].start };
  }
  assert.ok(chosen, 'seeded staff should have availability within two weeks');

  const payload = {
    name: 'Test Customer', email: 'customer@example.test', phone: '',
    message: 'Integration test booking.', serviceId: service.id, staffId: member.id,
    date: chosen.date, start: chosen.slot
  };
  const created = await call('/api/public/bookings', { method: 'POST', body: JSON.stringify(payload) });
  assert.equal(created.status, 201);
  assert.match(created.data.booking.reference, /^BKG-/);

  const conflict = await call('/api/public/bookings', {
    method: 'POST',
    body: JSON.stringify({ ...payload, name: 'Second Customer', email: 'second@example.test' })
  });
  assert.equal(conflict.status, 409);
  assert.match(conflict.data.error, /just been taken/);

  const admin = await login('admin@edvaron.test');
  const staff = await login('staff@edvaron.test');
  const adminAuth = { Authorization: `Bearer ${admin.data.token}` };
  const staffAuth = { Authorization: `Bearer ${staff.data.token}` };

  const dashboard = await call('/api/admin/dashboard', { headers: adminAuth });
  assert.equal(dashboard.status, 200);
  assert.ok(dashboard.data.metrics.totalEnquiries >= 10);
  assert.ok(dashboard.data.metrics.conversionRate > 0);

  const enquiries = await call('/api/admin/enquiries?status=new', { headers: staffAuth });
  assert.equal(enquiries.status, 200);
  const target = enquiries.data.enquiries[0];
  assert.ok(target, 'seed should include a new enquiry');
  const moved = await call(`/api/admin/enquiries/${target.id}/status`, {
    method: 'PATCH', headers: staffAuth, body: JSON.stringify({ status: 'contacted' })
  });
  assert.equal(moved.status, 200);
  assert.equal(moved.data.enquiry.status, 'contacted');

  const invalidMove = await call(`/api/admin/enquiries/${target.id}/status`, {
    method: 'PATCH', headers: staffAuth, body: JSON.stringify({ status: 'completed' })
  });
  assert.equal(invalidMove.status, 400);

  const staffCreatesService = await call('/api/admin/services', {
    method: 'POST', headers: staffAuth,
    body: JSON.stringify({ name: 'Staff Service', duration_minutes: 30, price_cents: 100 })
  });
  assert.equal(staffCreatesService.status, 403);

  const staffDeletes = await call(`/api/admin/enquiries/${target.id}`, { method: 'DELETE', headers: staffAuth });
  assert.equal(staffDeletes.status, 403);

  const health = await call('/api/health');
  assert.deepEqual(health.data, { ok: true, service: 'booking-enquiry-platform' });
});
