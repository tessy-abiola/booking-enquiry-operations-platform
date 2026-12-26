# Case Study: Booking and Enquiry Operations Platform

## The problem

Service businesses lose enquiries and double-book because bookings live in
chats, calls and spreadsheets. An enquiry that arrives after hours is
forgotten by morning. Two staff members promise the same slot to two
customers. Nobody can answer "how many enquiries did we convert this week?"
without digging through threads.

## The user

The owner or operations lead of a small service business (clinic,
consultancy, agency, studio) with a handful of staff taking appointments,
and the customers trying to book them.

## What was built

A concept product, honestly labelled, with a fictional demo business
(Northgate Advisory) seeded relative to the current date:

- A public booking page where customers pick a service, team member and a
  real available slot computed from working hours minus existing bookings.
- An enquiry form for people not ready to book, feeding the same pipeline.
- An enquiry pipeline board (new, contacted, booked, completed, lost) with
  validated transitions, search and filtering.
- An admin dashboard (today, new enquiries, conversion, upcoming), a day
  calendar, services/staff management with working-hours editing,
  role-based access (admin vs staff), simulated notifications and an
  activity audit log.

## Key decisions

1. **The server owns availability.** The client shows slots for convenience,
   but booking re-checks working hours and conflicts inside an immediate
   SQLite transaction. Two simultaneous requests for one slot produce one
   booking and one clear `409`, never two bookings.
2. **Domain rules are pure and tested.** Slot generation, overlap detection,
   pipeline transitions and role permissions live in `server/domain.js`,
   separate from HTTP and storage, with unit tests for each rule plus an
   end-to-end HTTP test of the full flow.
3. **Roles reflect real operations.** Staff run the day-to-day pipeline and
   calendar; only admins change services, staff or delete records. The API
   enforces this with `403`s, the UI explains it instead of hiding it.
4. **Honest demo boundaries.** Fictional business, seeded data, simulated
   notifications labelled as simulated. No invented clients or results.
5. **Accessibility as a requirement.** WCAG 2.2 AA target: measured contrast
   (button text 5.18:1, muted text 7.33:1), visible focus, labels on every
   control, 44px targets, skip link, aria-pressed states, live regions and
   reduced-motion support.

## Stack

React and Vite frontend; Node.js and Express API; SQLite via Node's built-in
`node:sqlite`; scrypt password hashing with HMAC-signed session tokens;
security headers and rate limiting on public endpoints; Node test runner
(8 tests); Render blueprint for free-tier deployment.

## What this proves

End-to-end transaction workflow design: availability computation, race-safe
conflict prevention, state-machine validation for the pipeline, role-based
permissions enforced server-side, audit logging, and a premium accessible
interface that a real service business could put in front of customers.

## Next steps if productised

Persistent hosted database, real email/SMS confirmations and reminders,
rescheduling, payments/deposits, multi-business tenancy, and timezone-aware
scheduling.
