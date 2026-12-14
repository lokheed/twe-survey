'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

// Point the app at a throwaway data dir before loading the db module.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'twe-db-test-'));
process.env.DATA_DIR = tmp;
process.env.ADMIN_PASSWORD = 'x';
const { db, q, transaction, isUniqueViolation, newStopCode } = require('../src/db');

test.after(() => {
  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const eventValues = {
  name: 'Test Walk', event_date: '2026-12-13', start_time: '18:00', end_time: '21:00', grace_minutes: 15,
  ask_snacks: 1, ask_wine: 1, ask_hospitality: 0,
  label_snacks: 'Snacks?', label_wine: 'Wine?', label_hospitality: 'Hosp?',
  min_votes: 10, prior_weight: null, voting_override: 'auto',
};

test('insert/update event with named parameters', () => {
  const id = Number(q.insertEvent.run(eventValues).lastInsertRowid);
  assert.ok(id > 0);
  q.updateEvent.run({ ...eventValues, name: 'Renamed', id });
  const ev = q.eventById.get(id);
  assert.strictEqual(ev.name, 'Renamed');
  assert.strictEqual(ev.prior_weight, null);
  assert.strictEqual(ev.ask_wine, 1);
});

test('transactions commit, roll back, and nest', () => {
  const before = q.allBusinesses.all().length;
  const addTwo = transaction(() => {
    q.insertBusiness.run('Nested A', '');
    transaction(() => q.insertBusiness.run('Nested B', ''))();
  });
  addTwo();
  assert.strictEqual(q.allBusinesses.all().length, before + 2);

  assert.throws(() => transaction(() => {
    q.insertBusiness.run('Rolled back', '');
    throw new Error('boom');
  })(), /boom/);
  assert.strictEqual(q.businessByName.get('Rolled back'), undefined);
});

test('duplicate vote for same stop+device is a unique violation', () => {
  const eventId = Number(q.insertEvent.run(eventValues).lastInsertRowid);
  const bizId = Number(q.insertBusiness.run('Vote Stop', '1 Main St').lastInsertRowid);
  const stopId = Number(q.insertStop.run(eventId, bizId, newStopCode(), 1).lastInsertRowid);
  const vote = { event_id: eventId, stop_id: stopId, device_id: 'dev-1', snacks: 5, wine: 4, hospitality: null, ip_hash: 'i', fp_hash: 'f' };
  q.insertVote.run(vote);
  let caught;
  try { q.insertVote.run(vote); } catch (e) { caught = e; }
  assert.ok(caught, 'second insert should throw');
  assert.ok(isUniqueViolation(caught));
  assert.strictEqual(q.voteCountForEvent.get(eventId).n, 1);
  assert.strictEqual(q.stopByCode.get(q.stopById.get(stopId).code).name, 'Vote Stop');
});

test('deleting an event cascades to stops and votes', () => {
  const eventId = Number(q.insertEvent.run(eventValues).lastInsertRowid);
  const bizId = Number(q.insertBusiness.run('Cascade Stop', '').lastInsertRowid);
  const stopId = Number(q.insertStop.run(eventId, bizId, newStopCode(), 1).lastInsertRowid);
  q.insertVote.run({ event_id: eventId, stop_id: stopId, device_id: 'd', snacks: 3, wine: 3, hospitality: null, ip_hash: null, fp_hash: null });
  q.deleteEvent.run(eventId);
  assert.strictEqual(q.stopById.get(stopId), undefined);
  assert.strictEqual(q.voteCountForEvent.get(eventId).n, 0);
});
