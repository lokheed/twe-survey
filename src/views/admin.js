'use strict';
const { html, raw } = require('../html');
const { adminPage } = require('./layout');
const { formatEventWhen, formatDate, formatTime, formatLocalTime, eventWindow } = require('../time');
const { QUESTION_KEYS, QUESTION_NAMES } = require('../db');

const STATE_CHIP = {
  before: { label: 'Upcoming', cls: 'chip--upcoming' },
  open: { label: 'Voting open', cls: 'chip--live' },
  after: { label: 'Closed', cls: 'chip--closed' },
};

function chip(state) {
  const c = STATE_CHIP[state];
  return html`<span class="chip ${c.cls}">${c.label}</span>`;
}

function flash(msg) {
  if (!msg) return '';
  return html`<p class="flash ${msg.type === 'error' ? 'flash--error' : ''}" role="status">${msg.text}</p>`;
}

const fmt2 = (x) => (x == null ? '–' : x.toFixed(2));

// ---------------------------------------------------------------- login
function loginPage({ error, next }) {
  return adminPage({
    title: 'Sign in',
    bare: true,
    bodyClass: 'admin--login',
    body: html`<div class="login">
      <img src="/img/twe-logo-white.png" alt="Theater West End" width="300" height="67">
      <h1>Wine Walk Poll</h1>
      <form method="post" action="/admin/login" class="card">
        ${error ? html`<p class="flash flash--error" role="alert">${error}</p>` : ''}
        <input type="hidden" name="next" value="${next || '/admin'}">
        <label class="field"><span>Admin password</span>
          <input type="password" name="password" autocomplete="current-password" required autofocus></label>
        <button class="btn btn--primary btn--block" type="submit">Sign in</button>
      </form>
    </div>`,
  });
}

// ---------------------------------------------------------------- events list
function eventsPage({ events, stateOf, message }) {
  return adminPage({
    title: 'Events',
    active: 'events',
    body: html`
    <div class="pagehead">
      <h1>Wine Walk events</h1>
      <a class="btn btn--primary" href="/admin/events/new">+ New event</a>
    </div>
    ${flash(message)}
    ${events.length === 0
      ? html`<div class="card empty"><p>No events yet. Create the first Wine Walk to get started.</p></div>`
      : html`<div class="card card--flush"><table class="table">
        <thead><tr><th>Event</th><th>When</th><th>Status</th><th class="num">Stops</th><th class="num">Ratings</th><th></th></tr></thead>
        <tbody>${events.map((e) => html`<tr>
          <td><a href="/admin/events/${e.id}"><strong>${e.name}</strong></a></td>
          <td>${formatEventWhen(e)}</td>
          <td>${chip(stateOf(e))}</td>
          <td class="num">${e.stop_count}</td>
          <td class="num">${e.vote_count}</td>
          <td class="actions"><a href="/admin/events/${e.id}">Set up</a> <a href="/admin/events/${e.id}/results">Results</a></td>
        </tr>`)}</tbody></table></div>`}
    `,
  });
}

