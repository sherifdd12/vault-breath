'use strict';
const assert = require('node:assert');
const L = require('../src/logic');

function trace(fn, from, to, hz = 30) {
  const s = [];
  for (let t = from; t <= to; t += 1 / hz) s.push({ t, v: fn(t) });
  return s;
}
const T = 100;
// Player follows the guide; the camera adds 1.5 s of delay.
const follow = trace((t) => 3 + 2 * L.guide(t - 1.5) + (Math.random() - 0.5) * 0.1, T - 14, T);
const m1 = L.matchScore(follow, T);
assert(m1.score > 0.9, 'following the guide should match: ' + m1.score);
assert(Math.abs(m1.lag - 1.5) <= 0.25, 'lag found: ' + m1.lag);

// Noise should not match.
const noise = trace(() => Math.random(), T - 14, T);
const m2 = L.matchScore(noise, T);
assert(m2.score < 0.4, 'noise should not match: ' + m2.score);

// Fast breathing (period 3 s) should match poorly.
const fast = trace((t) => Math.sin((2 * Math.PI * t) / 3), T - 14, T);
assert(L.matchScore(fast, T).score < 0.5, 'fast breathing should not match');

// Upside-down sensor is detected.
const flipped = follow.map((s) => ({ t: s.t, v: -s.v }));
assert.strictEqual(L.detectSign(flipped, T, { windowS: 10 }), -1);
assert.strictEqual(L.detectSign(follow, T, { windowS: 10 }), 1);

// Calm, in-rhythm play opens all three tumblers with no suspicion.
let st = L.newState(70);
for (let i = 0; i < 10 * 90 && !st.over; i++) L.step(st, 0.1, { match: 0.9, pulse: 71, watching: false });
assert(st.won, 'calm play wins');
assert.strictEqual(st.suspicion, 0);
assert(st.elapsed > 50 && st.elapsed < 58, 'about 54 s for three tumblers: ' + st.elapsed);

// A racing pulse gets you caught.
st = L.newState(70);
for (let i = 0; i < 10 * 120 && !st.over; i++) L.step(st, 0.1, { match: 0.9, pulse: 92, watching: true });
assert(st.over && !st.won, 'racing pulse loses');

// No pulse reading: no suspicion change.
st = L.newState(70);
L.step(st, 1, { match: 0.9, pulse: null, watching: true });
assert.strictEqual(st.suspicion, 0);
console.log('logic tests passed');
