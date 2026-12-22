// Vault Breath: renderer. Reads live breathing and pulse from the Presage
// SmartSpectra SDK and turns them into a safecracking game.
'use strict';

const L = require('./logic');

const params = new URLSearchParams(location.search);
const API_KEY = params.get('key') || '';
let keyboardMode = params.get('mode') === 'keyboard';
// Recording aid: in keyboard mode, a script presses "Space" in time with the dial.
const AUTOPLAY = params.get('auto') === '1';

const $ = (id) => document.getElementById(id);
const now = () => performance.now() / 1000;

// ---------------------------------------------------------------- signals
// Every source feeds the same buffers: breath trace samples, breathing rate
// and pulse rate, all stamped with the local game clock.
const sig = { breath: [], br: null, pulse: null, pulseAt: 0, quality: 'waiting', hint: '' };

function pushBreath(v, t) {
  sig.breath.push({ t, v });
  L.prune(sig.breath, t, 14);
}

// --- Presage SmartSpectra SDK source
let sdk = null;
let sdkOffset = null; // local time minus SDK time, set on the first sample

function tsSeconds(ts) {
  if (ts == null) return null;
  if (typeof ts === 'number') return ts / 1e6;
  if (typeof ts === 'bigint') return Number(ts) / 1e6;
  if (typeof ts.toNumber === 'function') return ts.toNumber() / 1e6;
  return Number(ts) / 1e6;
}

async function startSdk() {
  const {
    SmartSpectraSDK, ProcessingStatus, ValidationCode, breathingMetrics, cardioMetrics,
  } = require('@smartspectra/node-sdk/renderer');
  const { decodeMetrics } = require('@smartspectra/node-sdk/messages');
  const VNAME = Object.fromEntries(Object.entries(ValidationCode).map(([k, v]) => [v, k.replace(/^k/, '')]));

  sdk = new SmartSpectraSDK({
    apiKey: API_KEY,
    requestedMetrics: [...breathingMetrics, ...cardioMetrics],
    enableAccumulatedOutput: false,
  });

  sdk.on('streamAvailable', (stream) => {
    const cam = $('cam');
    cam.srcObject = stream;
    cam.play().catch(() => {});
  });

  sdk.on('processingStatus', (s) => {
    if (s === ProcessingStatus.kError) setCamHint('The vitals engine stopped. Close the game and try again.', true);
  });

  sdk.on('validationStatus', (code, _ts, hint) => {
    const ok = code === ValidationCode.kOk;
    sig.quality = ok ? 'ok' : 'bad';
    const name = VNAME[code] || String(code);
    sig.hint = ok ? '' : readableHint(name, hint);
    setCamHint(ok ? 'Reading you clearly.' : sig.hint, !ok);
  });

  sdk.on('metrics', (buf) => {
    let m;
    try { m = decodeMetrics(buf); } catch { return; }
    const t = now();
    const trace = m.breathing?.upperTrace || [];
    for (const s of trace) {
      const ts = tsSeconds(s.timestamp);
      if (ts == null) continue;
      if (sdkOffset == null) sdkOffset = t - ts;
      pushBreath(s.value, ts + sdkOffset);
    }
    const br = m.breathing?.rate?.at(-1)?.value;
    if (br != null && br > 0) sig.br = br;
    const pr = m.cardio?.pulseRate?.at(-1)?.value;
    if (pr != null && pr > 30 && pr < 220) { sig.pulse = pr; sig.pulseAt = t; }
  });

  sdk.on('error', (code, message) => {
    setCamHint(`Camera or vitals error (${code}): ${message}`, true);
  });

  // Prefer a physical camera: virtual cameras (ManyCam, OBS…) post-process
  // frames and hurt vitals accuracy.
  const stream = await openPhysicalCamera();
  if (stream) {
    sdk.useMediaStream(stream);
    const cam = $('cam');
    cam.srcObject = stream;
    cam.play().catch(() => {});
  }
  await sdk.start();
}

