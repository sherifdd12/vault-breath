// Pure game logic for Vault Breath. No DOM, no SDK: unit-testable with Node.
'use strict';

const INHALE_S = 4;
const EXHALE_S = 6;
const CYCLE_S = INHALE_S + EXHALE_S;

// The dial's breathing guide: 0 = fully out, 1 = fully in.
function guide(t) {
  const p = ((t % CYCLE_S) + CYCLE_S) % CYCLE_S;
  const ease = (x) => 0.5 - 0.5 * Math.cos(Math.PI * x);
  return p < INHALE_S ? ease(p / INHALE_S) : 1 - ease((p - INHALE_S) / EXHALE_S);
}

function guidePhase(t) {
  const p = ((t % CYCLE_S) + CYCLE_S) % CYCLE_S;
  return p < INHALE_S ? 'in' : 'out';
}

// Keep only samples newer than `keepS` seconds before `now`.
function prune(samples, now, keepS) {
  let i = 0;
  while (i < samples.length && samples[i].t < now - keepS) i++;
  if (i > 0) samples.splice(0, i);
}

// Linear resample of {t, v} samples onto a fixed grid; null where no data.
function resample(samples, t0, t1, hz) {
  const out = [];
  const n = Math.floor((t1 - t0) * hz);
  let j = 0;
  for (let k = 0; k <= n; k++) {
    const t = t0 + k / hz;
    while (j < samples.length - 2 && samples[j + 1].t < t) j++;
    const a = samples[j];
    const b = samples[j + 1];
    if (!a || !b || t < a.t || t > b.t) { out.push(null); continue; }
    const f = b.t === a.t ? 0 : (t - a.t) / (b.t - a.t);
    out.push(a.v + f * (b.v - a.v));
  }
  return out;
}

function pearson(xs, ys) {
  let n = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
  for (let i = 0; i < xs.length; i++) {
    const x = xs[i], y = ys[i];
    if (x == null || y == null) continue;
    n++; sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y;
  }
  if (n < 10) return null;
  const vx = sxx - (sx * sx) / n;
  const vy = syy - (sy * sy) / n;
  if (vx <= 1e-12 || vy <= 1e-12) return 0;
  return (sxy - (sx * sy) / n) / Math.sqrt(vx * vy);
}

// How well the breathing trace follows the guide over the last `windowS`
// seconds. The camera pipeline adds delay, so we search lags 0..maxLagS
// and keep the best. `sign` flips the trace if the sensor's "up" is exhale.
function matchScore(samples, now, { windowS = 8, maxLagS = 3, hz = 10, sign = 1 } = {}) {
  const t0 = now - windowS;
  const breath = resample(samples, t0, now, hz).map((v) => (v == null ? null : sign * v));
  let best = null;
  let bestLag = 0;
  for (let lag = 0; lag <= maxLagS + 1e-9; lag += 0.25) {
    const g = breath.map((_, k) => guide(t0 + k / hz - lag));
    const r = pearson(breath, g);
    if (r != null && (best == null || r > best)) { best = r; bestLag = lag; }
  }
  return { score: best, lag: bestLag };
}

// Same search, but returns the raw correlation with the larger magnitude so
// calibration can tell whether the trace is upside down.
function detectSign(samples, now, opts = {}) {
  const up = matchScore(samples, now, { ...opts, sign: 1 }).score;
  const down = matchScore(samples, now, { ...opts, sign: -1 }).score;
  if (up == null && down == null) return 1;
  return (down ?? -1) > (up ?? -1) ? -1 : 1;
}

function median(xs) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// Normalise a value against the min/max of recent samples, to 0..1.
function normalise(samples, v) {
  let lo = Infinity, hi = -Infinity;
  for (const s of samples) { if (s.v < lo) lo = s.v; if (s.v > hi) hi = s.v; }
  if (!(hi > lo)) return 0.5;
  return Math.min(1, Math.max(0, (v - lo) / (hi - lo)));
}

const RULES = {
  tumblers: 3,
  secondsPerTumbler: 18,  // seconds of good matching to open one tumbler
  matchFloor: 0.25,        // correlation below this turns nothing
  matchFull: 0.75,         // correlation at or above this turns at full speed
  pulseGrace: 4,           // bpm above baseline that the guard ignores
  suspicionPerBpm: 0.55,   // suspicion per second, per bpm above the grace band
  watchMultiplier: 2,      // while the guard is looking
  calmDecay: 1.5,          // suspicion lost per second when calm and in rhythm
};

// Advance the game by dt seconds. Mutates and returns state.
function step(state, dt, input) {
  const { match, pulse, watching } = input;
  if (state.over) return state;

  // Tumbler progress from breathing rhythm.
  let turn = 0;
  if (match != null) {
    turn = (match - RULES.matchFloor) / (RULES.matchFull - RULES.matchFloor);
    turn = Math.min(1, Math.max(0, turn));
  }
  state.progress += (dt * turn) / RULES.secondsPerTumbler;
  if (state.progress >= 1) {
    state.opened += 1;
    state.progress = 0;
    state.events.push({ type: 'tumbler', n: state.opened });
    if (state.opened >= RULES.tumblers) { state.over = true; state.won = true; }
  }

  // Guard suspicion from pulse above the player's own baseline.
  if (pulse != null && state.baseline != null) {
    const over = pulse - state.baseline - RULES.pulseGrace;
    if (over > 0) {
      state.suspicion += dt * over * RULES.suspicionPerBpm * (watching ? RULES.watchMultiplier : 1);
    } else if (turn > 0.5) {
      state.suspicion -= dt * RULES.calmDecay;
    }
  }
  state.suspicion = Math.min(100, Math.max(0, state.suspicion));
  state.peakSuspicion = Math.max(state.peakSuspicion, state.suspicion);
  if (pulse != null) state.maxPulse = Math.max(state.maxPulse ?? pulse, pulse);
  if (match != null) state.bestMatch = Math.max(state.bestMatch ?? match, match);
  if (state.suspicion >= 100 && !state.over) { state.over = true; state.won = false; }
  state.elapsed += dt;
  return state;
}

function newState(baseline) {
  return { baseline, progress: 0, opened: 0, suspicion: 0, peakSuspicion: 0,
    maxPulse: null, bestMatch: null, elapsed: 0, over: false, won: false, events: [] };
}

module.exports = { guide, guidePhase, prune, resample, pearson, matchScore, detectSign,
  median, normalise, step, newState, RULES, CYCLE_S, INHALE_S, EXHALE_S };
