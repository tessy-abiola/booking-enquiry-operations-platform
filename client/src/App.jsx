import React, { useCallback, useEffect, useMemo, useState } from 'react';

const STAGES = ['new', 'contacted', 'booked', 'completed', 'lost'];
const STAGE_LABELS = { new: 'New', contacted: 'Contacted', booked: 'Booked', completed: 'Completed', lost: 'Lost' };
const NEXT_STAGES = {
  new: ['contacted', 'booked', 'lost'],
  contacted: ['booked', 'lost', 'new'],
  booked: ['completed', 'lost', 'contacted'],
  completed: [],
  lost: ['new', 'contacted']
};
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const money = (cents) => `£${(cents / 100).toFixed(cents % 100 ? 2 : 0)}`;
const todayPlus = (days) => {
  const d = new Date(); d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const prettyDate = (value) => {
  if (!value) return '';
  return new Date(`${value}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
};

function loadSession() {
  try {
    const raw = localStorage.getItem('booking-platform-session');
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && parsed.token && parsed.user ? parsed : null;
  } catch { return null; }
}

export default function App() {
  const [session, setSession] = useState(loadSession);
  const [view, setView] = useState('book');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const api = useCallback(async (path, options = {}) => {
    const res = await fetch(path, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...(session?.token ? { Authorization: `Bearer ${session.token}` } : {}),
        ...(options.headers || {})
      }
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Something went wrong. Please try again.');
    return data;
  }, [session]);

  const flash = (message) => { setNotice(message); setError(''); };
  const fail = (err) => { setError(err.message); setNotice(''); };

  const signOut = () => {
    localStorage.removeItem('booking-platform-session');
    setSession(null); setView('book'); flash('Signed out.');
  };

  const tabs = session
    ? [['book', 'Booking page'], ['dashboard', 'Dashboard'], ['pipeline', 'Enquiry pipeline'],
       ['calendar', 'Calendar'], ['manage', 'Services and staff'], ['activity', 'Notifications and activity']]
    : [['book', 'Booking page']];

  return (
    <div className="shell">
      <a className="skip-link" href="#main">Skip to main content</a>
      <header className="topbar">
        <div className="brand">
          <img src="/northgate-mark.svg" alt="Northgate Advisory logo" width="42" height="42" />
          <div>
            <strong>Northgate Advisory</strong>
            <span>Booking and enquiries</span>
          </div>
        </div>
        <div className="account">
          {session ? (
            <>
              <span>{session.user.name} · {session.user.role}</span>
              <button type="button" className="ghost" onClick={signOut}>Sign out</button>
            </>
          ) : <span className="demo-pill">Demo business: Northgate Advisory</span>}
        </div>
      </header>

      <nav className="tabs" aria-label="Main views">
        {tabs.map(([key, label]) => (
          <button key={key} type="button" aria-pressed={view === key}
            className={view === key ? 'tab active' : 'tab'} onClick={() => setView(key)}>
            {label}
          </button>
        ))}
      </nav>

      <main id="main" className="main">
        {notice && <p className="banner success" role="status">{notice}</p>}
        {error && <p className="banner error" role="alert">{error}</p>}

        {view === 'book' && (
          <>
            <BookingPage api={api} flash={flash} fail={fail} />
            {!session && <LoginPanel api={api} onLogin={(s) => { setSession(s); setView('dashboard'); flash(`Welcome, ${s.user.name}.`); }} fail={fail} />}
          </>
        )}
        {session && view === 'dashboard' && <Dashboard api={api} fail={fail} go={setView} />}
        {session && view === 'pipeline' && <Pipeline api={api} session={session} flash={flash} fail={fail} />}
        {session && view === 'calendar' && <Calendar api={api} flash={flash} fail={fail} />}
        {session && view === 'manage' && <Manage api={api} session={session} flash={flash} fail={fail} />}
        {session && view === 'activity' && <Activity api={api} flash={flash} fail={fail} />}
      </main>

      <footer className="footer">
        <p>Concept product built to demonstrate booking operations end to end. All businesses, people and bookings shown are fictional demo data. Notifications are simulated in-app records; no email is sent.</p>
      </footer>
    </div>
  );
}

function LoginPanel({ api, onLogin, fail }) {
  const [email, setEmail] = useState('admin@edvaron.test');
  const [password, setPassword] = useState('demo1234');
  const [busy, setBusy] = useState(false);

  const submit = async (e, overrideEmail) => {
    e?.preventDefault();
    setBusy(true);
    try {
      const data = await api('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: overrideEmail || email, password })
      });
      localStorage.setItem('booking-platform-session', JSON.stringify(data));
      onLogin(data);
    } catch (err) { fail(err); } finally { setBusy(false); }
  };

  return (
    <section className="panel login-panel" aria-labelledby="login-heading">
      <h2 id="login-heading">Team sign-in</h2>
      <p className="muted">Use a demo account to see the dashboard, pipeline and calendar. Admin can manage services and staff; staff can run the pipeline but cannot manage the catalogue or delete records.</p>
      <form onSubmit={submit} className="form-grid">
        <label>Email
          <input type="email" autoComplete="username" value={email} onChange={e => setEmail(e.target.value)} required />
        </label>
        <label>Password
          <input type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} required />
        </label>
        <div className="actions">
          <button type="submit" className="primary" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
          <button type="button" className="secondary" disabled={busy}
            onClick={(e) => { setEmail('admin@edvaron.test'); submit(e, 'admin@edvaron.test'); }}>
            Demo admin
          </button>
          <button type="button" className="secondary" disabled={busy}
            onClick={(e) => { setEmail('staff@edvaron.test'); submit(e, 'staff@edvaron.test'); }}>
            Demo staff
          </button>
        </div>
        <p className="hint">admin@edvaron.test / demo1234 · staff@edvaron.test / demo1234</p>
      </form>
    </section>
  );
}

function BookingPage({ api, flash, fail }) {
  const [services, setServices] = useState([]);
  const [staff, setStaff] = useState([]);
  const [mode, setMode] = useState('book');
  const [serviceId, setServiceId] = useState('');
  const [staffId, setStaffId] = useState('');
  const [date, setDate] = useState(todayPlus(1));
  const [slots, setSlots] = useState([]);
  const [slot, setSlot] = useState('');
  const [slotsState, setSlotsState] = useState('idle');
  const [form, setForm] = useState({ name: '', email: '', phone: '', message: '' });
  const [busy, setBusy] = useState(false);
  const [confirmation, setConfirmation] = useState(null);

  useEffect(() => {
    Promise.all([api('/api/public/services'), api('/api/public/staff')])
      .then(([s, t]) => {
        setServices(s.services); setStaff(t.staff);
        if (s.services[0]) setServiceId(String(s.services[0].id));
        if (t.staff[0]) setStaffId(String(t.staff[0].id));
      })
      .catch(fail);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (mode !== 'book' || !serviceId || !staffId || !date) return;
    setSlotsState('loading'); setSlot('');
    api(`/api/public/availability?serviceId=${serviceId}&staffId=${staffId}&date=${date}`)
      .then(data => { setSlots(data.slots); setSlotsState('ready'); })
      .catch(err => { setSlots([]); setSlotsState('error'); fail(err); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, serviceId, staffId, date]);

  const service = useMemo(() => services.find(s => String(s.id) === serviceId), [services, serviceId]);
  const member = useMemo(() => staff.find(s => String(s.id) === staffId), [staff, staffId]);
  const set = (key) => (e) => setForm(f => ({ ...f, [key]: e.target.value }));

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setConfirmation(null);
    try {
      if (mode === 'book') {
        if (!slot) throw new Error('Choose an available time slot first.');
        const data = await api('/api/public/bookings', {
          method: 'POST',
          body: JSON.stringify({ ...form, serviceId: Number(serviceId), staffId: Number(staffId), date, start: slot })
        });
        setConfirmation({
          title: 'Booking confirmed',
          body: `${data.service.name} with ${data.staff.name} on ${prettyDate(data.booking.date)} at ${data.booking.start}. Reference ${data.booking.reference}.`
        });
        flash('Booking confirmed. It now appears in the team calendar and pipeline.');
        setSlots(current => current.filter(s => s.start !== slot));
        setSlot('');
      } else {
        const data = await api('/api/public/enquiries', {
          method: 'POST',
          body: JSON.stringify({ ...form, serviceId: serviceId ? Number(serviceId) : null })
        });
        setConfirmation({
          title: 'Enquiry received',
          body: `Thank you, ${data.enquiry.name}. Your reference is ${data.enquiry.reference}. The team will follow up from the enquiry pipeline.`
        });
        flash('Enquiry received and added to the pipeline as New.');
      }
      setForm({ name: '', email: '', phone: '', message: '' });
    } catch (err) { fail(err); } finally { setBusy(false); }
  };

  return (
    <>
      <section className="hero">
        <p className="eyebrow">Northgate Advisory · London</p>
        <h1>Book an appointment with our team.</h1>
        <p className="hero-copy">Choose a service and a time that suits you. You will receive a booking reference straight away, and we will confirm by email within one working day.</p>
        <p className="hero-meta">Monday to Saturday · 9am to 6pm &nbsp;·&nbsp; 14 Northgate Street, London &nbsp;·&nbsp; hello@northgate-demo.test</p>
      </section>

      <section className="panel" aria-labelledby="booking-heading">
        <div className="panel-head">
          <h2 id="booking-heading">{mode === 'book' ? 'Book an appointment' : 'Send an enquiry'}</h2>
          <div className="segmented" role="group" aria-label="Booking or enquiry">
            <button type="button" aria-pressed={mode === 'book'} className={mode === 'book' ? 'active' : ''} onClick={() => setMode('book')}>Book a time</button>
            <button type="button" aria-pressed={mode === 'enquiry'} className={mode === 'enquiry' ? 'active' : ''} onClick={() => setMode('enquiry')}>Just ask a question</button>
          </div>
        </div>

        <form onSubmit={submit} className="form-grid">
          <label>Service
            <select value={serviceId} onChange={e => setServiceId(e.target.value)} required>
              {services.map(s => (
                <option key={s.id} value={s.id}>{s.name} · {s.duration_minutes} min · {money(s.price_cents)}</option>
              ))}
            </select>
          </label>
          {service && <p className="hint full">{service.description}</p>}

          {mode === 'book' && (
            <>
              <label>Team member
                <select value={staffId} onChange={e => setStaffId(e.target.value)} required>
                  {staff.map(s => <option key={s.id} value={s.id}>{s.name} · {s.role_title}</option>)}
                </select>
              </label>
              <label>Date
                <input type="date" value={date} min={todayPlus(0)} onChange={e => setDate(e.target.value)} required />
              </label>
              <fieldset className="full slots-field">
                <legend>Available times{member ? ` with ${member.name}` : ''} on {prettyDate(date)}</legend>
                {slotsState === 'loading' && <p role="status" className="muted">Checking availability…</p>}
                {slotsState === 'ready' && slots.length === 0 && (
                  <p className="muted">No times are available that day. Try another date or team member.</p>
                )}
                <div className="slots">
                  {slots.map(s => (
                    <button key={s.start} type="button" aria-pressed={slot === s.start}
                      className={slot === s.start ? 'slot active' : 'slot'} onClick={() => setSlot(s.start)}>
                      {s.start}
                    </button>
                  ))}
                </div>
              </fieldset>
            </>
          )}

          <label>Your name
            <input autoComplete="name" value={form.name} onChange={set('name')} required />
          </label>
          <label>Email
            <input type="email" autoComplete="email" value={form.email} onChange={set('email')} required />
          </label>
          <label>Phone <span className="optional">(optional)</span>
            <input type="tel" autoComplete="tel" value={form.phone} onChange={set('phone')} />
          </label>
          <label className="full">{mode === 'book' ? 'Anything we should know?' : 'What do you need help with?'}
            <textarea rows="3" maxLength="1000" value={form.message} onChange={set('message')} required={mode === 'enquiry'} />
          </label>
          <div className="actions full">
            <button type="submit" className="primary" disabled={busy}>
              {busy ? 'Sending…' : mode === 'book' ? 'Confirm booking' : 'Send enquiry'}
            </button>
          </div>
        </form>

        {confirmation && (
          <div className="confirmation" role="status">
            <h3>{confirmation.title}</h3>
            <p>{confirmation.body}</p>
          </div>
        )}
      </section>
    </>
  );
}

function Dashboard({ api, fail, go }) {
  const [data, setData] = useState(null);
  useEffect(() => { api('/api/admin/dashboard').then(setData).catch(fail); }, [api, fail]);
  if (!data) return <p role="status" className="muted">Loading dashboard…</p>;
  const m = data.metrics;
  const cards = [
    ['Bookings today', m.todayBookings],
    ['New enquiries', m.newEnquiries],
    ['Enquiry conversion', `${m.conversionRate}%`],
    ['Upcoming (7 days)', m.upcomingBookings],
    ['Unread notifications', m.unreadNotifications]
  ];
  const maxStage = Math.max(1, ...Object.values(data.pipelineCounts));
  return (
    <>
      <section className="metric-grid" aria-label="Key metrics">
        {cards.map(([label, value]) => (
          <article key={label} className="metric-card"><span>{label}</span><strong>{value}</strong></article>
        ))}
      </section>
      <div className="two-col">
        <section className="panel" aria-labelledby="pipeline-summary">
          <h2 id="pipeline-summary">Enquiry pipeline</h2>
          {STAGES.map(stage => (
            <div key={stage} className="bar-row">
              <span>{STAGE_LABELS[stage]}</span>
              <div className="bar" role="progressbar" aria-label={`${STAGE_LABELS[stage]} enquiries`}
                aria-valuenow={data.pipelineCounts[stage]} aria-valuemin="0" aria-valuemax={maxStage}>
                <span style={{ width: `${(data.pipelineCounts[stage] / maxStage) * 100}%` }} />
              </div>
              <strong>{data.pipelineCounts[stage]}</strong>
            </div>
          ))}
          <button type="button" className="secondary" onClick={() => go('pipeline')}>Open pipeline</button>
        </section>
        <section className="panel" aria-labelledby="upcoming-heading">
          <h2 id="upcoming-heading">Upcoming bookings</h2>
          {data.upcoming.length === 0 && <p className="muted">No confirmed bookings in the next seven days.</p>}
          <ul className="list">
            {data.upcoming.map(b => (
              <li key={b.id}>
                <strong>{b.service_name}</strong> with {b.staff_name}<br />
                <span className="muted">{prettyDate(b.date)} · {b.start}–{b.end} · {b.customer_name} · {b.reference}</span>
              </li>
            ))}
          </ul>
          <button type="button" className="secondary" onClick={() => go('calendar')}>Open calendar</button>
        </section>
      </div>
      <section className="panel" aria-labelledby="recent-activity">
        <h2 id="recent-activity">Recent activity</h2>
        <ul className="list">
          {data.recentActivity.map(a => (
            <li key={a.id}><strong>{a.action}</strong> · {a.details} <span className="muted">by {a.actor}</span></li>
          ))}
        </ul>
      </section>
    </>
  );
}

function Pipeline({ api, session, flash, fail }) {
  const [enquiries, setEnquiries] = useState([]);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [targets, setTargets] = useState({});

  const load = useCallback(() => {
    const params = new URLSearchParams();
    if (search) params.set('search', search);
    if (status) params.set('status', status);
    api(`/api/admin/enquiries?${params}`).then(d => setEnquiries(d.enquiries)).catch(fail);
  }, [api, search, status, fail]);
  useEffect(load, [load]);

  const move = async (enquiry) => {
    const to = targets[enquiry.id] || NEXT_STAGES[enquiry.status][0];
    if (!to) return;
    try {
      await api(`/api/admin/enquiries/${enquiry.id}/status`, { method: 'PATCH', body: JSON.stringify({ status: to }) });
      flash(`${enquiry.reference} moved to ${STAGE_LABELS[to]}.`);
      load();
    } catch (err) { fail(err); }
  };
  const remove = async (enquiry) => {
    try {
      await api(`/api/admin/enquiries/${enquiry.id}`, { method: 'DELETE' });
      flash(`${enquiry.reference} deleted.`);
      load();
    } catch (err) { fail(err); }
  };

  return (
    <section className="panel" aria-labelledby="pipeline-heading">
      <h2 id="pipeline-heading">Enquiry pipeline</h2>
      <p className="muted">Every enquiry from the booking page and enquiry form lands here, so nothing lives only in a chat thread.</p>
      <div className="filters">
        <label>Search
          <input type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder="Name, email, reference…" />
        </label>
        <label>Stage
          <select value={status} onChange={e => setStatus(e.target.value)}>
            <option value="">All stages</option>
            {STAGES.map(s => <option key={s} value={s}>{STAGE_LABELS[s]}</option>)}
          </select>
        </label>
      </div>
      <div className="board">
        {STAGES.map(stage => (
          <section key={stage} className="column" aria-label={`${STAGE_LABELS[stage]} enquiries`}>
            <h3>{STAGE_LABELS[stage]} <span className="count">{enquiries.filter(e => e.status === stage).length}</span></h3>
            {enquiries.filter(e => e.status === stage).map(e => (
              <article key={e.id} className="card">
                <strong>{e.name}</strong>
                <span className="muted">{e.reference} · {e.service_name || 'General enquiry'}</span>
                <span className="muted">{e.email}</span>
                {e.message && <p>{e.message}</p>}
                {NEXT_STAGES[e.status].length > 0 && (
                  <div className="card-actions">
                    <label className="sr-only" htmlFor={`move-${e.id}`}>Move {e.reference} to</label>
                    <select id={`move-${e.id}`} value={targets[e.id] || NEXT_STAGES[e.status][0]}
                      onChange={ev => setTargets(t => ({ ...t, [e.id]: ev.target.value }))}>
                      {NEXT_STAGES[e.status].map(s => <option key={s} value={s}>{STAGE_LABELS[s]}</option>)}
                    </select>
                    <button type="button" className="secondary small" onClick={() => move(e)}>Move</button>
                  </div>
                )}
                {session.user.role === 'admin' && (
                  <button type="button" className="danger-link" onClick={() => remove(e)}>Delete</button>
                )}
              </article>
            ))}
            {enquiries.filter(e => e.status === stage).length === 0 && <p className="muted empty">Nothing here.</p>}
          </section>
        ))}
      </div>
    </section>
  );
}

function Calendar({ api, flash, fail }) {
  const [date, setDate] = useState(todayPlus(0));
  const [bookings, setBookings] = useState([]);
  const load = useCallback(() => {
    api(`/api/admin/bookings?date=${date}`).then(d => setBookings(d.bookings)).catch(fail);
  }, [api, date, fail]);
  useEffect(load, [load]);

  const setStatus = async (booking, status) => {
    try {
      await api(`/api/admin/bookings/${booking.id}/status`, { method: 'PATCH', body: JSON.stringify({ status }) });
      flash(`${booking.reference} marked ${status}.`);
      load();
    } catch (err) { fail(err); }
  };

  return (
    <section className="panel" aria-labelledby="calendar-heading">
      <div className="panel-head">
        <h2 id="calendar-heading">Day calendar</h2>
        <label>Date
          <input type="date" value={date} onChange={e => setDate(e.target.value)} />
        </label>
      </div>
      <p className="muted">{prettyDate(date)} · {bookings.length} booking{bookings.length === 1 ? '' : 's'}</p>
      {bookings.length === 0 && <p className="muted">No bookings this day. Bookings made on the public page appear here immediately.</p>}
      <ul className="list bookings-list">
        {bookings.map(b => (
          <li key={b.id}>
            <div>
              <strong>{b.start}–{b.end} · {b.service_name}</strong><br />
              <span className="muted">{b.customer_name} with {b.staff_name} · {b.reference} · {b.status}</span>
            </div>
            {b.status === 'confirmed' && (
              <div className="actions">
                <button type="button" className="secondary small" onClick={() => setStatus(b, 'completed')}>Complete</button>
                <button type="button" className="ghost small" onClick={() => setStatus(b, 'cancelled')}>Cancel</button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Manage({ api, session, flash, fail }) {
  const [services, setServices] = useState([]);
  const [staff, setStaff] = useState([]);
  const [serviceForm, setServiceForm] = useState({ name: '', description: '', duration_minutes: 45, price: 75 });
  const [staffForm, setStaffForm] = useState({ name: '', role_title: '', email: '' });
  const [hours, setHours] = useState(() => [1, 2, 3, 4, 5].map(weekday => ({ weekday, start: '09:00', end: '17:00', on: true })));
  const isAdmin = session.user.role === 'admin';

  const load = useCallback(() => {
    Promise.all([api('/api/admin/services'), api('/api/admin/staff')])
      .then(([s, t]) => { setServices(s.services); setStaff(t.staff); })
      .catch(fail);
  }, [api, fail]);
  useEffect(load, [load]);

  const createService = async (e) => {
    e.preventDefault();
    try {
      await api('/api/admin/services', {
        method: 'POST',
        body: JSON.stringify({
          name: serviceForm.name, description: serviceForm.description,
          duration_minutes: Number(serviceForm.duration_minutes),
          price_cents: Math.round(Number(serviceForm.price) * 100)
        })
      });
      flash('Service created. It is now bookable on the public page.');
      setServiceForm({ name: '', description: '', duration_minutes: 45, price: 75 });
      load();
    } catch (err) { fail(err); }
  };
  const toggleService = async (service) => {
    try {
      await api(`/api/admin/services/${service.id}`, { method: 'PATCH', body: JSON.stringify({ active: !service.active }) });
      flash(`${service.name} ${service.active ? 'deactivated' : 'reactivated'}.`);
      load();
    } catch (err) { fail(err); }
  };
  const createStaff = async (e) => {
    e.preventDefault();
    try {
      await api('/api/admin/staff', {
        method: 'POST',
        body: JSON.stringify({
          ...staffForm,
          working_hours: hours.filter(h => h.on).map(({ weekday, start, end }) => ({ weekday, start, end }))
        })
      });
      flash('Team member created with their working hours.');
      setStaffForm({ name: '', role_title: '', email: '' });
      load();
    } catch (err) { fail(err); }
  };
  const toggleStaff = async (member) => {
    try {
      await api(`/api/admin/staff/${member.id}`, { method: 'PATCH', body: JSON.stringify({ active: !member.active }) });
      flash(`${member.name} ${member.active ? 'deactivated' : 'reactivated'}.`);
      load();
    } catch (err) { fail(err); }
  };

  return (
    <>
      {!isAdmin && (
        <p className="banner info" role="status">
          You are signed in as staff. You can view services and team members, run the pipeline and calendar,
          but only an admin can create, edit, deactivate or delete them.
        </p>
      )}
      <div className="two-col">
        <section className="panel" aria-labelledby="services-heading">
          <h2 id="services-heading">Services</h2>
          <ul className="list">
            {services.map(s => (
              <li key={s.id}>
                <div>
                  <strong>{s.name}</strong> <span className={s.active ? 'badge ok' : 'badge off'}>{s.active ? 'Active' : 'Inactive'}</span><br />
                  <span className="muted">{s.duration_minutes} min · {money(s.price_cents)} · {s.description}</span>
                </div>
                {isAdmin && (
                  <button type="button" className="secondary small" onClick={() => toggleService(s)}>
                    {s.active ? 'Deactivate' : 'Reactivate'}
                  </button>
                )}
              </li>
            ))}
          </ul>
          {isAdmin && (
            <form onSubmit={createService} className="form-grid">
              <h3 className="full">Add a service</h3>
              <label>Name<input value={serviceForm.name} required
                onChange={e => setServiceForm(f => ({ ...f, name: e.target.value }))} /></label>
              <label>Duration (minutes)<input type="number" min="10" max="480" value={serviceForm.duration_minutes}
                onChange={e => setServiceForm(f => ({ ...f, duration_minutes: e.target.value }))} /></label>
              <label>Price (£)<input type="number" min="0" step="0.01" value={serviceForm.price}
                onChange={e => setServiceForm(f => ({ ...f, price: e.target.value }))} /></label>
              <label className="full">Description<input value={serviceForm.description}
                onChange={e => setServiceForm(f => ({ ...f, description: e.target.value }))} /></label>
              <div className="actions full"><button type="submit" className="primary">Create service</button></div>
            </form>
          )}
        </section>

        <section className="panel" aria-labelledby="staff-heading">
          <h2 id="staff-heading">Team members</h2>
          <ul className="list">
            {staff.map(member => (
              <li key={member.id}>
                <div>
                  <strong>{member.name}</strong> <span className={member.active ? 'badge ok' : 'badge off'}>{member.active ? 'Active' : 'Inactive'}</span><br />
                  <span className="muted">{member.role_title}</span><br />
                  <span className="muted">
                    {member.working_hours.map(h => `${WEEKDAYS[h.weekday].slice(0, 3)} ${h.start}–${h.end}`).join(' · ') || 'No working hours set'}
                  </span>
                </div>
                {isAdmin && (
                  <button type="button" className="secondary small" onClick={() => toggleStaff(member)}>
                    {member.active ? 'Deactivate' : 'Reactivate'}
                  </button>
                )}
              </li>
            ))}
          </ul>
          {isAdmin && (
            <form onSubmit={createStaff} className="form-grid">
              <h3 className="full">Add a team member</h3>
              <label>Name<input value={staffForm.name} required
                onChange={e => setStaffForm(f => ({ ...f, name: e.target.value }))} /></label>
              <label>Role title<input value={staffForm.role_title}
                onChange={e => setStaffForm(f => ({ ...f, role_title: e.target.value }))} /></label>
              <label className="full">Email<input type="email" value={staffForm.email}
                onChange={e => setStaffForm(f => ({ ...f, email: e.target.value }))} /></label>
              <fieldset className="full hours-field">
                <legend>Working hours</legend>
                {hours.map((h, index) => (
                  <div key={h.weekday} className="hours-row">
                    <label className="check">
                      <input type="checkbox" checked={h.on}
                        onChange={e => setHours(current => current.map((row, i) => i === index ? { ...row, on: e.target.checked } : row))} />
                      {WEEKDAYS[h.weekday]}
                    </label>
                    <label>Start<input type="time" value={h.start} disabled={!h.on}
                      onChange={e => setHours(current => current.map((row, i) => i === index ? { ...row, start: e.target.value } : row))} /></label>
                    <label>End<input type="time" value={h.end} disabled={!h.on}
                      onChange={e => setHours(current => current.map((row, i) => i === index ? { ...row, end: e.target.value } : row))} /></label>
                  </div>
                ))}
              </fieldset>
              <div className="actions full"><button type="submit" className="primary">Create team member</button></div>
            </form>
          )}
        </section>
      </div>
    </>
  );
}

function Activity({ api, flash, fail }) {
  const [notifications, setNotifications] = useState([]);
  const [activity, setActivity] = useState([]);
  const load = useCallback(() => {
    Promise.all([api('/api/admin/notifications'), api('/api/admin/activity')])
      .then(([n, a]) => { setNotifications(n.notifications); setActivity(a.activity); })
      .catch(fail);
  }, [api, fail]);
  useEffect(load, [load]);

  const markRead = async (id) => {
    try { await api(`/api/admin/notifications/${id}/read`, { method: 'PATCH' }); load(); }
    catch (err) { fail(err); }
  };
  const markAll = async () => {
    try { await api('/api/admin/notifications/read-all', { method: 'POST' }); flash('All notifications marked read.'); load(); }
    catch (err) { fail(err); }
  };

  return (
    <div className="two-col">
      <section className="panel" aria-labelledby="notifications-heading">
        <div className="panel-head">
          <h2 id="notifications-heading">Notifications</h2>
          <button type="button" className="secondary small" onClick={markAll}>Mark all read</button>
        </div>
        <p className="muted">Simulated in-app notifications. This demo does not send real email.</p>
        <ul className="list">
          {notifications.map(n => (
            <li key={n.id} className={n.is_read ? 'read' : 'unread'}>
              <div>
                <strong>{n.title}</strong>{!n.is_read && <span className="badge ok">New</span>}<br />
                <span className="muted">{n.body}</span><br />
                <span className="muted">{new Date(n.created_at).toLocaleString('en-GB')}</span>
              </div>
              {!n.is_read && <button type="button" className="secondary small" onClick={() => markRead(n.id)}>Mark read</button>}
            </li>
          ))}
        </ul>
      </section>
      <section className="panel" aria-labelledby="activity-heading">
        <h2 id="activity-heading">Activity log</h2>
        <p className="muted">Who did what, for bookings, pipeline moves and catalogue changes.</p>
        <ul className="list">
          {activity.map(a => (
            <li key={a.id}>
              <strong>{a.action}</strong> · {a.details}<br />
              <span className="muted">{a.actor} · {new Date(a.created_at).toLocaleString('en-GB')}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