async function openPhysicalCamera() {
  try {
    const first = await navigator.mediaDevices.getUserMedia({ video: true });
    first.getTracks().forEach((tr) => tr.stop());
    const cams = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
    const real = cams.find((d) => !/manycam|virtual|obs|snap|xsplit/i.test(d.label)) || cams[0];
    if (!real) return null;
    return await navigator.mediaDevices.getUserMedia({
      video: { deviceId: { exact: real.deviceId }, width: 1280, height: 720, frameRate: 30 },
    });
  } catch {
    return null; // let the SDK pick its default camera
  }
}

function readableHint(name, hint) {
  const map = {
    NoFaceFound: 'Move into the frame: the vault cannot see your face.',
    MultipleFacesFound: 'Only one safecracker at a time.',
    FaceNotCentered: 'Center your face in the camera.',
    FaceSizeOutOfRange: 'Move a little closer or farther from the camera.',
    TooDark: 'Too dark: add some light on your face.',
    TooBright: 'Too bright: avoid light behind you or straight into the camera.',
    ChestNotVisible: 'Sit back a little so your chest is in view.',
    CameraTuning: 'Adjusting the camera…',
    FrameRateTooLow: 'The camera is too slow. Close other apps that use it.',
    ExcessiveMotion: 'Hold still: you are moving too much.',
    FaceTooClose: 'Lean back a little.',
    FaceTooFar: 'Come a little closer to the camera.',
    FaceTooHigh: 'Lower the camera or sit up less.',
    FaceTooLow: 'Raise the camera or sit up straighter.',
    FaceNotForward: 'Look straight at the screen.',
  };
  return map[name] || (hint ? `${name}: ${hint}` : name);
}

// --- Keyboard source (no camera): hold Space to breathe in.
// Pulse is simulated so the game loop can be tested; it is labelled on screen.
const kb = { down: false, level: 0, stress: 0 };
function startKeyboard() {
  $('cam-hint').textContent = 'Keyboard mode: hold Space to breathe in, release to breathe out. Pulse is simulated.';
  $('cam').hidden = true;
  const banner = document.createElement('div');
  banner.className = 'sim-banner';
  banner.textContent = AUTOPLAY
    ? 'AUTOPLAY DEMO: no camera. A script breathes along with the dial, and the pulse is SIMULATED.'
    : 'KEYBOARD MODE: no camera. Breathing comes from the Space bar and the pulse is SIMULATED.';
  $('screen-game').prepend(banner);
  addEventListener('keydown', (e) => { if (e.code === 'Space') { kb.down = true; e.preventDefault(); } });
  addEventListener('keyup', (e) => { if (e.code === 'Space') kb.down = false; });
  sig.quality = 'ok';
  setInterval(() => {
    const t = now();
    if (AUTOPLAY) kb.down = L.guide(t - 0.6) > 0.5; // a scripted player with a little reaction delay
    kb.level += ((kb.down ? 1 : 0) - kb.level) * 0.12;
    pushBreath(kb.level + (Math.random() - 0.5) * 0.03, t);
    kb.stress *= 0.985;
    sig.pulse = 70 + kb.stress + Math.sin(t / 7) * 1.5;
    sig.pulseAt = t;
    sig.br = 6;
  }, 50);
}

function setCamHint(text, bad) {
  const el = $('cam-hint');
  el.textContent = text;
  el.classList.toggle('bad', !!bad);
}

// ---------------------------------------------------------------- audio
let actx = null;
function scareSound(kind) {
  try {
    actx = actx || new AudioContext();
    const t = actx.currentTime;
    const g = actx.createGain();
    g.connect(actx.destination);
    if (kind === 'alarm') {
      const o = actx.createOscillator();
      o.type = 'square';
      o.frequency.setValueAtTime(880, t);
      o.frequency.setValueAtTime(660, t + 0.25);
      o.frequency.setValueAtTime(880, t + 0.5);
      g.gain.setValueAtTime(0.08, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 1.2);
      o.connect(g); o.start(t); o.stop(t + 1.2);
    } else {
      // footsteps: short filtered noise bursts
      for (let i = 0; i < 4; i++) {
        const len = 0.09;
        const b = actx.createBuffer(1, actx.sampleRate * len, actx.sampleRate);
        const d = b.getChannelData(0);
        for (let j = 0; j < d.length; j++) d[j] = (Math.random() * 2 - 1) * (1 - j / d.length);
        const src = actx.createBufferSource();
        src.buffer = b;
        const f = actx.createBiquadFilter();
        f.type = 'lowpass'; f.frequency.value = 400;
        const gg = actx.createGain();
        gg.gain.value = 0.6;
        src.connect(f); f.connect(gg); gg.connect(actx.destination);
        src.start(t + i * 0.45);
      }
    }
  } catch { /* audio is optional */ }
}

