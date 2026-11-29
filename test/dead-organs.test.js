'use strict';

// DEAD-ORGAN PATH (Phase 3, 2026-11-29): kill every organ's source in
// the test environment and verify the whole honest-failure chain —
// the adapter reports ok:false with the real error, the state engine
// greys that part and makes Pete limp, and the diary records the loss
// by name. Nothing here touches the live deployment; every fetch is a
// fake and retry delays are zeroed via the retryDelays option.
// This file runs in its own process, so all adapter caches start
// empty and no test can inherit another's last-good reading.

const test = require('node:test');
const assert = require('node:assert/strict');
const { getHeart } = require('../src/organs/heart');
const { getMood } = require('../src/organs/mood');
const { getLungs } = require('../src/organs/lungs');
const { getBrain } = require('../src/organs/brain');
const { getStomach } = require('../src/organs/stomach');
const { templateLine, getDiary } = require('../src/organs/diary');
const { computeState } = require('../src/state');

const noSleep = async () => {};
const FAST = { retryDelays: [0, 0, 0], sleep: noSleep };
const res = (status, body) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: { get: () => null },
  json: async () => body,
});
const deadFetch = async () => { throw new Error('network down — source killed in test'); };
const place = { lat: -45.0, lon: -75.0, place: 'Pristine Nowhere' };

/* ── kill each source, one adapter at a time ────────────── */

test('heart dies only when ALL THREE price feeds fail (primary + both fallbacks)', async () => {
  // Primary alone failing is NOT death — the labelled fallback serves.
  // Here every source is killed, so the organ must report dead.
  const r = await getHeart({ force: true, fetchFn: async () => res(429, {}), ...FAST });
  assert.equal(r.ok, false);
  assert.equal(r.data, null);
  assert.equal(r.stale, undefined);
  assert.match(r.error, /CoinGecko/);
  assert.match(r.error, /Coinbase/);
  assert.match(r.error, /Kraken/);
});

test('mood dies when Open-Meteo, MET Norway and wttr.in all fail', async () => {
  const r = await getMood({ force: true, fetchFn: deadFetch, ...FAST, location: place });
  assert.equal(r.ok, false);
  assert.equal(r.data, null);
  assert.equal(r.stale, undefined);
  assert.match(r.error, /Open-Meteo/);
  assert.match(r.error, /MET Norway/);
  assert.match(r.error, /wttr\.in/);
});

test('lungs die when the air-quality API fails and no WAQI fallback is configured', async () => {
  const r = await getLungs({ force: true, fetchFn: async () => res(503, {}), ...FAST, location: place, waqiToken: '' });
  assert.equal(r.ok, false);
  assert.equal(r.data, null);
  assert.equal(r.stale, undefined);
  assert.match(r.error, /503/);
});

test('brain dies when Wikipedia fails and Pete knows nothing yet', async () => {
  const r = await getBrain({ force: true, fetchFn: deadFetch, ...FAST });
  assert.equal(r.ok, false);
  assert.equal(r.data, null);
  assert.match(r.error, /network down/);
});

test('stomach dies when GitHub discovery (repos + events) both fail', async () => {
  const r = await getStomach({ force: true, fetchFn: deadFetch, ...FAST, timezone: 'UTC' });
  assert.equal(r.ok, false);
  assert.equal(r.data, null);
  assert.match(r.error, /network down/);
});

/* ── the whole pet, all organs dead at once ────────────── */

const ok = (organ, data, extra = {}) => ({ organ, source: 'test', ok: true, data, error: null, fetchedAt: new Date().toISOString(), ...extra });
const healthy = () => ({
  heart: ok('heart', { priceUsd: 65000, change24hPct: 4.2 }),
  mood: ok('mood', { weatherCode: 0, condition: 'clear', temperatureC: 31, windKmh: 6, location: 'New Delhi, India' }),
  brain: ok('brain', { currentFact: { title: 'Octopus' }, memory: [{ title: 'Octopus' }] }),
  stomach: ok('stomach', { commitsToday: 4, pushesToday: 2, lastPushAt: new Date().toISOString(), user: 'Revaaa28' }),
  lungs: ok('lungs', { pm25: 8.2, pm10: 12, aqiUs: 30, aqiEu: 18, condition: 'clean', location: 'New Delhi, India' }),
});

