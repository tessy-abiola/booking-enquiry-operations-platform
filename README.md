# Booking and Enquiry Operations Platform

Full-stack booking and enquiry operations platform for service businesses,
with real availability, server-enforced double-booking prevention, an
enquiry pipeline, admin dashboard, day calendar, role-based access and an
activity audit log. Built with React, Node.js, Express and SQLite.

Service businesses lose enquiries and double-book because bookings live in
chats, calls and spreadsheets. This platform puts the public booking page,
the enquiry pipeline and the team calendar in one system, so every enquiry
is tracked from first message to completed appointment.

> Concept product with seeded demo data. The demo business (Northgate
> Advisory), its team, customers and bookings are fictional. Notifications
> are simulated in-app records; no email is sent.

## Features

- **Public booking page**: choose a service, team member and date; available
  slots are computed from staff working hours minus existing bookings.
- **Double-booking prevention**: the conflict re-check and insert run in one
  immediate database transaction, so two people racing for the same slot
  cannot both succeed. The loser gets a clear `409` and picks another time.
- **Enquiry form**: customers who are not ready to book send an enquiry that
  lands in the pipeline as `new`.
- **Enquiry pipeline board**: new, contacted, booked, completed and lost,
  with validated stage transitions, search and stage filtering.
- **Admin dashboard**: bookings today, new enquiries, conversion rate,
  upcoming bookings, pipeline counts, recent activity.
- **Day calendar**: every booking for a chosen date, with complete/cancel.
- **Services and staff management**: create, edit and deactivate services;
  create team members with per-weekday working hours.
- **Role-based access**: admin manages the catalogue and can delete; staff
  run the pipeline and calendar but cannot manage services/staff or delete.
- **Notifications and activity log**: simulated notification records plus an
  audit trail of bookings, pipeline moves and catalogue changes.
- **Accessible, premium UI**: Edvaron navy/coral design, WCAG 2.2 AA target,
  keyboard focus states, 44px targets, reduced-motion support.

## Demo accounts

| Role  | Email              | Password |
| ----- | ------------------ | -------- |
| Admin | admin@edvaron.test | demo1234 |
| Staff | staff@edvaron.test | demo1234 |

Seed data is created on first run with dates relative to seed time, so the
dashboard, calendar and pipeline always look alive.

## Run locally

Requires Node.js 22 or newer (uses the built-in `node:sqlite`).

```bash
npm install
npm run dev        # API on :4000, Vite client on :5173
```

Production build and start:

```bash
npm run build
AUTH_SECRET=<long-random-secret> npm start
```

Tests:

```bash
npm test
```

## Architecture

- `client/` — React + Vite single-page app (booking page, dashboard,
  pipeline, calendar, management, notifications/activity).
- `server/index.js` — Express API, SQLite schema, seeding, auth (scrypt
  password hashing, HMAC-signed tokens), security headers, rate limiting.
- `server/domain.js` — pure booking rules kept separate from HTTP/storage:
  slot generation, overlap/conflict detection, pipeline transition rules,
  role permissions and input validation. This is what the unit tests target.
- `tests/platform.test.js` — 8 tests: slot generation, past-time and day-off
  handling, conflict detection, pipeline transitions, role permissions,
  validation, auth, and a full HTTP flow (book, conflict blocked, pipeline
  move, staff forbidden actions, dashboard).

Key decision: availability is never trusted from the client. The browser
shows computed slots for convenience, but the server recomputes working
hours and conflicts inside the booking transaction before inserting.

## Deployment

`render.yaml` defines a free Render web service (Node runtime, health check
at `/api/health`, generated `AUTH_SECRET`). Note the free tier sleeps when
idle and its filesystem is ephemeral, so demo data resets on redeploy;
seed data is recreated automatically. For a real business, use persistent
storage or a hosted database.

## Known limits

- Single business/workspace; no multi-tenancy yet.
- Notifications are simulated records, not real email or SMS.
- No payments, reminders, rescheduling flow or calendar sync.
- Times are handled in the server's local timezone; a multi-timezone
  business would store UTC with per-business timezone rules.

---

Built by Testimony Abiola as part of a portfolio of professional,
problem-solving frontend and backend projects.