// ---------------------------------------------------------------- event form
function eventFields(ev, { locked, previousEvents }) {
  const v = ev || {
    name: 'Wine Walk', event_date: '', start_time: '18:00', end_time: '21:00', grace_minutes: 15,
    ask_snacks: 1, ask_wine: 0, ask_hospitality: 0,
    label_snacks: 'How were the snacks & treats?', label_wine: 'How were the wines?', label_hospitality: 'How was the hospitality?',
    min_votes: 10, prior_weight: null, voting_override: 'auto',
  };
  const checked = (b) => (b ? raw('checked') : '');
  return html`
  <div class="grid grid--2">
    <label class="field field--wide"><span>Event name</span>
      <input name="name" value="${v.name}" required maxlength="120" placeholder="e.g. Holiday Wine Walk"></label>
    <label class="field"><span>Date</span>
      <input type="date" name="event_date" value="${v.event_date}" required></label>
    <div class="grid grid--3 field">
      <label class="field"><span>Start time</span><input type="time" name="start_time" value="${v.start_time}" required></label>
      <label class="field"><span>End time</span><input type="time" name="end_time" value="${v.end_time}" required></label>
      <label class="field"><span>Grace (min)</span><input type="number" name="grace_minutes" value="${v.grace_minutes}" min="0" max="240" required></label>
    </div>
  </div>
  <p class="hint">Times are Eastern. Voting is open from the start time until the end time plus the grace period, so late stragglers can still rate their last stop.</p>

  <h3>What should attendees rate?</h3>
  ${locked ? html`<p class="hint hint--warn">Questions are locked because ratings have already been collected. Clear the ratings (bottom of this page) to change them.</p>` : ''}
  <div class="questions">
    ${QUESTION_KEYS.map((k) => html`<div class="question-row">
      <label class="check"><input type="checkbox" name="ask_${k}" value="1" ${checked(v[`ask_${k}`])} ${locked ? raw('disabled') : ''}>
        <span>${QUESTION_NAMES[k]}</span></label>
      <input name="label_${k}" value="${v[`label_${k}`]}" maxlength="80" aria-label="${QUESTION_NAMES[k]} question wording" ${locked ? raw('disabled') : ''}>
    </div>`)}
  </div>
  <p class="hint">Each checked question shows its own 1–5 star row. A stop's rating is the average of the questions asked. Fewer questions = faster voting.</p>

  <details class="details">
    <summary>Scoring settings</summary>
    <div class="grid grid--2">
      <label class="field"><span>Minimum ratings to win</span>
        <input type="number" name="min_votes" value="${v.min_votes}" min="0" max="10000"></label>
      <label class="field"><span>Prior weight <em>(blank = automatic)</em></span>
        <input type="number" name="prior_weight" value="${v.prior_weight ?? ''}" min="0" max="10000" placeholder="auto"></label>
    </div>
    <p class="hint">Stops are ranked by a <strong>weighted average</strong>: each stop starts with a number of "phantom" ratings equal to the
      prior weight, all at the event-wide average. A stop with few ratings stays close to the average, and one with many ratings is judged on its own scores.
      So 400 ratings averaging 4.45 beats 100 ratings averaging 4.55. Automatic uses the average number of ratings per stop.</p>
  </details>

  ${previousEvents && previousEvents.length ? html`
  <label class="field"><span>Start with the stops from a previous event (optional)</span>
    <select name="copy_from"><option value="">— none —</option>
      ${previousEvents.map((p) => html`<option value="${p.id}">${p.name} · ${formatDate(p.event_date, { month: 'short', day: 'numeric', year: 'numeric' })} (${p.stop_count} stops)</option>`)}
    </select></label>` : ''}
  `;
}

function newEventPage({ previousEvents, message, values }) {
  return adminPage({
    title: 'New event',
    active: 'events',
    body: html`
    <div class="pagehead"><h1>New Wine Walk</h1></div>
    ${flash(message)}
    <form method="post" action="/admin/events" class="card">
      ${eventFields(values, { locked: false, previousEvents })}
      <div class="formactions"><a class="btn" href="/admin">Cancel</a>
        <button class="btn btn--primary" type="submit">Create event &amp; add stops</button></div>
    </form>`,
  });
}

// ---------------------------------------------------------------- event setup page
function overrideControl(ev, state) {
  const w = eventWindow(ev);
  const opts = [
    ['auto', `Automatic: open ${formatTime(ev.start_time)} – ${formatLocalTime(w.close)}${w.close.slice(0, 10) !== ev.event_date ? ' (next day)' : ''}`],
    ['open', 'Force open now'],
    ['closed', 'Force closed'],
  ];
  return html`<form method="post" action="/admin/events/${ev.id}/override" class="override">
    <span class="override__label">Voting: ${chip(state)}</span>
    <select name="voting_override" aria-label="Voting control">
      ${opts.map(([val, label]) => html`<option value="${val}" ${ev.voting_override === val ? raw('selected') : ''}>${label}</option>`)}
    </select>
    <button class="btn btn--small" type="submit">Apply</button>
  </form>`;
}

