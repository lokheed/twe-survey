'use strict';
// All event times are entered and stored as Eastern wall-clock strings
// ("YYYY-MM-DD" + "HH:MM"). We compare them to "now" expressed the same way,
// so DST is handled by Intl and no UTC conversion is needed.

const TZ = 'America/New_York';

const fmt = new Intl.DateTimeFormat('en-US', {
  timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

/** Current Eastern wall-clock time as "YYYY-MM-DDTHH:MM". */
function nowEastern(date = new Date()) {
  const p = Object.fromEntries(fmt.formatToParts(date).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

/** Add minutes to a naive "YYYY-MM-DDTHH:MM" string. */
function addMinutes(local, minutes) {
  const [d, t] = local.split('T');
  const [y, mo, da] = d.split('-').map(Number);
  const [h, mi] = t.split(':').map(Number);
  const ms = Date.UTC(y, mo - 1, da, h, mi) + minutes * 60000;
  return new Date(ms).toISOString().slice(0, 16);
}

/** Start, end, and voting-close timestamps for an event (naive Eastern strings). */
function eventWindow(ev) {
  const start = `${ev.event_date}T${ev.start_time}`;
  let end = `${ev.event_date}T${ev.end_time}`;
  if (end <= start) end = addMinutes(end, 24 * 60); // ends after midnight
  const close = addMinutes(end, ev.grace_minutes || 0);
  return { start, end, close };
}

/**
 * Voting state for an event: 'before' | 'open' | 'after'.
 * Admin override 'open'/'closed' wins over the schedule.
 */
function votingState(ev, now = nowEastern()) {
  if (ev.voting_override === 'open') return 'open';
  const w = eventWindow(ev);
  if (ev.voting_override === 'closed') return now < w.start ? 'before' : 'after';
  if (now < w.start) return 'before';
  if (now < w.close) return 'open';
  return 'after';
}

function formatTime(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  const suffix = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return m === 0 ? `${h12} ${suffix}` : `${h12}:${String(m).padStart(2, '0')} ${suffix}`;
}

function formatDate(ymd, opts = { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }) {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString('en-US', { ...opts, timeZone: 'UTC' });
}

/** "Sat, Dec 13 · 6 PM – 9 PM" */
function formatEventWhen(ev, long = false) {
  const date = formatDate(ev.event_date, long
    ? { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }
    : { weekday: 'short', month: 'short', day: 'numeric' });
  return `${date} · ${formatTime(ev.start_time)} – ${formatTime(ev.end_time)}`;
}

/** Format a naive local "YYYY-MM-DDTHH:MM" as "6:15 PM". */
function formatLocalTime(local) {
  return formatTime(local.split('T')[1]);
}

module.exports = { TZ, nowEastern, addMinutes, eventWindow, votingState, formatTime, formatDate, formatEventWhen, formatLocalTime };