function tick(freq) {
  try {
    actx = actx || new AudioContext();
    const t = actx.currentTime;
    const o = actx.createOscillator();
    const g = actx.createGain();
    o.frequency.value = freq;
    g.gain.setValueAtTime(0.06, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.15);
    o.connect(g); g.connect(actx.destination);
    o.start(t); o.stop(t + 0.15);
  } catch { /* optional */ }
}

// ---------------------------------------------------------------- game flow
const EVENTS = [
  { kind: 'steps', text: 'Footsteps in the corridor. The guard is listening.' },
  { kind: 'alarm', text: 'A motion sensor chirps two rooms away. The guard turns toward the vault.' },
  { kind: 'steps', text: 'A flashlight sweeps across the vault door.' },
  { kind: 'alarm', text: 'The radio crackles: "Anyone near the vault?"' },
];

let phase = 'intro';     // intro | calibrate | play | end
let calib = null;
let state = null;
let sign = 1;
let watchUntil = 0;
let nextEventAt = 0;
let eventIdx = 0;
let lastT = 0;
let lastMatch = null;
let lastPhase = null;

function log(text, cls) {
  const p = document.createElement('p');
  p.textContent = text;
  if (cls) p.className = cls;
  $('log').prepend(p);
}

function show(id) {
  for (const s of ['screen-intro', 'screen-game', 'screen-end']) $(s).hidden = s !== id;
}

async function begin(useKeyboard) {
  keyboardMode = useKeyboard;
  show('screen-game');
  $('log').innerHTML = '';
  if (keyboardMode) startKeyboard();
  else {
    try { await startSdk(); } catch (e) {
      setCamHint(`Could not start the camera: ${e.message}`, true);
      return;
    }
  }
  phase = 'calibrate';
  calib = { locked: false, done: 0, lastT: null, pulses: [], needS: keyboardMode ? 12 : 30 };
  lastT = now();
  requestAnimationFrame(loop);
}

function loop() {
  const t = now();
  const dt = Math.min(0.1, t - lastT);
  lastT = t;

  if (phase === 'calibrate') calibrate(t);
  else if (phase === 'play') play(t, dt);

  draw(t);
  if (phase !== 'end') requestAnimationFrame(loop);
}

function calibrate(t) {
  // Wait for a clean signal before the clock starts.
  // A brief signal drop pauses the countdown instead of restarting it.
  const dt = t - (calib.lastT ?? t);
  calib.lastT = t;
  if (sig.quality !== 'ok' || sig.breath.length < 20) {
    $('cue').textContent = 'Calibrating';
    $('sub').textContent = sig.hint || 'Sit still, face the camera, and breathe normally.';
    return;
  }
  if (!calib.locked) { calib.locked = true; calib.done = 0; log('Signal locked. Reading your calm baseline.'); }
  calib.done += Math.min(dt, 0.1);
  if (sig.pulse != null && t - sig.pulseAt < 3) calib.pulses.push(sig.pulse);
  const left = Math.max(0, calib.needS - calib.done);
  $('cue').textContent = `Calibrating ${Math.ceil(left)}s`;
  $('sub').textContent = 'Breathe with the ring: in as it opens, out as it closes. This is your calm baseline.';
  $('tum-fill').style.width = `${(100 * calib.done) / calib.needS}%`;
  if (left > 0) return;

  const baseline = L.median(calib.pulses.slice(Math.floor(calib.pulses.length / 3)));
  sign = L.detectSign(sig.breath, t, { windowS: 10 });
  state = L.newState(baseline);
  $('v-base').textContent = baseline != null ? `(calm ${baseline.toFixed(0)})` : '(no pulse yet)';
  log(baseline != null
    ? `Baseline pulse ${baseline.toFixed(0)} bpm. Stay within a few beats of it.`
    : 'No pulse reading yet: the guard will start watching once one arrives.');
  log('The first tumbler is live. Breathe with the dial.', 'good');
  phase = 'play';
  nextEventAt = t + 18 + Math.random() * 8;
  tick(520);
}