async function killEverything() {
  const heart = await getHeart({ force: true, fetchFn: async () => res(429, {}), ...FAST });
  const mood = await getMood({ force: true, fetchFn: deadFetch, ...FAST, location: place });
  const lungs = await getLungs({ force: true, fetchFn: async () => res(503, {}), ...FAST, location: place, waqiToken: '' });
  const brain = await getBrain({ force: true, fetchFn: deadFetch, ...FAST });
  const stomach = await getStomach({ force: true, fetchFn: deadFetch, ...FAST, timezone: 'UTC' });
  return { heart, mood, lungs, brain, stomach };
}

test('all organs dead -> Pete limps, every part greys, breathing unknown', async () => {
  const readings = await killEverything();
  for (const [name, r] of Object.entries(readings)) {
    assert.equal(r.ok, false, `${name} should be dead`);
    assert.equal(r.data, null, `${name} must not serve invented data`);
  }
  const s = computeState(readings);
  assert.equal(s.limping, true);
  assert.equal(s.overall, 'limping');
  assert.deepEqual([...s.deadOrgans].sort(), ['brain', 'heart', 'lungs', 'mood', 'stomach']);
  assert.deepEqual([...s.greyParts].sort(), ['belly', 'chest', 'face', 'head', 'lungs']);
  assert.equal(s.scores.breathing, null);
  assert.match(s.summary, /limping/i);
});

test('all organs dead -> the diary records EVERY loss by name', async () => {
  const readings = await killEverything();
  const s = computeState(readings);
  const line = templateLine(s, readings);
  assert.match(line, /heart is silent/i);
  assert.match(line, /face is blank/i);
  assert.match(line, /head is quiet/i);
  assert.match(line, /belly is empty/i);
  assert.match(line, /lungs are silent/i);
  assert.match(line, /stitching around the dead/i);
  assert.match(line, /heart and mood and brain and stomach and lungs|dead heart/i);
});

/* ── one organ dead at a time: only its part greys ─────── */

test('each single dead organ greys ONLY its own part and the diary names it', async () => {
  const readings = await killEverything();
  const lossLine = {
    heart: /heart is silent/i,
    mood: /face is blank/i,
    lungs: /lungs are silent/i,
    brain: /head is quiet/i,
    stomach: /belly is empty/i,
  };
  const partFor = { heart: 'chest', mood: 'face', brain: 'head', stomach: 'belly', lungs: 'lungs' };
  const allParts = ['chest', 'face', 'head', 'belly', 'lungs'];
  for (const key of Object.keys(readings)) {
    const mixed = healthy();
    mixed[key] = readings[key];
    const s = computeState(mixed);
    assert.equal(s.limping, true, `${key} dead should make Pete limp`);
    assert.deepEqual(s.greyParts, [partFor[key]], `${key} dead should grey only ${partFor[key]}`);
    assert.deepEqual(s.deadOrgans, [key]);
    const line = templateLine(s, mixed);
    assert.match(line, lossLine[key], `diary must record the ${key} loss`);
    for (const other of Object.keys(lossLine)) {
      if (other !== key) assert.doesNotMatch(line, lossLine[other], `diary must NOT claim ${other} died`);
    }
    // No other part greys.
    assert.deepEqual(allParts.filter((p) => p !== partFor[key] && s.greyParts.includes(p)), []);
  }
});

test('diary never claims a dead face wears the weather', () => {
  const readings = healthy();
  readings.mood = { organ: 'mood', source: 'test', ok: false, data: null, error: 'Open-Meteo: fetch failed', fetchedAt: new Date().toISOString() };
  const s = computeState(readings);
  assert.equal(s.homeName, 'New Delhi, India'); // lungs still name the home
  const line = templateLine(s, readings);
  assert.match(line, /stitched lungs breathe its air/i);
  assert.doesNotMatch(line, /face wears its weather/i);
  assert.match(line, /face is blank/i);
});

test('getDiary stores the all-dead entry as an honestly-labelled template', async () => {
  const readings = await killEverything();
  const s = computeState(readings);
  const { entries, generated } = await getDiary(s, readings, { force: true, apiKey: null });
  assert.equal(generated, true);
  assert.equal(entries[0].source, 'template');
  assert.equal(entries[0].overall, 'limping');
  assert.match(entries[0].text, /heart is silent/i);
  assert.match(entries[0].text, /belly is empty/i);
});
