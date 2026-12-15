// Headless check: API key works, camera opens, statuses arrive. Never prints the key.
import fs from 'node:fs';
import { SmartSpectraSDK, CameraSelection, ProcessingStatus, ValidationCode, breathingMetrics, cardioMetrics, decodeMetrics } from '@smartspectra/node-sdk';
const env = fs.readFileSync(new URL('../.env', import.meta.url), 'utf8');
const apiKey = (env.match(/^PRESAGE_API_KEY=(.*)$/m) || [])[1]?.trim();
if (!apiKey) { console.error('no key in .env'); process.exit(1); }
const names = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [v, k]));
const S = names(ProcessingStatus), V = names(ValidationCode);
console.log('cameras:', SmartSpectraSDK.availableCameras().map(c => c.name || c.id));
const sdk = new SmartSpectraSDK({ apiKey, requestedMetrics: [...breathingMetrics, ...cardioMetrics] });
let n = 0, lastV = null;
sdk.on('processingStatus', s => console.log('status', S[s] ?? s));
sdk.on('validationStatus', (c, ts, hint) => { if (c !== lastV) { lastV = c; console.log('validation', V[c] ?? c, hint || ''); } });
sdk.on('error', (c, m, r) => console.log('error', c, m, 'retryable=', r));
sdk.on('metrics', (buf) => {
  n++;
  const m = decodeMetrics(buf);
  if (n % 10 === 1) console.log('metrics#', n, 'br=', m.breathing?.rate?.at(-1)?.value, 'trace=', m.breathing?.upperTrace?.length, 'pulse=', m.cardio?.pulseRate?.at(-1)?.value);
});
const cams = SmartSpectraSDK.availableCameras();
const phys = cams.find((c) => !/manycam|virtual|obs/i.test(c.name || '')) || cams[0];
console.log('using camera:', phys.name);
sdk.useCamera(CameraSelection.byId(phys.id));
sdk.start();
setTimeout(async () => { console.log('total metrics events', n); await sdk.stopAsync(); await sdk.destroy(); process.exit(0); }, 25000);