function play(t, dt) {
  // Late baseline if the pulse only arrived after calibration.
  if (state.baseline == null && sig.pulse != null) {
    state.baseline = sig.pulse;
    $('v-base').textContent = `(calm ${state.baseline.toFixed(0)})`;
  }

  // Guard events, meant to make the player's real pulse jump.
  if (t >= nextEventAt) {
    const ev = EVENTS[eventIdx++ % EVENTS.length];
    watchUntil = t + 7;
    nextEventAt = t + 22 + Math.random() * 12;
    scareSound(ev.kind);
    log(ev.text, 'alarm');
    if (keyboardMode) kb.stress += 10;
    document.body.classList.remove('flash');
    void document.body.offsetWidth;
    document.body.classList.add('flash');
  }
  const watching = t < watchUntil;

  const m = sig.quality === 'ok' ? L.matchScore(sig.breath, t, { sign }).score : null;
  lastMatch = m;
  const pulse = sig.pulse != null && t - sig.pulseAt < 4 ? sig.pulse : null;
  if (keyboardMode && m != null && m < 0.2) kb.stress += dt * 1.2;

  const before = state.opened;
  L.step(state, dt, { match: m, pulse, watching });
  if (state.opened > before) {
    tick(880);
    log(`Tumbler ${state.opened} clicks open.`, 'good');
    if (!state.over) {
      // A small scare as each tumbler opens.
      nextEventAt = Math.min(nextEventAt, t + 6);
    }
  }

  const ph = L.guidePhase(t);
  if (ph !== lastPhase) { lastPhase = ph; }
  $('cue').textContent = watching ? 'The guard is looking' : ph === 'in' ? 'Breathe in' : 'Breathe out';
  $('sub').textContent = m == null
    ? (sig.hint || 'Waiting for a clear breathing signal…')
    : m > 0.6 ? 'In rhythm. The tumbler is turning.'
      : m > 0.25 ? 'Close. Follow the ring more slowly.'
        : 'Out of rhythm. Match the ring.';

  if (state.over) finish();
}

function finish() {
  phase = 'end';
  if (sdk) { sdk.stop().catch(() => {}).finally(() => { try { sdk.destroy(); } catch { /* ignore */ } sdk = null; }); }
  show('screen-end');
  $('end-title').textContent = state.won ? 'The vault is open' : 'Caught';
  $('end-text').textContent = state.won
    ? 'Three tumblers, one steady heart. The guard never knew you were there.'
    : 'Your pulse gave you away. The guard reached the vault before the last tumbler.';
  const rows = [
    ['Time', `${Math.round(state.elapsed)} s`],
    ['Tumblers opened', `${state.opened} of ${L.RULES.tumblers}`],
    ['Calm baseline pulse', state.baseline != null ? `${state.baseline.toFixed(0)} bpm` : '—'],
    ['Highest pulse', state.maxPulse != null ? `${state.maxPulse.toFixed(0)} bpm` : '—'],
    ['Peak suspicion', `${Math.round(state.peakSuspicion)}%`],
    ['Best breathing match', state.bestMatch != null ? `${Math.round(state.bestMatch * 100)}%` : '—'],
  ];
  $('end-stats').innerHTML = '';
  for (const [k, v] of rows) {
    const a = document.createElement('div'); a.textContent = k;
    const b = document.createElement('b'); b.textContent = v;
    $('end-stats').append(a, b);
  }
  tick(state.won ? 1040 : 200);
}

// ---------------------------------------------------------------- drawing
function draw(t) {
  // HUD
  $('v-pulse').textContent = sig.pulse != null ? sig.pulse.toFixed(0) : '—';
  $('v-br').textContent = sig.br != null ? sig.br.toFixed(0) : '—';
  if (state) {
    $('sus-fill').style.width = `${state.suspicion}%`;
    $('tum-fill').style.width = `${state.progress * 100}%`;
    for (let i = 0; i < 3; i++) $(`pip-${i}`).classList.toggle('done', i < state.opened);
  }
  drawDial(t);
  drawTrace(t);
}

