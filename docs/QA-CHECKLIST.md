# QA Checklist: Booking and Enquiry Operations Platform

Verified locally on 2026-12-26 against the production build.

## Functional verification (end to end, real HTTP)

- [x] Homepage loads (200) with the correct title.
- [x] `GET /api/health` returns `{ ok: true, service: "booking-enquiry-platform" }`.
- [x] Security headers present: CSP, `X-Content-Type-Options: nosniff`,
      `X-Frame-Options: DENY`, referrer and permissions policies.
- [x] Admin demo login works and returns role `admin`.
- [x] Staff demo login works and returns role `staff`.
- [x] Wrong password returns `401`; unauthenticated admin access returns `401`.
- [x] Public catalogue returns 4 seeded services and 3 seeded staff.
- [x] Availability returns computed slots inside working hours, excluding
      existing bookings and past times.
- [x] Creating a booking returns `201` with a `BKG-` reference and adds a
      `booked` enquiry, a simulated notification and an activity entry.
- [x] Booking the same slot again returns `409` with a clear message
      (double-booking prevented server-side, in a transaction).
- [x] Public enquiry returns `201`, lands in the pipeline as `new`.
- [x] Pipeline move `new -> contacted` works for staff; invalid move
      `contacted -> completed` returns `400`.
- [x] Staff creating a service returns `403`; staff deleting an enquiry
      returns `403`.
- [x] Dashboard metrics, pipeline counts and upcoming bookings return
      consistent seeded numbers.
- [x] Day calendar returns the day's bookings; complete/cancel supported,
      cancelled bookings cannot be reopened.
- [x] Notifications list (simulated, labelled) and activity log return
      records for key actions.
- [x] Unknown API route returns clean `404` JSON; invalid JSON returns `400`.
- [x] Rate limiting on login, public booking and public enquiry endpoints.
- [x] Production refuses to start with the default `AUTH_SECRET`.

## Tests and build

- [x] `npm test`: 8 of 8 passing (slot generation, past-time/day-off,
      conflict detection, pipeline transitions, role permissions,
      validation/conversion, auth, full HTTP flow).
- [x] `npm run build`: production build passes.

## Accessibility (WCAG 2.2 AA target)

- [x] Page language declared; header/nav/main/footer landmarks; skip link.
- [x] Every form control has a visible label; slot and tab choices expose
      `aria-pressed`; pipeline move selects have screen-reader labels.
- [x] Status and error banners use `role="status"` / `role="alert"`;
      loading states are announced.
- [x] Pipeline bars expose progressbar values; status is text, not colour alone.
- [x] Touch targets at least 44px; visible keyboard focus outlines,
      including on the navy hero.
- [x] Measured contrast: white on coral-dark button 5.18:1, muted text on
      white 7.33:1, navy on white 13.59:1, badges 5.75:1 and 6.59:1,
      hero copy 12.07:1. All above AA for their text sizes.
- [x] Animation respects `prefers-reduced-motion`.
- [x] Responsive layout: pipeline board scrolls horizontally on small
      screens; forms stack to one column.

## Known limits

- Concept product with fictional seeded demo data; no real business data.
- Notifications are simulated in-app records; no email or SMS is sent.
- Single workspace, no payments, reminders, rescheduling or calendar sync.
- Scheduling uses server-local time; multi-timezone support would need
  UTC storage with per-business timezone rules.
- Free-tier hosting filesystem is ephemeral, so demo data resets on
  redeploy and is reseeded automatically. Use persistent storage or a
  hosted database for real use.
- No guarantee that no bug exists anywhere; the checks above are the ones
  performed and passing.
