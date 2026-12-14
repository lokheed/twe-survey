'use strict';
/*
 * Scoring: Bayesian (a.k.a. "IMDb-style") weighted average.
 *
 *   score = (n × R + m × C) / (n + m)
 *
 *   n = number of votes for the stop
 *   R = the stop's average rating (each vote's rating = mean of the questions asked)
 *   C = average rating across every vote in the event
 *   m = "prior weight": how many phantom votes at the event average each stop starts with.
 *       Automatic by default = average number of votes per stop, so it scales with turnout.
 *
 * Effect: a stop with few votes is pulled toward the event average; as it collects
 * more votes its own average dominates. A high average on many votes beats a slightly
 * higher average on few votes.
 */

function mean(xs) {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
}

/** A vote's overall rating = mean of the enabled questions it answered. */
function voteRating(vote, questionKeys) {
  const vals = questionKeys.map((k) => vote[k]).filter((v) => Number.isInteger(v));
  return mean(vals);
}

/**
 * Flag votes that look like repeats: a second+ vote for the same stop from the same
 * network address AND same device fingerprint. Not proof (identical phones on one
 * carrier can collide), so these are reported, and optionally excluded, never blocked.
 * Returns a Set of vote ids that are repeats (the first vote in each group is kept).
 */
function findSuspectVotes(votes) {
  const seen = new Set();
  const suspects = new Set();
  const sorted = [...votes].sort((a, b) => a.id - b.id);
  for (const v of sorted) {
    if (!v.ip_hash || !v.fp_hash) continue;
    const key = `${v.stop_id}|${v.ip_hash}|${v.fp_hash}`;
    if (seen.has(key)) suspects.add(v.id);
    else seen.add(key);
  }
  return suspects;
}

/**
 * @param {Array<{id,name,address}>} stops
 * @param {Array} votes  rows from the votes table
 * @param {{questionKeys:string[], minVotes:number, priorWeight:(number|null), excludeSuspects?:boolean}} opts
 */
function computeResults(stops, votes, opts) {
  const { questionKeys, minVotes = 0, priorWeight = null, excludeSuspects = false } = opts;
  const suspects = findSuspectVotes(votes);
  const counted = excludeSuspects ? votes.filter((v) => !suspects.has(v.id)) : votes;

  const byStop = new Map(stops.map((s) => [s.id, []]));
  for (const v of counted) {
    const r = voteRating(v, questionKeys);
    if (r == null || !byStop.has(v.stop_id)) continue;
    byStop.get(v.stop_id).push({ ...v, rating: r });
  }

  const allRatings = [...byStop.values()].flat().map((v) => v.rating);
  const totalVotes = allRatings.length;
  const C = mean(allRatings);
  const autoM = stops.length ? Math.max(1, Math.round(totalVotes / stops.length)) : 1;
  const m = priorWeight != null && priorWeight >= 0 ? priorWeight : autoM;

  const rows = stops.map((s) => {
    const vs = byStop.get(s.id);
    const n = vs.length;
    const R = mean(vs.map((v) => v.rating));
    const perQuestion = {};
    for (const k of questionKeys) perQuestion[k] = mean(vs.map((v) => v[k]).filter(Number.isInteger));
    const score = n === 0 ? null : (n * R + m * C) / (n + m);
    const suspectCount = votes.filter((v) => v.stop_id === s.id && suspects.has(v.id)).length;
    return {
      stopId: s.id, name: s.name, address: s.address, code: s.code,
      votes: n, average: R, score, perQuestion, suspectCount,
      qualified: n > 0 && n >= minVotes,
    };
  });

  rows.sort((a, b) =>
    (b.qualified - a.qualified) ||
    ((b.score ?? -1) - (a.score ?? -1)) ||
    (b.votes - a.votes) ||
    ((b.average ?? -1) - (a.average ?? -1)) ||
    a.name.localeCompare(b.name));
  rows.forEach((r, i) => { r.rank = i + 1; });

  const winner = rows.find((r) => r.qualified) || null;
  const mostVotes = rows.filter((r) => r.votes > 0)
    .sort((a, b) => (b.votes - a.votes) || ((b.score ?? -1) - (a.score ?? -1)))[0] || null;

  return {
    rows, winner, mostVotes, totalVotes, eventAverage: C, priorWeight: m,
    priorWeightIsAuto: !(priorWeight != null && priorWeight >= 0),
    minVotes, suspectTotal: suspects.size, excludeSuspects,
  };
}

module.exports = { computeResults, findSuspectVotes, voteRating };
