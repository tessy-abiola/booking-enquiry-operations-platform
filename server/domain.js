// Pure booking-domain logic, kept separate from HTTP and storage so the
// rules that protect a business from double-booking can be tested directly.

export const PIPELINE_STAGES = ['new', 'contacted', 'booked', 'completed', 'lost'];

export const ALLOWED_TRANSITIONS = {
  new: ['contacted', 'booked', 'lost'],
  contacted: ['booked', 'lost', 'new'],
  booked: ['completed', 'lost', 'contacted'],
  completed: [],
  lost: ['new', 'contacted']
};

export function validateTransition(from, to) {
  if (!PIPELINE_STAGES.includes(from)) return { ok: false, error: `Unknown current stage: ${from}.` };
  if (!PIPELINE_STAGES.includes(to)) return { ok: false, error: `Unknown stage: ${to}.` };
  if (from === to) return { ok: false, error: `This enquiry is already ${to}.` };
  if (!ALLOWED_TRANSITIONS[from].includes(to)) {
    return { ok: false, error: `An enquiry cannot move from ${from} to ${to}.` };
  }
  return { ok: true };
}

export const ROLES = ['admin', 'staff'];
export function canManageCatalogue(role) { return role === 'admin'; }
export function canDelete(role) { return role === 'admin'; }
export function canOperatePipeline(role) { return ROLES.includes(role); }

export function minutesToTime(minutes) {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function timeToMinutes(value) {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(value || ''));
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

export function overlaps(aStart, aEnd, bStart, bEnd) {
  return aStart < bEnd && bStart < aEnd;
}

export function isValidDateString(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return false;
  const d = new Date(`${value}T12:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

export function weekdayOf(dateString) {
  return new Date(`${dateString}T12:00:00Z`).getUTCDay();
}

export function localDateString(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Available start times for one staff member on one date.
 * workingHours: { start_min, end_min } for that weekday, or null when off.
 * bookings: existing bookings that day; cancelled ones never block a slot.
 * now: injectable clock so "today" behaviour is testable.
 */
export function generateSlots({ date, durationMinutes, workingHours, bookings = [], now = new Date(), stepMinutes = 30 }) {
  if (!workingHours || !isValidDateString(date) || !(durationMinutes > 0)) return [];
  const today = localDateString(now);
  if (date < today) return [];
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const blocking = bookings.filter(b => b.status !== 'cancelled');
  const slots = [];
  for (let start = workingHours.start_min; start + durationMinutes <= workingHours.end_min; start += stepMinutes) {
    const end = start + durationMinutes;
    if (date === today && start <= nowMinutes) continue;
    if (blocking.some(b => overlaps(start, end, b.start_min, b.end_min))) continue;
    slots.push({ start: minutesToTime(start), end: minutesToTime(end), start_min: start, end_min: end });
  }
  return slots;
}

export function findConflict({ start_min, end_min, bookings = [] }) {
  return bookings.find(b => b.status !== 'cancelled' && overlaps(start_min, end_min, b.start_min, b.end_min)) || null;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function validateBookingInput(input = {}) {
  const errors = [];
  const name = String(input.name || '').trim();
  const email = String(input.email || '').trim().toLowerCase();
  const phone = String(input.phone || '').trim();
  const message = String(input.message || '').trim();
  if (name.length < 2 || name.length > 80) errors.push('Enter your full name.');
  if (!EMAIL_RE.test(email) || email.length > 120) errors.push('Enter a valid email address.');
  if (phone && !/^[+()\-.\s\d]{7,20}$/.test(phone)) errors.push('Enter a valid phone number, or leave it blank.');
  if (message.length > 1000) errors.push('Your message is too long (1,000 characters maximum).');
  if (!Number.isInteger(input.serviceId) || input.serviceId < 1) errors.push('Choose a service.');
  if (!Number.isInteger(input.staffId) || input.staffId < 1) errors.push('Choose a team member.');
  if (!isValidDateString(input.date)) errors.push('Choose a valid date.');
  if (timeToMinutes(input.start) === null) errors.push('Choose an available time.');
  return { ok: errors.length === 0, errors, value: { name, email, phone, message } };
}

export function validateEnquiryInput(input = {}) {
  const errors = [];
  const name = String(input.name || '').trim();
  const email = String(input.email || '').trim().toLowerCase();
  const phone = String(input.phone || '').trim();
  const message = String(input.message || '').trim();
  if (name.length < 2 || name.length > 80) errors.push('Enter your full name.');
  if (!EMAIL_RE.test(email) || email.length > 120) errors.push('Enter a valid email address.');
  if (phone && !/^[+()\-.\s\d]{7,20}$/.test(phone)) errors.push('Enter a valid phone number, or leave it blank.');
  if (message.length < 5 || message.length > 1000) errors.push('Tell us briefly what you need (5 to 1,000 characters).');
  if (input.serviceId != null && (!Number.isInteger(input.serviceId) || input.serviceId < 1)) errors.push('Choose a valid service.');
  return { ok: errors.length === 0, errors, value: { name, email, phone, message } };
}

export function conversionRate(enquiries = []) {
  if (!enquiries.length) return 0;
  const converted = enquiries.filter(e => e.status === 'booked' || e.status === 'completed').length;
  return Math.round((converted / enquiries.length) * 100);
}
