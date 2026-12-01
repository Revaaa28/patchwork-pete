'use strict';

// PROPERTY-BASED TESTS for src/state.js
//
// Uses fast-check to generate randomised organ readings in the real adapter
// shape and asserts five invariants over the state engine:
//
//   P1  overall is always one of the engine's known state strings
//   P2  every part score is either null (awaiting organ) or a number 0..100
//   P3  dead organ (ok:false, not awaiting) => Pete limps AND that part greys
//   P4  any awaiting organ => overall is 'awaiting-home', regardless of others
//   P5  determinism — same readings in => deep-equal state out

const test = require('node:test');
const assert = require('node:assert/strict');
const fc = require('fast-check');
const { computeState } = require('../src/state');

// ── Known constants from the engine ─────────────────────────────────────────

const KNOWN_OVERALL_STATES = [
  'awaiting-home', 'limping', 'smoky', 'gloomy', 'hungry', 'thriving', 'ok',
];

const MOOD_CONDITIONS = [
  'clear', 'partly-cloudy', 'cloudy', 'fog', 'drizzle', 'rain', 'snow', 'storm',
];

const AIR_CONDITIONS = ['clean', 'moderate', 'haze', 'severe-haze'];

// Organ-to-part mapping, mirroring the engine's parts array.
const PART_FOR = {
  heart: 'chest', mood: 'face', brain: 'head', stomach: 'belly', lungs: 'lungs',
};

// ── Building-block arbitraries ───────────────────────────────────────────────

// Generate ISO timestamps by picking an integer ms offset in a known-good
// epoch range, avoiding fc.date() which can produce invalid Date values
// during shrinking in fast-check v4.
const TS_MIN = new Date('2024-01-01').getTime(); // 1704067200000
const TS_MAX = new Date('2026-12-31').getTime(); // 1798588800000
const isoTimestamp = fc
  .integer({ min: TS_MIN, max: TS_MAX })
  .map((ms) => new Date(ms).toISOString());

const locationString = fc.oneof(
  fc.constant('New Delhi, India'),
  fc.constant('Tokyo, Japan'),
  fc.constant('Sydney, Australia'),
  fc.constant('São Paulo, Brazil'),
  fc.constant(null),
);

// ── Per-organ data arbitraries ───────────────────────────────────────────────

const heartData = fc.record({
  priceUsd: fc.float({ min: 1000, max: 150000, noNaN: true }),
  change24hPct: fc.float({ min: -50, max: 50, noNaN: true }),
});

const moodData = fc.record({
  weatherCode: fc.integer({ min: 0, max: 99 }),
  condition: fc.constantFrom(...MOOD_CONDITIONS),
  temperatureC: fc.float({ min: -40, max: 50, noNaN: true }),
  windKmh: fc.float({ min: 0, max: 200, noNaN: true }),
  location: locationString,
});

const brainData = fc.record({
  currentFact: fc.record({ title: fc.string({ minLength: 1, maxLength: 80 }) }),
  memory: fc.array(
    fc.record({ title: fc.string({ minLength: 1, maxLength: 80 }) }),
    { minLength: 0, maxLength: 20 },
  ),
});

const stomachData = fc.record({
  commitsToday: fc.integer({ min: 0, max: 30 }),
  pushesToday: fc.integer({ min: 0, max: 10 }),
  lastPushAt: fc.oneof(isoTimestamp, fc.constant(null)),
  user: fc.string({ minLength: 1, maxLength: 40 }),
});

const lungsData = fc.record({
  pm25: fc.float({ min: 0, max: 500, noNaN: true }),
  pm10: fc.float({ min: 0, max: 600, noNaN: true }),
  aqiUs: fc.integer({ min: 0, max: 500 }),
  aqiEu: fc.integer({ min: 0, max: 500 }),
  condition: fc.constantFrom(...AIR_CONDITIONS),
  location: locationString,
  fireHotspots24h: fc.oneof(
    fc.integer({ min: 0, max: 1000 }),
    fc.constant(null),
  ),
});

// ── Per-organ reading arbitraries ────────────────────────────────────────────
// Three modes: ok (live reading), awaiting (no home chosen), dead (failed).

function okReading(organ, dataArb) {
  return fc.record({
    organ: fc.constant(organ),
    source: fc.constantFrom(
      'test', 'CoinGecko', 'Open-Meteo', 'Wikipedia', 'GitHub', 'Coinbase',
    ),
    ok: fc.constant(true),
    data: dataArb,
    error: fc.constant(null),
    fetchedAt: isoTimestamp,
  });
}

function awaitingReading(organ) {
  return fc.record({
    organ: fc.constant(organ),
    source: fc.constant('test'),
    ok: fc.constant(false),
    awaiting: fc.constant(true),
    data: fc.constant(null),
    error: fc.constant(null),
    fetchedAt: isoTimestamp,
  });
}

function deadReading(organ) {
  return fc.record({
    organ: fc.constant(organ),
    source: fc.constant('test'),
    ok: fc.constant(false),
    data: fc.constant(null),
    error: fc.string({ minLength: 5, maxLength: 120 }),
    fetchedAt: isoTimestamp,
  });
}

