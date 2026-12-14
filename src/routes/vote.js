'use strict';
const express = require('express');
const { q, eventQuestions, isUniqueViolation } = require('../db');
const { votingState } = require('../time');
const { ensureDeviceId, isUuid, privacyHash, rateLimiter } = require('../security');
const views = require('../views/vote');

const router = express.Router();

// Generous: a whole venue on one Wi-Fi (or one carrier NAT) can share an IP.
// This only exists to stop scripted floods.
const voteLimited = rateLimiter({ windowMs: 5 * 60 * 1000, max: 150 });

function noStore(res) {
  res.set('Cache-Control', 'no-store');
}

function loadStop(code) {
  if (typeof code !== 'string' || !/^[a-z0-9]{4,16}$/.test(code)) return null;
  const stop = q.stopByCode.get(code);
  if (!stop) return null;
  const event = q.eventById.get(stop.event_id);
  return event ? { stop, event } : null;
}

/** Find a vote at this stop by any of the device ids this browser is known by. */
function findExistingVote(stopId, ids) {
  for (const id of ids) {
    if (!id) continue;
    const v = q.voteForStopDevice.get(stopId, id);
    if (v) return v;
  }
  return null;
}

function renderThanks(res, { event, stop, vote, deviceId, altId, already }) {
  const total = q.stopsForEvent.all(event.id).length;
  const rated = q.stopsVotedByDevices.get(event.id, deviceId, altId || deviceId).n;
  res.send(String(views.thanksPage({
    event, stop, questions: eventQuestions(event), vote, rated, total, already,
  })));
}

router.get('/v/:code', (req, res) => {
  noStore(res);
  const found = loadStop(req.params.code);
  if (!found) return res.status(404).send(String(views.notFoundPage()));
  const { stop, event } = found;
  const deviceId = ensureDeviceId(req, res);

  const existing = findExistingVote(stop.id, [deviceId]);
  if (existing) {
    return renderThanks(res, { event, stop, vote: existing, deviceId, already: req.query.done !== '1' });
  }

  const state = votingState(event);
  if (state !== 'open') return res.send(String(views.closedPage({ event, stop, state })));

  res.send(String(views.votePage({ event, stop, questions: eventQuestions(event), deviceId })));
});

router.post('/v/:code', express.urlencoded({ extended: false, limit: '4kb' }), (req, res) => {
  noStore(res);
  if (voteLimited(req.ip)) return res.status(429).send(String(views.slowDownPage()));

  const found = loadStop(req.params.code);
  if (!found) return res.status(404).send(String(views.notFoundPage()));
  const { stop, event } = found;

  const state = votingState(event);
  if (state !== 'open') return res.send(String(views.closedPage({ event, stop, state })));

  const altId = isUuid(req.body.alt_did) ? req.body.alt_did : null;
  const deviceId = ensureDeviceId(req, res, altId);

  if (findExistingVote(stop.id, [deviceId, altId])) {
    return res.redirect(303, `/v/${stop.code}`);
  }

  const questions = eventQuestions(event);
  const ratings = { snacks: null, wine: null, hospitality: null };
  const partial = {};
  let missing = false;
  for (const qq of questions) {
    const n = Number.parseInt(req.body[qq.key], 10);
    if (Number.isInteger(n) && n >= 1 && n <= 5) {
      ratings[qq.key] = n;
      partial[qq.key] = n;
    } else {
      missing = true;
    }
  }
  if (missing) {
    return res.status(400).send(String(views.votePage({
      event, stop, questions, deviceId, previous: partial,
      error: questions.length > 1 ? 'Please tap a star rating for each question.' : 'Please tap a star rating.',
    })));
  }

  const fp = typeof req.body.fp === 'string' ? req.body.fp.slice(0, 128) : '';
  try {
    q.insertVote.run({
      event_id: event.id,
      stop_id: stop.id,
      device_id: deviceId,
      ...ratings,
      ip_hash: privacyHash(req.ip),
      fp_hash: fp ? privacyHash(fp) : null,
    });
  } catch (err) {
    if (!isUniqueViolation(err)) throw err; // double-tap race: already recorded
  }
  // Post/Redirect/Get so a refresh doesn't resubmit.
  res.redirect(303, `/v/${stop.code}?done=1`);
});

module.exports = router;