function eventEditPage({ event, stops, businesses, voteCounts, hasVotes, state, baseUrl, message }) {
  const inEvent = new Set(stops.map((s) => s.business_id));
  const available = businesses.filter((b) => !inEvent.has(b.id));
  return adminPage({
    title: event.name,
    active: 'events',
    scripts: ['/js/admin.js'],
    body: html`
    <div class="pagehead">
      <div>
        <p class="crumbs"><a href="/admin">Events</a> /</p>
        <h1>${event.name}</h1>
        <p class="sub">${formatEventWhen(event, true)}</p>
      </div>
      <div class="pagehead__actions">
        <a class="btn btn--primary" href="/admin/events/${event.id}/results">View results</a>
      </div>
    </div>
    ${flash(message)}
    <div class="card">${overrideControl(event, state)}</div>

    <section class="card">
      <div class="cardhead">
        <h2>Stops <span class="count">${stops.length}</span></h2>
        ${stops.length ? html`<div class="cardhead__actions">
          <a class="btn btn--small" href="/admin/events/${event.id}/signs" target="_blank" rel="noopener">Print table signs</a>
          <a class="btn btn--small" href="/admin/events/${event.id}/qr.zip">Download all QR codes (.zip)</a>
        </div>` : ''}
      </div>
      ${stops.length === 0 ? html`<p class="empty">No stops yet. Add the participating businesses below. Each one gets its own QR code.</p>` : html`
      <ol class="stops">
        ${stops.map((s, i) => html`<li class="stoprow">
          <img class="stoprow__qr" src="/admin/stops/${s.id}/qr.svg" alt="QR code for ${s.name}" width="88" height="88" loading="lazy">
          <div class="stoprow__info">
            <strong>${i + 1}. ${s.name}</strong>
            ${s.address ? html`<span class="muted">${s.address}</span>` : ''}
            <span class="url"><a href="${baseUrl}/v/${s.code}" target="_blank" rel="noopener">${baseUrl}/v/${s.code}</a></span>
            <span class="muted small">${voteCounts[s.id] || 0} rating${voteCounts[s.id] === 1 ? '' : 's'}</span>
          </div>
          <div class="stoprow__actions">
            <a class="btn btn--small" href="/admin/stops/${s.id}/qr.png" download>PNG</a>
            <a class="btn btn--small" href="/admin/stops/${s.id}/qr.svg?download=1" download>SVG</a>
            <a class="btn btn--small" href="/admin/events/${event.id}/signs?stop=${s.id}" target="_blank" rel="noopener">Sign</a>
            <form method="post" action="/admin/stops/${s.id}/move"><input type="hidden" name="dir" value="up">
              <button class="btn btn--small btn--icon" type="submit" title="Move up" ${i === 0 ? raw('disabled') : ''}>↑</button></form>
            <form method="post" action="/admin/stops/${s.id}/move"><input type="hidden" name="dir" value="down">
              <button class="btn btn--small btn--icon" type="submit" title="Move down" ${i === stops.length - 1 ? raw('disabled') : ''}>↓</button></form>
            <form method="post" action="/admin/stops/${s.id}/delete"
              data-confirm="${voteCounts[s.id] ? `Remove ${s.name}? Its ${voteCounts[s.id]} rating(s) will be deleted and its QR code will stop working.` : `Remove ${s.name} from this event? Its QR code will stop working.`}">
              <button class="btn btn--small btn--danger" type="submit">Remove</button></form>
          </div>
        </li>`)}
      </ol>`}

      <form method="post" action="/admin/events/${event.id}/stops" class="addstop">
        <h3>Add a stop</h3>
        <div class="grid grid--addstop">
          <label class="field"><span>Business name</span>
            <input name="name" list="biz-list" required maxlength="120" autocomplete="off" placeholder="Start typing. Past businesses will appear."></label>
          <label class="field"><span>Address <em>(optional)</em></span>
            <input name="address" maxlength="200" placeholder="e.g. 201 E 1st St"></label>
          <button class="btn btn--primary" type="submit">Add stop</button>
        </div>
        <datalist id="biz-list">${available.map((b) => html`<option value="${b.name}">${b.address}</option>`)}</datalist>
      </form>
      <details class="details">
        <summary>Add several at once</summary>
        <form method="post" action="/admin/events/${event.id}/stops/bulk">
          <label class="field"><span>One business per line. Optionally add the address after a <code>|</code></span>
            <textarea name="lines" rows="6" placeholder="Wops Hops Brewing | 419 E 1st St&#10;The Smiling Bison&#10;..."></textarea></label>
          <button class="btn" type="submit">Add all</button>
        </form>
      </details>
    </section>

    <section class="card">
      <h2>Event details</h2>
      <form method="post" action="/admin/events/${event.id}">
        ${eventFields(event, { locked: hasVotes })}
        <div class="formactions"><button class="btn btn--primary" type="submit">Save details</button></div>
      </form>
    </section>

    <section class="card card--danger">
      <h2>Danger zone</h2>
      <div class="danger-actions">
        <form method="post" action="/admin/events/${event.id}/clear-votes"
          data-confirm="Delete ALL ratings for ${event.name}? Use this after testing. This cannot be undone.">
          <button class="btn btn--danger" type="submit" ${hasVotes ? '' : raw('disabled')}>Clear all ratings</button>
        </form>
        <form method="post" action="/admin/events/${event.id}/delete"
          data-confirm="Delete ${event.name}, its stops and all ratings? This cannot be undone.">
          <button class="btn btn--danger" type="submit">Delete event</button>
        </form>
      </div>
      <p class="hint">Tip: before the event, use "Force open now" to test-scan a few QR codes, then clear the ratings and set voting back to Automatic.</p>
    </section>`,
  });
}

