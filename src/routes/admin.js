'use strict';
const express = require('express');
const QRCode = require('qrcode');
const config = require('../config');
const { db, q, transaction, newStopCode, eventQuestions, QUESTION_KEYS } = require('../db');
const { votingState, nowEastern } = require('../time');
const { computeResults } = require('../scoring');
const { createZip } = require('../zip');
const sec = require('../security');
const views = require('../views/admin');

const router = express.Router();
const form = express.urlencoded({ extended: false, limit: '64kb' });
const loginLimited = sec.rateLimiter({ windowMs: 15 * 60 * 1000, max: 10 });

router.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});
router.use(sec.sameOrigin);

// ---------------------------------------------------------------- helpers
const send = (res, page) => res.send(String(page));

function flashRedirect(res, url, text, type = 'ok') {
  const sep = url.includes('?') ? '&' : '?';
  res.redirect(303, `${url}${sep}msg=${encodeURIComponent(text)}${type === 'error' ? '&err=1' : ''}`);
}

function readFlash(req) {
  if (typeof req.query.msg !== 'string') return null;
  return { text: req.query.msg.slice(0, 300), type: req.query.err ? 'error' : 'ok' };
}

function safeNext(next) {
  return typeof next === 'string' && /^\/admin(\/|$|\?)/.test(next) ? next : '/admin';
}

