'use strict';
const { html, raw } = require('../html');
const { attendeePage } = require('./layout');
const { formatTime, formatDate, formatLocalTime, eventWindow } = require('../time');

const STAR = raw('<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 2.6l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.5l-5.9 3.1 1.2-6.5L2.5 9.5l6.6-.9z"/></svg>');
const STAR_WORDS = ['', 'Not for me', 'It was OK', 'Good', 'Really good', 'Loved it!'];

function stopHeading(stop, event) {
  return html`<section class="stop">
    <p class="stop__eyebrow">${formatDate(event.event_date, { weekday: 'long', month: 'long', day: 'numeric' })}</p>
    <h1 class="stop__name">${stop.name}</h1>
    ${stop.address ? html`<p class="stop__addr">${stop.address}</p>` : ''}
  </section>`;
}

function starInput(q, selected) {
  const inputs = [];
  // Rendered 5..1 so the CSS sibling selector can fill stars "up to" the hovered/checked one
  // (container uses flex-direction: row-reverse, so they display 1..5 left to right).
  for (let n = 5; n >= 1; n--) {
    const id = `${q.key}-${n}`;
    inputs.push(html`<input type="radio" id="${id}" name="${q.key}" value="${n}" ${selected === n ? raw('checked') : ''} required>
      <label for="${id}" title="${STAR_WORDS[n]}"><span class="vh">${n} star${n > 1 ? 's' : ''}, ${STAR_WORDS[n]}</span>${STAR}</label>`);
  }
  return html`<fieldset class="q" data-q="${q.key}">
    <legend class="q__label">${q.label}</legend>
    <div class="stars">${inputs}</div>
    <p class="q__word" aria-live="polite">&nbsp;</p>
  </fieldset>`;
}

function votePage({ event, stop, questions, deviceId, error, previous }) {
  const body = html`
  ${stopHeading(stop, event)}
  <form class="vote" method="post" action="/v/${stop.code}" novalidate>
    ${error ? html`<p class="alert" role="alert">${error}</p>` : ''}
    ${questions.map((q) => starInput(q, previous ? previous[q.key] : null))}
    <input type="hidden" name="alt_did" value="">
    <input type="hidden" name="fp" value="">
    <button type="submit" class="btn-vote" data-ready-text="Submit my rating">Tap the stars to rate</button>
  </form>
  <p class="fineprint">One rating per phone for each stop. No sign-up, nothing to download.</p>`;
  return attendeePage({
    title: `Rate ${stop.name} · TWE Wine Walk`,
    body: html`<div data-did="${deviceId}" data-event="${event.id}" id="ctx" hidden></div>${body}`,
    scripts: ['/js/vote.js'],
  });
}

function progress(rated, total) {
  if (!total) return '';
  const dots = [];
  for (let i = 0; i < total; i++) dots.push(html`<span class="${i < rated ? 'on' : ''}"></span>`);
  const left = total - rated;
  return html`<div class="progress">
    <div class="progress__dots" aria-hidden="true">${dots}</div>
    <p>You've rated <strong>${rated}</strong> of <strong>${total}</strong> stops.
    ${left > 0 ? html`Scan the code at your next stop to rate it.` : html`You've rated every stop. Cheers!`}</p>
  </div>`;
}

function starsDisplay(n) {
  const out = [];
  for (let i = 1; i <= 5; i++) out.push(html`<span class="${i <= n ? 'on' : ''}">${STAR}</span>`);
  return html`<span class="stars-ro" aria-label="${n} of 5 stars">${out}</span>`;
}

function thanksPage({ event, stop, questions, vote, rated, total, already }) {
  const body = html`
  <section class="thanks">
    <div class="thanks__glass" aria-hidden="true">${raw('<svg viewBox="0 0 64 64"><path d="M20 6h24c1 9 2 21-12 26C18 27 19 15 20 6z" fill="#FFE900" stroke="#262829" stroke-width="3" stroke-linejoin="round"/><path d="M32 32v20M22 58h20" stroke="#262829" stroke-width="3" stroke-linecap="round"/></svg>')}</div>
    <h1>${already ? 'Already rated' : 'Cheers!'}</h1>
    <p class="thanks__lead">${already
      ? html`This phone has already rated <strong>${stop.name}</strong>. Thanks!`
      : html`Your rating for <strong>${stop.name}</strong> is in.`}</p>
    ${vote ? html`<ul class="myvote">${questions.map((q) => vote[q.key] ? html`<li><span>${q.name}</span>${starsDisplay(vote[q.key])}</li>` : '')}</ul>` : ''}
    ${progress(rated, total)}
  </section>
  <a class="btn-donate" href="https://tickets.theaterwestend.com/give" rel="noopener">Donate to Theater West End</a>
  <a class="btn-secondary" href="https://theaterwestend.com/" rel="noopener">See what's on stage at TWE</a>`;
  return attendeePage({ title: `Thanks! · TWE Wine Walk`, body });
}

function closedPage({ event, stop, state }) {
  const w = eventWindow(event);
  const msg = state === 'before'
    ? html`<h1>Voting opens soon</h1>
        <p class="thanks__lead">Come back on <strong>${formatDate(event.event_date, { weekday: 'long', month: 'long', day: 'numeric' })}</strong>
        at <strong>${formatTime(event.start_time)}</strong> to rate <strong>${stop.name}</strong>.</p>`
    : html`<h1>Voting has closed</h1>
        <p class="thanks__lead">Voting for this Wine Walk ended at ${formatLocalTime(w.close)}. Thank you for coming, and for supporting Theater West End!</p>`;
  return attendeePage({
    title: 'TWE Wine Walk',
    body: html`<section class="thanks">${msg}</section>
      <a class="btn-secondary" href="https://theaterwestend.com/" rel="noopener">See what's on stage at TWE</a>`,
  });
}

function notFoundPage() {
  return attendeePage({
    title: 'Not found · TWE Wine Walk',
    body: html`<section class="thanks"><h1>Hmm, we can't find that stop</h1>
      <p class="thanks__lead">Try scanning the QR code at the stop again.</p></section>`,
  });
}

function slowDownPage() {
  return attendeePage({
    title: 'Slow down · TWE Wine Walk',
    body: html`<section class="thanks"><h1>Whoa, slow down!</h1>
      <p class="thanks__lead">Too many ratings came from this network just now. Wait a minute and try again.</p></section>`,
  });
}

module.exports = { votePage, thanksPage, closedPage, notFoundPage, slowDownPage, STAR_WORDS };
