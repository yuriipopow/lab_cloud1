const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const { loadConfig } = require('../src/config');
const { createGenerator, buildMessage, MODELS } = require('../src/sensors');
const { createSnapshot } = require('../src/png');

const env = { API_URL: 'http://localhost:8080/', API_KEY: 'k' };

test('конфігурація: три типи датчиків і камера, адреса без кінцевого слеша', () => {
  const c = loadConfig(env);
  assert.deepEqual(c.sensors.map((s) => s.type), ['temperature', 'humidity', 'light', 'camera']);
  assert.equal(c.api_url, 'http://localhost:8080');
  assert.equal(new Set(c.sensors.map((s) => s.interval_ms)).size, 4); // у кожного своя частота
});

test('конфігурація: період менше 20 мс відхиляється', () => {
  assert.throws(() => loadConfig({ ...env, LIGHT_INTERVAL_MS: '19' }), /від 20 до 100/);
  assert.equal(loadConfig({ ...env, LIGHT_INTERVAL_MS: '20' }).sensors[2].interval_ms, 20);
});

test('конфігурація: без адреси або ключа емулятор не стартує', () => {
  assert.throws(() => loadConfig({ API_KEY: 'k' }), /API_URL/);
  assert.throws(() => loadConfig({ API_URL: 'http://x' }), /API_KEY/);
});

test('значення датчиків лишаються у фізичних межах', () => {
  for (const type of Object.keys(MODELS)) {
    const next = createGenerator(type, { anomalyRate: 0.05 });
    for (let i = 0; i < 5000; i++) {
      const v = next();
      assert.ok(v >= MODELS[type].min && v <= MODELS[type].max, `${type}: ${v}`);
    }
  }
});

test('повідомлення містить усі поля, час — ISO 8601 UTC', () => {
  const [sensor] = loadConfig(env).sensors;
  const m = buildMessage(sensor, 70.1, new Date('2026-12-16T10:00:00.123Z'));
  assert.deepEqual(m, {
    sensor_id: 'temp-01', sensor_type: 'temperature', value: 70.1, unit: 'F',
    location: { lat: 50.4501, lon: 30.5234 }, measured_at: '2026-12-16T10:00:00.123Z',
  });
});

test('знімок камери — коректний PNG до 1 МБ', () => {
  const png = createSnapshot(3, 64, 48);
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
  const idatLength = png.readUInt32BE(33);
  const pixels = zlib.inflateSync(png.subarray(41, 41 + idatLength));
  assert.equal(pixels.length, (64 * 3 + 1) * 48);
  assert.ok(createSnapshot(0).length < 1024 * 1024);
});
