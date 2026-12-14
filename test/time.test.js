'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { nowEastern, eventWindow, votingState, formatTime, addMinutes } = require('../src/time');
const { html, raw } = require('../src/html');
const { crc32 } = require('../src/zip');

const ev = (o = {}) => ({ event_date: '2026-12-13', start_time: '18:00', end_time: '21:00', grace_minutes: 15, voting_override: 'auto', ...o });

test('nowEastern converts UTC to Eastern, including DST', () => {
  assert.strictEqual(nowEastern(new Date('2026-12-13T23:30:00Z')), '2026-12-13T18:30'); // EST, UTC-5
  assert.strictEqual(nowEastern(new Date('2026-07-04T23:30:00Z')), '2026-07-04T19:30'); // EDT, UTC-4
  assert.strictEqual(nowEastern(new Date('2026-12-14T03:30:00Z')), '2026-12-13T22:30');
});

test('voting window respects start, end and grace', () => {
  const e = ev();
  assert.strictEqual(votingState(e, '2026-12-13T17:59'), 'before');
  assert.strictEqual(votingState(e, '2026-12-13T18:00'), 'open');
  assert.strictEqual(votingState(e, '2026-12-13T21:14'), 'open');
  assert.strictEqual(votingState(e, '2026-12-13T21:15'), 'after');
});

test('event ending after midnight', () => {
  const e = ev({ start_time: '21:00', end_time: '00:30', grace_minutes: 0 });
  assert.deepStrictEqual(eventWindow(e), { start: '2026-12-13T21:00', end: '2026-12-14T00:30', close: '2026-12-14T00:30' });
  assert.strictEqual(votingState(e, '2026-12-14T00:10'), 'open');
});

test('overrides', () => {
  assert.strictEqual(votingState(ev({ voting_override: 'open' }), '2026-12-01T10:00'), 'open');
  assert.strictEqual(votingState(ev({ voting_override: 'closed' }), '2026-12-13T19:00'), 'after');
  assert.strictEqual(votingState(ev({ voting_override: 'closed' }), '2026-12-12T19:00'), 'before');
});

test('formatting helpers', () => {
  assert.strictEqual(formatTime('18:00'), '6 PM');
  assert.strictEqual(formatTime('00:30'), '12:30 AM');
  assert.strictEqual(formatTime('12:05'), '12:05 PM');
  assert.strictEqual(addMinutes('2026-12-31T23:50', 15), '2027-01-01T00:05');
});

test('html escapes interpolations but not nested templates or raw', () => {
  const name = '<script>alert("x")</script> & co';
  const out = String(html`<p title="${name}">${name}${html`<b>${'<i>'}</b>`}${raw('<hr>')}</p>`);
  assert.ok(!out.includes('<script>'));
  assert.ok(out.includes('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; co'));
  assert.ok(out.includes('<b>&lt;i&gt;</b><hr>'));
});

test('crc32 matches known value', () => {
  assert.strictEqual(crc32(Buffer.from('123456789')), 0xcbf43926);
});