// Organs that can await (mood, lungs): ok / awaiting / dead.
function awaitableReading(organ, dataArb) {
  return fc.oneof(
    { arbitrary: okReading(organ, dataArb), weight: 3 },
    { arbitrary: awaitingReading(organ), weight: 2 },
    { arbitrary: deadReading(organ), weight: 2 },
  );
}

// Organs that cannot await (heart, brain, stomach): ok / dead.
function normalReading(organ, dataArb) {
  return fc.oneof(
    { arbitrary: okReading(organ, dataArb), weight: 4 },
    { arbitrary: deadReading(organ), weight: 2 },
  );
}

// Full readings set — matches what real adapters return.
const readingsArb = fc.record({
  heart: normalReading('heart', heartData),
  mood: awaitableReading('mood', moodData),
  brain: normalReading('brain', brainData),
  stomach: normalReading('stomach', stomachData),
  lungs: awaitableReading('lungs', lungsData),
});

// ── Helpers ──────────────────────────────────────────────────────────────────

function isDead(reading) {
  return reading && !reading.ok && !reading.awaiting;
}

function isAwaiting(reading) {
  return reading && !reading.ok && reading.awaiting === true;
}

// ── P1: overall is always a known state string ────────────────────────────────

test('P1: overall state is always one of the known state strings', () => {
  fc.assert(
    fc.property(readingsArb, (readings) => {
      const s = computeState(readings);
      assert.ok(
        KNOWN_OVERALL_STATES.includes(s.overall),
        `Unexpected overall: "${s.overall}"`,
      );
    }),
    { numRuns: 500 },
  );
});

// ── P2: every part score is null or a number within 0..100 ───────────────────
// A null score is acceptable for dead or awaiting organs (the engine honestly
// reports unknown rather than inventing a number).

test('P2: every part score is null or a number in 0..100', () => {
  fc.assert(
    fc.property(readingsArb, (readings) => {
      const s = computeState(readings);
      for (const part of s.parts) {
        if (part.score === null) {
          // null = honestly unknown (dead or awaiting organ); that is fine.
          continue;
        }
        assert.equal(
          typeof part.score, 'number',
          `${part.key} score must be a number, got ${typeof part.score}`,
        );
        assert.ok(
          part.score >= 0,
          `${part.key} score ${part.score} is below 0`,
        );
        assert.ok(
          part.score <= 100,
          `${part.key} score ${part.score} exceeds 100`,
        );
      }
    }),
    { numRuns: 500 },
  );
});

// ── P3: dead organ => Pete limps AND that part greys ─────────────────────────
// A dead organ is ok:false and not awaiting.  The engine must set limping:true
// and include the organ's body-part in greyParts.

test('P3: a dead organ makes Pete limp and greys that organ\'s part', () => {
  fc.assert(
    fc.property(readingsArb, (readings) => {
      const s = computeState(readings);
      const organs = ['heart', 'mood', 'brain', 'stomach', 'lungs'];
      for (const organ of organs) {
        if (isDead(readings[organ])) {
          assert.equal(
            s.limping, true,
            `${organ} is dead but Pete is not limping`,
          );
          assert.ok(
            s.greyParts.includes(PART_FOR[organ]),
            `${organ} is dead but "${PART_FOR[organ]}" is not in greyParts: [${s.greyParts}]`,
          );
          assert.ok(
            s.deadOrgans.includes(organ),
            `${organ} is dead but missing from deadOrgans`,
          );
        }
      }
    }),
    { numRuns: 500 },
  );
});

// ── P4: any awaiting organ => overall is 'awaiting-home' ─────────────────────
// The awaiting-home state has the highest priority in the engine's overall
// decision chain, so it must win regardless of what the other organs report.

test('P4: any awaiting organ forces overall to awaiting-home', () => {
  fc.assert(
    fc.property(readingsArb, (readings) => {
      const hasAwaiting = ['heart', 'mood', 'brain', 'stomach', 'lungs']
        .some((k) => isAwaiting(readings[k]));
      if (!hasAwaiting) return; // nothing to assert; skip this sample
      const s = computeState(readings);
      assert.equal(
        s.overall, 'awaiting-home',
        `awaiting organ present but overall is "${s.overall}"`,
      );
      assert.equal(
        s.awaitingHome, true,
        'awaitingHome flag must be true when any organ is awaiting',
      );
    }),
    { numRuns: 500 },
  );
});

// ── P5: determinism — same readings produce deep-equal state ──────────────────
// computeState is a pure function.  Calling it twice with structurally
// identical readings must yield the same result.  We deep-clone the
// readings to rule out accidental mutation.

test('P5: computeState is deterministic — same readings in, same state out', () => {
  fc.assert(
    fc.property(readingsArb, (readings) => {
      // Deep-clone via JSON round-trip so the two calls share no object
      // references.  All values in a reading are JSON-safe (strings, numbers,
      // booleans, null, plain objects), so this is lossless.
      const clone = JSON.parse(JSON.stringify(readings));
      const a = computeState(readings);
      const b = computeState(clone);
      assert.deepEqual(a, b);
    }),
    { numRuns: 500 },
  );
});
