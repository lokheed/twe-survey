'use strict';
const path = require('path');
const crypto = require('crypto');
// Node's built-in SQLite (node:sqlite, Node >= 22.13): no native module to compile.
const { DatabaseSync } = require('node:sqlite');
const config = require('./config');

const db = new DatabaseSync(path.join(config.DATA_DIR, 'poll.db'));
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  PRAGMA busy_timeout = 5000;
`);

/**
 * Wrap fn so it runs inside a transaction (commit on return, roll back on throw).
 * Nested calls join the outer transaction.
 */
let txDepth = 0;
function transaction(fn) {
  return (...args) => {
    if (txDepth > 0) return fn(...args);
    db.exec('BEGIN IMMEDIATE');
    txDepth++;
    try {
      const result = fn(...args);
      db.exec('COMMIT');
      return result;
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    } finally {
      txDepth--;
    }
  };
}

/** True if err is a UNIQUE / PRIMARY KEY constraint violation. */
function isUniqueViolation(err) {
  return err && (err.errcode === 2067 || err.errcode === 1555 || /UNIQUE constraint failed/.test(err.message));
}

db.exec(`
CREATE TABLE IF NOT EXISTS businesses (
  id          INTEGER PRIMARY KEY,
  name        TEXT NOT NULL,
  address     TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_businesses_name ON businesses(name COLLATE NOCASE);

CREATE TABLE IF NOT EXISTS events (
  id                 INTEGER PRIMARY KEY,
  name               TEXT NOT NULL,
  event_date         TEXT NOT NULL,              -- YYYY-MM-DD (Eastern)
  start_time         TEXT NOT NULL,              -- HH:MM 24h (Eastern)
  end_time           TEXT NOT NULL,              -- HH:MM 24h (Eastern); earlier than start = next day
  grace_minutes      INTEGER NOT NULL DEFAULT 15,
  ask_snacks         INTEGER NOT NULL DEFAULT 1,
  ask_wine           INTEGER NOT NULL DEFAULT 0,
  ask_hospitality    INTEGER NOT NULL DEFAULT 0,
  label_snacks       TEXT NOT NULL DEFAULT 'How were the snacks & treats?',
  label_wine         TEXT NOT NULL DEFAULT 'How were the wines?',
  label_hospitality  TEXT NOT NULL DEFAULT 'How was the hospitality?',
  min_votes          INTEGER NOT NULL DEFAULT 10,
  prior_weight       INTEGER,                    -- NULL = automatic (average votes per stop)
  voting_override    TEXT NOT NULL DEFAULT 'auto' CHECK (voting_override IN ('auto','open','closed')),
  created_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS stops (
  id           INTEGER PRIMARY KEY,
  event_id     INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  business_id  INTEGER NOT NULL REFERENCES businesses(id),
  code         TEXT NOT NULL UNIQUE,             -- random public id used in the QR URL
  sort_order   INTEGER NOT NULL DEFAULT 0,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (event_id, business_id)
);
CREATE INDEX IF NOT EXISTS ix_stops_event ON stops(event_id);

CREATE TABLE IF NOT EXISTS votes (
  id           INTEGER PRIMARY KEY,
  event_id     INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  stop_id      INTEGER NOT NULL REFERENCES stops(id) ON DELETE CASCADE,
  device_id    TEXT NOT NULL,
  snacks       INTEGER CHECK (snacks BETWEEN 1 AND 5),
  wine         INTEGER CHECK (wine BETWEEN 1 AND 5),
  hospitality  INTEGER CHECK (hospitality BETWEEN 1 AND 5),
  ip_hash      TEXT,
  fp_hash      TEXT,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (stop_id, device_id)
);
CREATE INDEX IF NOT EXISTS ix_votes_event ON votes(event_id);
CREATE INDEX IF NOT EXISTS ix_votes_device ON votes(event_id, device_id);
`);

// Unambiguous characters for public stop codes (no 0/O, 1/l/I).
const CODE_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
function newStopCode() {
  for (;;) {
    const bytes = crypto.randomBytes(8);
    let code = '';
    for (const b of bytes) code += CODE_ALPHABET[b % CODE_ALPHABET.length];
    if (!db.prepare('SELECT 1 FROM stops WHERE code = ?').get(code)) return code;
  }
}

const QUESTION_KEYS = ['snacks', 'wine', 'hospitality'];
const QUESTION_NAMES = { snacks: 'Snacks', wine: 'Wine', hospitality: 'Hospitality' };

/** Enabled questions for an event, in display order. */
function eventQuestions(event) {
  return QUESTION_KEYS
    .filter((k) => event[`ask_${k}`])
    .map((k) => ({ key: k, name: QUESTION_NAMES[k], label: event[`label_${k}`] }));
}

const q = {
  // businesses
  allBusinesses: db.prepare(`
    SELECT b.*, (SELECT COUNT(*) FROM stops s WHERE s.business_id = b.id) AS stop_count
    FROM businesses b ORDER BY b.name COLLATE NOCASE`),
  businessById: db.prepare('SELECT * FROM businesses WHERE id = ?'),
  businessByName: db.prepare('SELECT * FROM businesses WHERE name = ? COLLATE NOCASE'),
  insertBusiness: db.prepare('INSERT INTO businesses (name, address) VALUES (?, ?)'),
  updateBusiness: db.prepare('UPDATE businesses SET name = ?, address = ? WHERE id = ?'),
  deleteBusiness: db.prepare('DELETE FROM businesses WHERE id = ? AND NOT EXISTS (SELECT 1 FROM stops WHERE business_id = ?)'),

  // events
  allEvents: db.prepare(`
    SELECT e.*,
      (SELECT COUNT(*) FROM stops s WHERE s.event_id = e.id) AS stop_count,
      (SELECT COUNT(*) FROM votes v WHERE v.event_id = e.id) AS vote_count
    FROM events e ORDER BY e.event_date DESC, e.start_time DESC`),
  eventById: db.prepare('SELECT * FROM events WHERE id = ?'),
  insertEvent: db.prepare(`
    INSERT INTO events (name, event_date, start_time, end_time, grace_minutes,
      ask_snacks, ask_wine, ask_hospitality, label_snacks, label_wine, label_hospitality,
      min_votes, prior_weight, voting_override)
    VALUES (@name, @event_date, @start_time, @end_time, @grace_minutes,
      @ask_snacks, @ask_wine, @ask_hospitality, @label_snacks, @label_wine, @label_hospitality,
      @min_votes, @prior_weight, @voting_override)`),
  updateEvent: db.prepare(`
    UPDATE events SET name=@name, event_date=@event_date, start_time=@start_time, end_time=@end_time,
      grace_minutes=@grace_minutes, ask_snacks=@ask_snacks, ask_wine=@ask_wine, ask_hospitality=@ask_hospitality,
      label_snacks=@label_snacks, label_wine=@label_wine, label_hospitality=@label_hospitality,
      min_votes=@min_votes, prior_weight=@prior_weight, voting_override=@voting_override,
      updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
    WHERE id=@id`),
  setOverride: db.prepare(`UPDATE events SET voting_override = ?, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`),
  deleteEvent: db.prepare('DELETE FROM events WHERE id = ?'),

  // stops
  stopsForEvent: db.prepare(`
    SELECT s.*, b.name, b.address FROM stops s JOIN businesses b ON b.id = s.business_id
    WHERE s.event_id = ? ORDER BY s.sort_order, s.id`),
  stopById: db.prepare(`
    SELECT s.*, b.name, b.address FROM stops s JOIN businesses b ON b.id = s.business_id WHERE s.id = ?`),
  stopByCode: db.prepare(`
    SELECT s.*, b.name, b.address FROM stops s JOIN businesses b ON b.id = s.business_id WHERE s.code = ?`),
  insertStop: db.prepare('INSERT INTO stops (event_id, business_id, code, sort_order) VALUES (?, ?, ?, ?)'),
  maxSort: db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM stops WHERE event_id = ?'),
  setSort: db.prepare('UPDATE stops SET sort_order = ? WHERE id = ?'),
  deleteStop: db.prepare('DELETE FROM stops WHERE id = ? AND event_id = ?'),

  // votes
  votesForEvent: db.prepare('SELECT * FROM votes WHERE event_id = ?'),
  voteCountForEvent: db.prepare('SELECT COUNT(*) AS n, COUNT(DISTINCT device_id) AS devices FROM votes WHERE event_id = ?'),
  voteForStopDevice: db.prepare('SELECT * FROM votes WHERE stop_id = ? AND device_id = ?'),
  stopsVotedByDevices: db.prepare(`
    SELECT COUNT(DISTINCT stop_id) AS n FROM votes WHERE event_id = ? AND device_id IN (?, ?)`),
  insertVote: db.prepare(`
    INSERT INTO votes (event_id, stop_id, device_id, snacks, wine, hospitality, ip_hash, fp_hash)
    VALUES (@event_id, @stop_id, @device_id, @snacks, @wine, @hospitality, @ip_hash, @fp_hash)`),
  deleteVotesForEvent: db.prepare('DELETE FROM votes WHERE event_id = ?'),
};

module.exports = { db, q, transaction, isUniqueViolation, newStopCode, eventQuestions, QUESTION_KEYS, QUESTION_NAMES };