function intParam(v) {
  const n = Number.parseInt(v, 10);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function loadEvent(req, res) {
  const id = intParam(req.params.id);
  const event = id && q.eventById.get(id);
  if (!event) {
    res.status(404).send('Event not found');
    return null;
  }
  return event;
}

function loadStopForAdmin(req, res) {
  const id = intParam(req.params.id);
  const stop = id && q.stopById.get(id);
  if (!stop) {
    res.status(404).send('Stop not found');
    return null;
  }
  return stop;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Validate and normalize the event form. Returns { values, error }. */
function parseEventForm(body, existing, locked) {
  const clean = (s, max) => String(s ?? '').trim().slice(0, max);
  const numOr = (v, def, min, max) => {
    const n = Number.parseInt(v, 10);
    return Number.isInteger(n) ? Math.min(max, Math.max(min, n)) : def;
  };
  const values = {
    name: clean(body.name, 120),
    event_date: clean(body.event_date, 10),
    start_time: clean(body.start_time, 5),
    end_time: clean(body.end_time, 5),
    grace_minutes: numOr(body.grace_minutes, 15, 0, 240),
    min_votes: numOr(body.min_votes, 10, 0, 10000),
    prior_weight: String(body.prior_weight ?? '').trim() === '' ? null : numOr(body.prior_weight, null, 0, 10000),
    voting_override: existing ? existing.voting_override : 'auto',
  };
  for (const k of QUESTION_KEYS) {
    if (locked) {
      values[`ask_${k}`] = existing[`ask_${k}`];
      values[`label_${k}`] = existing[`label_${k}`];
    } else {
      values[`ask_${k}`] = body[`ask_${k}`] === '1' ? 1 : 0;
      values[`label_${k}`] = clean(body[`label_${k}`], 80) || (existing ? existing[`label_${k}`] : '');
    }
  }
  let error = null;
  if (!values.name) error = 'Please enter an event name.';
  else if (!DATE_RE.test(values.event_date)) error = 'Please enter a valid date.';
  else if (!TIME_RE.test(values.start_time) || !TIME_RE.test(values.end_time)) error = 'Please enter valid start and end times.';
  else if (values.start_time === values.end_time) error = 'Start and end times must differ.';
  else if (!QUESTION_KEYS.some((k) => values[`ask_${k}`])) error = 'Choose at least one thing for attendees to rate.';
  else if (QUESTION_KEYS.some((k) => values[`ask_${k}`] && !values[`label_${k}`])) error = 'Each chosen question needs wording.';
  return { values, error };
}

/** Find or create a business by name; update its address if a new one is given. */
function upsertBusiness(name, address) {
  const existing = q.businessByName.get(name);
  if (existing) {
    if (address && address !== existing.address) q.updateBusiness.run(existing.name, address, existing.id);
    return existing.id;
  }
  return q.insertBusiness.run(name, address || '').lastInsertRowid;
}

const addStopTx = transaction((eventId, name, address) => {
  const businessId = upsertBusiness(name, address);
  if (db.prepare('SELECT 1 FROM stops WHERE event_id = ? AND business_id = ?').get(eventId, businessId)) {
    return false;
  }
  q.insertStop.run(eventId, businessId, newStopCode(), q.maxSort.get(eventId).m + 1);
  return true;
});

function stopUrl(stop) {
  return `${config.baseUrl}/v/${stop.code}`;
}

const QR_OPTS = { errorCorrectionLevel: 'M', margin: 2, color: { dark: '#262829', light: '#ffffff' } };

function slug(s) {
  return String(s).toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/[\s_]+/g, '-').slice(0, 50) || 'stop';
}

function qrFileBase(event, stop, index) {
  const n = index != null ? `${String(index + 1).padStart(2, '0')}-` : '';
  return `twe-wine-walk-${event.event_date}-${n}${slug(stop.name)}`;
}

function buildResults(event, exclude) {
  const stops = q.stopsForEvent.all(event.id);
  const votes = q.votesForEvent.all(event.id);
  const questions = eventQuestions(event);
  const results = computeResults(stops, votes, {
    questionKeys: questions.map((x) => x.key),
    minVotes: event.min_votes,
    priorWeight: event.prior_weight,
    excludeSuspects: exclude,
  });
  results.devices = new Set(votes.map((v) => v.device_id)).size;
  return { results, questions };
}

// ---------------------------------------------------------------- auth
router.get('/login', (req, res) => {
  if (sec.isAdmin(req)) return res.redirect(safeNext(req.query.next));
  send(res, views.loginPage({ next: safeNext(req.query.next) }));
});

router.post('/login', form, (req, res) => {
  const next = safeNext(req.body.next);
  if (loginLimited(req.ip)) {
    return res.status(429).send(String(views.loginPage({ next, error: 'Too many attempts. Please wait 15 minutes and try again.' })));
  }
  if (!sec.verifyPassword(req.body.password)) {
    return res.status(401).send(String(views.loginPage({ next, error: 'That password is not correct.' })));
  }
  sec.createAdminSession(res, req);
  res.redirect(303, next);
});

router.post('/logout', (req, res) => {
  sec.clearAdminSession(res);
  res.redirect(303, '/admin/login');
});

router.use(sec.requireAdmin);

// ---------------------------------------------------------------- events
router.get('/', (req, res) => {
  const now = nowEastern();
  send(res, views.eventsPage({ events: q.allEvents.all(), stateOf: (e) => votingState(e, now), message: readFlash(req) }));
});

router.get('/events/new', (req, res) => {
  const previousEvents = q.allEvents.all().filter((e) => e.stop_count > 0);
  send(res, views.newEventPage({ previousEvents, message: readFlash(req) }));
});

router.post('/events', form, (req, res) => {
  const { values, error } = parseEventForm(req.body, null, false);
  if (error) {
    const previousEvents = q.allEvents.all().filter((e) => e.stop_count > 0);
    return res.status(400).send(String(views.newEventPage({ previousEvents, values, message: { type: 'error', text: error } })));
  }
  const copyFrom = intParam(req.body.copy_from);
  const id = transaction(() => {
    const newId = q.insertEvent.run(values).lastInsertRowid;
    if (copyFrom) {
      for (const s of q.stopsForEvent.all(copyFrom)) {
        q.insertStop.run(newId, s.business_id, newStopCode(), s.sort_order);
      }
    }
    return newId;
  })();
  flashRedirect(res, `/admin/events/${id}`, copyFrom
    ? 'Event created with the previous stops. Each stop has a new QR code for this event.'
    : 'Event created. Now add the stops.');
});

router.get('/events/:id', (req, res) => {
  const event = loadEvent(req, res);
  if (!event) return;
  const stops = q.stopsForEvent.all(event.id);
  const voteCounts = {};
  for (const row of db.prepare('SELECT stop_id, COUNT(*) AS n FROM votes WHERE event_id = ? GROUP BY stop_id').all(event.id)) {
    voteCounts[row.stop_id] = row.n;
  }
  send(res, views.eventEditPage({
    event, stops, voteCounts,
    businesses: q.allBusinesses.all(),
    hasVotes: q.voteCountForEvent.get(event.id).n > 0,
    state: votingState(event),
    baseUrl: config.baseUrl,
    message: readFlash(req),
  }));
});

router.post('/events/:id', form, (req, res) => {
  const event = loadEvent(req, res);
  if (!event) return;
  const locked = q.voteCountForEvent.get(event.id).n > 0;
  const { values, error } = parseEventForm(req.body, event, locked);
  if (error) return flashRedirect(res, `/admin/events/${event.id}`, error, 'error');
  q.updateEvent.run({ ...values, id: event.id });
  flashRedirect(res, `/admin/events/${event.id}`, 'Event details saved.');
});

router.post('/events/:id/override', form, (req, res) => {
  const event = loadEvent(req, res);
  if (!event) return;
  const v = req.body.voting_override;
  if (!['auto', 'open', 'closed'].includes(v)) return flashRedirect(res, `/admin/events/${event.id}`, 'Invalid choice.', 'error');
  q.setOverride.run(v, event.id);
  const text = { auto: 'Voting follows the event schedule.', open: 'Voting is open now.', closed: 'Voting is closed.' }[v];
  flashRedirect(res, `/admin/events/${event.id}`, text);
});

router.post('/events/:id/clear-votes', (req, res) => {
  const event = loadEvent(req, res);
  if (!event) return;
  const { changes } = q.deleteVotesForEvent.run(event.id);
  flashRedirect(res, `/admin/events/${event.id}`, `Deleted ${changes} rating${changes === 1 ? '' : 's'}.`);
});

router.post('/events/:id/delete', (req, res) => {
  const event = loadEvent(req, res);
  if (!event) return;
  q.deleteEvent.run(event.id);
  flashRedirect(res, '/admin', `Deleted "${event.name}".`);
});

// ---------------------------------------------------------------- stops
router.post('/events/:id/stops', form, (req, res) => {
  const event = loadEvent(req, res);
  if (!event) return;
  const name = String(req.body.name || '').trim().slice(0, 120);
  const address = String(req.body.address || '').trim().slice(0, 200);
  if (!name) return flashRedirect(res, `/admin/events/${event.id}`, 'Please enter a business name.', 'error');
  const added = addStopTx(event.id, name, address);
  flashRedirect(res, `/admin/events/${event.id}`,
    added ? `Added ${name}. Its QR code is ready.` : `${name} is already a stop in this event.`, added ? 'ok' : 'error');
});

router.post('/events/:id/stops/bulk', form, (req, res) => {
  const event = loadEvent(req, res);
  if (!event) return;
  const lines = String(req.body.lines || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, 100);
  let added = 0;
  let skipped = 0;
  transaction(() => {
    for (const line of lines) {
      const [rawName, ...rest] = line.split('|');
      const name = rawName.trim().slice(0, 120);
      if (!name) continue;
      if (addStopTx(event.id, name, rest.join('|').trim().slice(0, 200))) added++;
      else skipped++;
    }
  })();
  flashRedirect(res, `/admin/events/${event.id}`,
    `Added ${added} stop${added === 1 ? '' : 's'}${skipped ? `; skipped ${skipped} already in the event` : ''}.`);
});

router.post('/stops/:id/move', form, (req, res) => {
  const stop = loadStopForAdmin(req, res);
  if (!stop) return;
  const stops = q.stopsForEvent.all(stop.event_id);
  const i = stops.findIndex((s) => s.id === stop.id);
  const j = req.body.dir === 'up' ? i - 1 : i + 1;
  if (j >= 0 && j < stops.length) {
    [stops[i], stops[j]] = [stops[j], stops[i]];
    transaction(() => stops.forEach((s, idx) => q.setSort.run(idx + 1, s.id)))();
  }
  res.redirect(303, `/admin/events/${stop.event_id}`);
});

router.post('/stops/:id/delete', (req, res) => {
  const stop = loadStopForAdmin(req, res);
  if (!stop) return;
  q.deleteStop.run(stop.id, stop.event_id);
  flashRedirect(res, `/admin/events/${stop.event_id}`, `Removed ${stop.name}.`);
});

router.get('/stops/:id/qr.svg', async (req, res, next) => {
  try {
    const stop = loadStopForAdmin(req, res);
    if (!stop) return;
    const svg = await QRCode.toString(stopUrl(stop), { ...QR_OPTS, type: 'svg' });
    if (req.query.download) {
      const event = q.eventById.get(stop.event_id);
      res.attachment(`${qrFileBase(event, stop)}.svg`);
    }
    res.type('image/svg+xml').send(svg);
  } catch (e) { next(e); }
});

router.get('/stops/:id/qr.png', async (req, res, next) => {
  try {
    const stop = loadStopForAdmin(req, res);
    if (!stop) return;
    const event = q.eventById.get(stop.event_id);
    const png = await QRCode.toBuffer(stopUrl(stop), { ...QR_OPTS, type: 'png', width: 1200 });
    res.attachment(`${qrFileBase(event, stop)}.png`).type('image/png').send(png);
  } catch (e) { next(e); }
});

router.get('/events/:id/qr.zip', async (req, res, next) => {
  try {
    const event = loadEvent(req, res);
    if (!event) return;
    const stops = q.stopsForEvent.all(event.id);
    const files = [];
    const index = ['Stop,Business,Address,URL'];
    for (const [i, s] of stops.entries()) {
      const base = qrFileBase(event, s, i);
      files.push({ name: `png/${base}.png`, data: await QRCode.toBuffer(stopUrl(s), { ...QR_OPTS, type: 'png', width: 1200 }) });
      files.push({ name: `svg/${base}.svg`, data: Buffer.from(await QRCode.toString(stopUrl(s), { ...QR_OPTS, type: 'svg' })) });
      index.push([i + 1, s.name, s.address, stopUrl(s)].map(csvCell).join(','));
    }
    files.push({ name: 'stops.csv', data: Buffer.from(index.join('\r\n')) });
    res.attachment(`twe-wine-walk-${event.event_date}-qr-codes.zip`).type('application/zip').send(createZip(files));
  } catch (e) { next(e); }
});

router.get('/events/:id/signs', async (req, res, next) => {
  try {
    const event = loadEvent(req, res);
    if (!event) return;
    let stops = q.stopsForEvent.all(event.id);
    const only = intParam(req.query.stop);
    if (only) stops = stops.filter((s) => s.id === only);
    const signs = [];
    for (const s of stops) {
      signs.push({ name: s.name, svg: await QRCode.toString(stopUrl(s), { ...QR_OPTS, type: 'svg', margin: 1 }) });
    }
    send(res, views.signsPage({ event, signs }));
  } catch (e) { next(e); }
});

// ---------------------------------------------------------------- results
router.get('/events/:id/results', (req, res) => {
  const event = loadEvent(req, res);
  if (!event) return;
  const exclude = req.query.exclude === '1';
  const { results, questions } = buildResults(event, exclude);
  send(res, views.resultsPage({
    event, results, questions, exclude,
    display: req.query.display === '1',
    state: votingState(event),
    now: nowEastern(),
  }));
});

router.get('/events/:id/results/partial', (req, res) => {
  const event = loadEvent(req, res);
  if (!event) return;
  const { results, questions } = buildResults(event, req.query.exclude === '1');
  send(res, views.resultsBody({
    event, results, questions,
    display: req.query.display === '1',
    state: votingState(event),
    now: nowEastern(),
  }));
});

function csvCell(v) {
  if (v == null) return '';
  const s = typeof v === 'number' ? (Number.isInteger(v) ? String(v) : v.toFixed(3)) : String(v);
  // Neutralize spreadsheet formula injection, then quote.
  const safe = /^[=+\-@\t\r]/.test(s) && typeof v !== 'number' ? `'${s}` : s;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

router.get('/events/:id/results.csv', (req, res) => {
  const event = loadEvent(req, res);
  if (!event) return;
  const { results, questions } = buildResults(event, req.query.exclude === '1');
  const head = ['Rank', 'Stop', 'Address', 'Score', 'Average stars', 'Ratings', 'Qualified',
    ...questions.map((x) => `${x.name} avg`), 'Possible repeats'];
  const lines = [head.map(csvCell).join(',')];
  for (const r of results.rows) {
    lines.push([r.qualified ? r.rank : '', r.name, r.address, r.score, r.average, r.votes, r.qualified ? 'yes' : 'no',
      ...questions.map((x) => r.perQuestion[x.key]), r.suspectCount].map(csvCell).join(','));
  }
  lines.push('');
  lines.push(`${csvCell('Event average')},${csvCell(results.eventAverage)}`);
  lines.push(`${csvCell('Prior weight')},${csvCell(results.priorWeight)}`);
  lines.push(`${csvCell('Minimum ratings')},${csvCell(results.minVotes)}`);
  res.attachment(`twe-wine-walk-${event.event_date}-results.csv`).type('text/csv').send(`﻿${lines.join('\r\n')}`);
});

// ---------------------------------------------------------------- businesses
router.get('/businesses', (req, res) => {
  send(res, views.businessesPage({ businesses: q.allBusinesses.all(), message: readFlash(req) }));
});

router.post('/businesses/:id', form, (req, res) => {
  const id = intParam(req.params.id);
  const b = id && q.businessById.get(id);
  if (!b) return res.status(404).send('Not found');
  const name = String(req.body.name || '').trim().slice(0, 120);
  const address = String(req.body.address || '').trim().slice(0, 200);
  if (!name) return flashRedirect(res, '/admin/businesses', 'Name cannot be empty.', 'error');
  const clash = q.businessByName.get(name);
  if (clash && clash.id !== b.id) return flashRedirect(res, '/admin/businesses', `Another business is already named ${name}.`, 'error');
  q.updateBusiness.run(name, address, b.id);
  flashRedirect(res, '/admin/businesses', `Saved ${name}.`);
});

router.post('/businesses/:id/delete', (req, res) => {
  const id = intParam(req.params.id);
  const { changes } = id ? q.deleteBusiness.run(id, id) : { changes: 0 };
  flashRedirect(res, '/admin/businesses', changes ? 'Business deleted.' : 'That business is used by an event and cannot be deleted.', changes ? 'ok' : 'error');
});

module.exports = router;