function drawDial(t) {
  const c = $('dial');
  const x = c.getContext('2d');
  const W = c.width, cx = W / 2, cy = W / 2;
  x.clearRect(0, 0, W, W);

  // Door
  x.fillStyle = '#151a24';
  x.strokeStyle = '#3a4152';
  x.lineWidth = 10;
  x.beginPath(); x.arc(cx, cy, 250, 0, Math.PI * 2); x.fill(); x.stroke();

  // Bolts
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    x.fillStyle = '#2b3140';
    x.beginPath(); x.arc(cx + Math.cos(a) * 228, cy + Math.sin(a) * 228, 7, 0, Math.PI * 2); x.fill();
  }

  // Guide ring (where your breath should be)
  const g = L.guide(t);
  const r0 = 70, amp = 110;
  x.strokeStyle = 'rgba(214,168,74,0.9)';
  x.lineWidth = 6;
  x.beginPath(); x.arc(cx, cy, r0 + g * amp, 0, Math.PI * 2); x.stroke();

  // Your breath ring
  if (sig.breath.length > 2) {
    const v = sig.breath[sig.breath.length - 1].v;
    let b = L.normalise(sig.breath, v);
    if (sign < 0) b = 1 - b;
    const good = lastMatch != null && lastMatch > 0.6;
    x.strokeStyle = good ? 'rgba(79,195,161,0.95)' : 'rgba(150,160,180,0.7)';
    x.lineWidth = 3;
    x.setLineDash([8, 8]);
    x.beginPath(); x.arc(cx, cy, r0 + b * amp, 0, Math.PI * 2); x.stroke();
    x.setLineDash([]);
  }

  // Tumbler wheel, turning with progress
  const turn = state ? (state.opened + state.progress) * Math.PI * 1.4 : t * 0.1;
  x.save();
  x.translate(cx, cy);
  x.rotate(turn);
  x.fillStyle = '#d6a84a';
  x.beginPath(); x.arc(0, 0, 44, 0, Math.PI * 2); x.fill();
  x.fillStyle = '#151a24';
  for (let i = 0; i < 3; i++) {
    x.rotate((Math.PI * 2) / 3);
    x.fillRect(-5, -40, 10, 24);
  }
  x.restore();

  // Suspicion glow
  if (state && state.suspicion > 50) {
    x.strokeStyle = `rgba(229,83,75,${(state.suspicion - 50) / 60})`;
    x.lineWidth = 14;
    x.beginPath(); x.arc(cx, cy, 262, 0, Math.PI * 2); x.stroke();
  }
}

function drawTrace(t) {
  const c = $('trace');
  const x = c.getContext('2d');
  const W = c.width, H = c.height, span = 10;
  x.clearRect(0, 0, W, H);
  const px = (tt) => ((tt - (t - span)) / span) * W;

  x.strokeStyle = 'rgba(214,168,74,0.9)';
  x.lineWidth = 2;
  x.beginPath();
  for (let i = 0; i <= W; i += 3) {
    const tt = t - span + (i / W) * span;
    const y = H - 12 - L.guide(tt) * (H - 24);
    i ? x.lineTo(i, y) : x.moveTo(i, y);
  }
  x.stroke();

  if (sig.breath.length > 2) {
    x.strokeStyle = 'rgba(79,195,161,0.95)';
    x.beginPath();
    let first = true;
    for (const s of sig.breath) {
      if (s.t < t - span) continue;
      let b = L.normalise(sig.breath, s.v);
      if (sign < 0) b = 1 - b;
      const y = H - 12 - b * (H - 24);
      first ? x.moveTo(px(s.t), y) : x.lineTo(px(s.t), y);
      first = false;
    }
    x.stroke();
  }
}

// ---------------------------------------------------------------- wiring
$('agree').addEventListener('change', (e) => { $('btn-play').disabled = !e.target.checked || !API_KEY; });
$('btn-play').addEventListener('click', () => begin(false));
$('btn-keys').addEventListener('click', () => begin(true));
$('btn-again').addEventListener('click', () => location.reload());
if (!API_KEY) $('key-missing').hidden = false;
if (keyboardMode) begin(true);

addEventListener('beforeunload', () => { if (sdk) { try { sdk.destroy(); } catch { /* ignore */ } } });
