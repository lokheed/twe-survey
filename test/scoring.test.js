'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { computeResults, findSuspectVotes } = require('../src/scoring');

let nextId = 1;
function votes(stopId, count, stars, extra = {}) {
  return Array.from({ length: count }, () => ({ id: nextId++, stop_id: stopId, snacks: stars, ...extra }));
}
/** `count` votes whose mean is exactly `avg` (mix of two adjacent integer ratings). */
function votesWithAvg(stopId, count, avg) {
  const lo = Math.floor(avg);
  const hiCount = Math.round((avg - lo) * count);
  return [...votes(stopId, hiCount, lo + 1), ...votes(stopId, count - hiCount, lo)];
}

test('more votes with slightly lower average beats fewer votes with higher average', () => {
  const stops = [{ id: 1, name: 'Popular' }, { id: 2, name: 'Niche' }, { id: 3, name: 'Other' }];
  const v = [...votesWithAvg(1, 400, 4.45), ...votesWithAvg(2, 100, 4.55), ...votesWithAvg(3, 250, 3.5)];
  const r = computeResults(stops, v, { questionKeys: ['snacks'], minVotes: 10, priorWeight: null });
  assert.strictEqual(r.priorWeight, 250); // 750 votes / 3 stops
  assert.strictEqual(r.winner.name, 'Popular');
  assert.strictEqual(r.rows[1].name, 'Niche');
  assert.strictEqual(r.mostVotes.name, 'Popular');
});

test('a single 5-star vote does not beat an above-average record', () => {
  const stops = [{ id: 1, name: 'One vote' }, { id: 2, name: 'Solid' }, { id: 3, name: 'Weak' }];
  const v = [...votes(1, 1, 5), ...votesWithAvg(2, 60, 4.5), ...votesWithAvg(3, 60, 3.5)];
  const r = computeResults(stops, v, { questionKeys: ['snacks'], minVotes: 0, priorWeight: null });
  assert.strictEqual(r.winner.name, 'Solid');
});

test('minimum votes protects against a lone 5-star vote edging an average stop', () => {
  // Without a minimum, one 5-star vote shrunk toward the mean can sit just above
  // a stop whose many votes are exactly average. The default minimum (10) prevents that.
  const stops = [{ id: 1, name: 'One vote' }, { id: 2, name: 'Average' }];
  const v = [...votes(1, 1, 5), ...votesWithAvg(2, 60, 4.3)];
  const loose = computeResults(stops, v, { questionKeys: ['snacks'], minVotes: 0, priorWeight: null });
  assert.strictEqual(loose.winner.name, 'One vote');
  const gated = computeResults(stops, v, { questionKeys: ['snacks'], minVotes: 10, priorWeight: null });
  assert.strictEqual(gated.winner.name, 'Average');
});

test('minimum votes gate qualification', () => {
  const stops = [{ id: 1, name: 'A' }, { id: 2, name: 'B' }];
  const v = [...votes(1, 5, 5), ...votes(2, 12, 3)];
  const r = computeResults(stops, v, { questionKeys: ['snacks'], minVotes: 10, priorWeight: 0 });
  assert.strictEqual(r.winner.name, 'B');
  assert.strictEqual(r.rows.find((x) => x.name === 'A').qualified, false);
});

test('no votes -> no winner, null scores', () => {
  const r = computeResults([{ id: 1, name: 'A' }], [], { questionKeys: ['snacks'], minVotes: 0, priorWeight: null });
  assert.strictEqual(r.winner, null);
  assert.strictEqual(r.rows[0].score, null);
  assert.strictEqual(r.totalVotes, 0);
});

test('multi-question votes average the enabled questions', () => {
  const stops = [{ id: 1, name: 'A' }];
  const v = [{ id: 1, stop_id: 1, snacks: 5, wine: 3, hospitality: 4 }];
  const r = computeResults(stops, v, { questionKeys: ['snacks', 'wine'], minVotes: 0, priorWeight: 0 });
  assert.strictEqual(r.rows[0].average, 4);
  assert.strictEqual(r.rows[0].perQuestion.snacks, 5);
  assert.strictEqual(r.rows[0].perQuestion.wine, 3);
});

test('ties go to more votes', () => {
  const stops = [{ id: 1, name: 'Few' }, { id: 2, name: 'Many' }];
  const v = [...votes(1, 10, 4), ...votes(2, 30, 4)];
  const r = computeResults(stops, v, { questionKeys: ['snacks'], minVotes: 0, priorWeight: null });
  assert.strictEqual(r.winner.name, 'Many');
});

test('suspect detection flags repeats from same ip+fingerprint at same stop', () => {
  const v = [
    { id: 1, stop_id: 1, ip_hash: 'ip1', fp_hash: 'fp1', snacks: 5 },
    { id: 2, stop_id: 1, ip_hash: 'ip1', fp_hash: 'fp1', snacks: 5 },
    { id: 3, stop_id: 2, ip_hash: 'ip1', fp_hash: 'fp1', snacks: 5 }, // different stop: fine
    { id: 4, stop_id: 1, ip_hash: 'ip1', fp_hash: 'fp2', snacks: 5 }, // different device: fine
  ];
  assert.deepStrictEqual([...findSuspectVotes(v)], [2]);
  const r = computeResults([{ id: 1, name: 'A' }, { id: 2, name: 'B' }], v,
    { questionKeys: ['snacks'], minVotes: 0, priorWeight: 0, excludeSuspects: true });
  assert.strictEqual(r.rows.find((x) => x.name === 'A').votes, 2);
  assert.strictEqual(r.suspectTotal, 1);
});