// ---------------------------------------------------------------- businesses
function businessesPage({ businesses, message }) {
  return adminPage({
    title: 'Businesses',
    active: 'businesses',
    scripts: ['/js/admin.js'],
    body: html`
    <div class="pagehead"><h1>Business directory</h1></div>
    <p class="sub">Businesses are saved here when you add them to an event, so you can pick them again for the next Wine Walk.</p>
    ${flash(message)}
    ${businesses.length === 0 ? html`<div class="card empty"><p>No businesses yet. They'll appear here as you add stops to events.</p></div>` : html`
    <div class="card card--flush"><table class="table">
      <thead><tr><th>Name</th><th>Address</th><th class="num">Events</th><th></th></tr></thead>
      <tbody>${businesses.map((b) => html`<tr>
        <td colspan="2">
          <form method="post" action="/admin/businesses/${b.id}" class="inline-edit">
            <input name="name" value="${b.name}" required maxlength="120" aria-label="Name">
            <input name="address" value="${b.address}" maxlength="200" aria-label="Address" placeholder="Address">
            <button class="btn btn--small" type="submit">Save</button>
          </form>
        </td>
        <td class="num">${b.stop_count}</td>
        <td class="actions">${b.stop_count === 0 ? html`<form method="post" action="/admin/businesses/${b.id}/delete" data-confirm="Delete ${b.name}?">
          <button class="btn btn--small btn--danger" type="submit">Delete</button></form>` : ''}</td>
      </tr>`)}</tbody>
    </table></div>`}`,
  });
}

// ---------------------------------------------------------------- results
function resultsBody({ event, results, state, questions, display, now }) {
  const r = results;
  const final = state === 'after';
  const top = r.winner;
  const scaleMax = 5;
  const pct = (s) => (s == null ? 0 : Math.max(2, ((s - 1) / (scaleMax - 1)) * 100));

  const banner = top
    ? html`<div class="winner ${final ? 'winner--final' : ''}">
        <p class="winner__eyebrow">${final ? '🏆 Winner' : 'Current leader'}</p>
        <p class="winner__name">${top.name}</p>
        <p class="winner__meta">Score ${fmt2(top.score)} · ${fmt2(top.average)} avg stars · ${top.votes} ratings</p>
      </div>`
    : html`<div class="winner winner--empty">
        <p class="winner__eyebrow">${final ? 'No winner' : 'Waiting for ratings'}</p>
        <p class="winner__meta">${r.totalVotes === 0
          ? 'No ratings yet.'
          : `No stop has reached the minimum of ${r.minVotes} ratings yet.`}</p>
      </div>`;

  const most = r.mostVotes
    ? html`<div class="award">
        <p class="award__eyebrow">${final ? 'Most ratings' : 'Most ratings so far'}</p>
        <p class="award__name">${r.mostVotes.name}</p>
        <p class="award__meta">${r.mostVotes.votes} ratings</p>
      </div>` : '';

  const kpis = html`<div class="kpis">
    <div class="kpi"><span class="kpi__v">${r.totalVotes}</span><span class="kpi__l">ratings</span></div>
    <div class="kpi"><span class="kpi__v">${r.devices}</span><span class="kpi__l">phones</span></div>
    <div class="kpi"><span class="kpi__v">${fmt2(r.eventAverage)}</span><span class="kpi__l">event avg ★</span></div>
    <div class="kpi"><span class="kpi__v">${r.rows.length}</span><span class="kpi__l">stops</span></div>
  </div>`;

  const showQs = questions.length > 1 && !display;
  const table = html`<table class="board">
    <thead><tr>
      <th class="rank">#</th><th>Stop</th><th class="barcol">Score</th>
      <th class="num">Avg ★</th><th class="num">Ratings</th>
      ${showQs ? questions.map((qq) => html`<th class="num">${qq.name}</th>`) : ''}
      ${display ? '' : html`<th class="num" title="Second+ rating at this stop from the same network and same device profile">Possible repeats</th>`}
    </tr></thead>
    <tbody>${r.rows.map((row) => html`<tr class="${row === top ? 'is-top' : ''} ${row.qualified ? '' : 'is-unqualified'}"
        title="${row.name}: score ${fmt2(row.score)}, ${fmt2(row.average)} avg stars from ${row.votes} ratings${row.qualified ? '' : ` (needs ${r.minVotes} to qualify)`}">
      <td class="rank">${row.qualified ? row.rank : '–'}</td>
      <td class="name">${row.name}${row.qualified || row.votes === 0 ? '' : html` <span class="tag">needs ${r.minVotes}</span>`}</td>
      <td class="barcol"><div class="barwrap"><div class="bar"><span style="--w:${pct(row.score).toFixed(1)}%"></span></div><b>${fmt2(row.score)}</b></div></td>
      <td class="num">${fmt2(row.average)}</td>
      <td class="num">${row.votes}</td>
      ${showQs ? questions.map((qq) => html`<td class="num">${fmt2(row.perQuestion[qq.key])}</td>`) : ''}
      ${display ? '' : html`<td class="num ${row.suspectCount ? 'warn' : 'muted'}">${row.suspectCount || '–'}</td>`}
    </tr>`)}</tbody>
  </table>`;

  const method = display ? '' : html`<p class="method">
    Score = weighted average: (ratings × stop avg + ${r.priorWeight} × ${fmt2(r.eventAverage)}) ÷ (ratings + ${r.priorWeight}).
    Prior weight ${r.priorWeight}${r.priorWeightIsAuto ? ' (automatic: average ratings per stop)' : ''}; minimum ${r.minVotes} ratings to win.
    Ties go to the stop with more ratings. ${r.excludeSuspects ? `${r.suspectTotal} possible repeat ratings are excluded.` : ''}
    Updated ${formatLocalTime(now)} ET.</p>`;

  return html`${kpis}<div class="awards">${banner}${most}</div>${table}${method}`;
}

function resultsPage({ event, results, state, questions, display, exclude, now }) {
  const qs = (o) => {
    const p = new URLSearchParams();
    if (o.display) p.set('display', '1');
    if (o.exclude) p.set('exclude', '1');
    const s = p.toString();
    return s ? `?${s}` : '';
  };
  const partialUrl = `/admin/events/${event.id}/results/partial${qs({ display, exclude })}`;
  const body = html`
    <div class="pagehead">
      <div>
        ${display ? '' : html`<p class="crumbs"><a href="/admin">Events</a> / <a href="/admin/events/${event.id}">${event.name}</a> /</p>`}
        <h1>${display ? html`<img src="/img/twe-logo-white.png" alt="Theater West End" class="display-logo" width="260" height="58">` : ''}${event.name} results</h1>
        <p class="sub">${formatEventWhen(event, true)} ${chip(state)}</p>
      </div>
      ${display ? html`<a class="btn btn--small display-exit" href="/admin/events/${event.id}/results${qs({ exclude })}">Exit big screen</a>` : html`<div class="pagehead__actions">
        <a class="btn" href="/admin/events/${event.id}/results${qs({ display, exclude: !exclude })}">${exclude ? 'Include' : 'Exclude'} possible repeats</a>
        <a class="btn" href="/admin/events/${event.id}/results.csv${qs({ exclude })}">Download CSV</a>
        <a class="btn btn--primary" href="/admin/events/${event.id}/results${qs({ display: true, exclude })}">Big screen</a>
      </div>`}
    </div>
    <div id="results" data-src="${partialUrl}" data-refresh="${state === 'after' ? 60 : 15}" aria-live="polite">
      ${resultsBody({ event, results, state, questions, display, now })}
    </div>`;
  return adminPage({
    title: `${event.name} results`,
    active: 'events',
    bare: display,
    bodyClass: display ? 'admin--display' : '',
    scripts: ['/js/results.js'],
    body,
  });
}

// ---------------------------------------------------------------- printable signs
function signsPage({ event, signs }) {
  return html`<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Table signs · ${event.name}</title>
<link rel="stylesheet" href="/css/base.css"><link rel="stylesheet" href="/css/signs.css"></head>
<body>
<div class="noprint toolbar">
  <p><strong>${signs.length} sign${signs.length === 1 ? '' : 's'}</strong>, one per page (US Letter). Use your browser's Print → "Save as PDF" or print directly. Turn on "Background graphics" for the dark header.</p>
  <button type="button" id="print-btn">Print</button>
</div>
${signs.map((s) => html`<section class="sign">
  <header class="sign__brand"><img src="/img/twe-logo-white.png" alt="Theater West End"><span>Wine Walk</span></header>
  <div class="sign__body">
    <p class="sign__ask">Rate this stop!</p>
    <h1 class="sign__name">${s.name}</h1>
    <div class="sign__qr">${raw(s.svg)}</div>
    <p class="sign__how">Point your phone's camera at the code</p>
    <p class="sign__sub">1 tap per question · no app · no sign-up</p>
  </div>
  <footer class="sign__foot">${formatEventWhen(event, true)} · Proceeds support Theater West End</footer>
</section>`)}
<script src="/js/signs.js"></script>
</body></html>`;
}

module.exports = {
  loginPage, eventsPage, newEventPage, eventEditPage, businessesPage, resultsPage, resultsBody, signsPage,
};
