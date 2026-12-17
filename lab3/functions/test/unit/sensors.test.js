const test = require('node:test');
const assert = require('node:assert/strict');
const sensors = require('../../src/processor/sensors');
const { parseRecord } = require('../../src/processor/parse');
const { InvalidMeasurementError } = require('../../src/processor/errors');
const { normalizeUtc } = require('../../src/shared/time');

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≠ ${b}`);

test('температура: °F і K перераховуються у °C', () => {
  near(sensors.temperature.normalize({ value: 212, unit: 'F' }).value, 100);
  near(sensors.temperature.normalize({ value: 273.15, unit: 'K' }).value, 0);
  assert.equal(sensors.temperature.normalize({ value: 21, unit: 'C' }).unit, 'C');
});

test('температура: неможливі значення й одиниці відхиляються', () => {
  assert.throws(() => sensors.temperature.normalize({ value: -300, unit: 'C' }), InvalidMeasurementError);
  assert.throws(() => sensors.temperature.normalize({ value: 20, unit: 'X' }), InvalidMeasurementError);
});

test('температура: аномалії — вихід за діапазон і стрибок', () => {
  const { findAnomaly } = sensors.temperature;
  assert.equal(findAnomaly(120, 0), 'out_of_range');
  assert.equal(findAnomaly(25, 5.1), 'spike');
  assert.equal(findAnomaly(25, 0.1), null);
  assert.equal(findAnomaly(25, null), null); // перше вимірювання — порівнювати немає з чим
});

test('вологість: лише 0–100 %', () => {
  assert.equal(sensors.humidity.normalize({ value: 80, unit: '%' }).details.comfort, 'humid');
  for (const value of [-1, 101]) {
    assert.throws(() => sensors.humidity.normalize({ value, unit: '%' }), InvalidMeasurementError);
  }
  assert.equal(sensors.humidity.findAnomaly(60, -15), 'spike');
  assert.equal(sensors.humidity.findAnomaly(99.5, 0.1), 'condensation');
});

test('освітленість: клк у лк, рівень, стрибок за відношенням', () => {
  assert.deepEqual(sensors.light.normalize({ value: 1.5, unit: 'klx' }), { value: 1500, unit: 'lx', details: { level: 'overcast' } });
  assert.equal(sensors.light.normalize({ value: 0, unit: 'lx' }).details.level, 'dark');
  assert.throws(() => sensors.light.normalize({ value: -1, unit: 'lx' }), InvalidMeasurementError);
  const { findAnomaly } = sensors.light;
  assert.equal(findAnomaly(5000, 4600), 'spike'); // 400 -> 5000
  assert.equal(findAnomaly(400, -4600), 'spike'); // 5000 -> 400
  assert.equal(findAnomaly(420, 20), null);
  assert.equal(findAnomaly(0, 0), null);
});

test('камера: чужий або порожній ключ об\'єкта відхиляється без звернення до S3', async () => {
  await assert.rejects(sensors.camera.normalize({ sensor_id: 'cam-01', object_key: 'camera/cam-02/a.png' }), InvalidMeasurementError);
  await assert.rejects(sensors.camera.normalize({ sensor_id: 'cam-01' }), InvalidMeasurementError);
});

test('час: один формат, неіснуючі дати й не-UTC відхиляються', () => {
  assert.equal(normalizeUtc('2026-12-16T10:00:00Z'), '2026-12-16T10:00:00.000Z');
  assert.equal(normalizeUtc('2026-12-16T10:00:00.5Z'), '2026-12-16T10:00:00.500Z');
  for (const bad of ['2026-02-31T10:00:00Z', '2026-12-16T10:00:00+02:00', '2026-12-16', '', null]) {
    assert.equal(normalizeUtc(bad), null, String(bad));
  }
});

const body = {
  sensor_id: 'temp-01', sensor_type: 'temperature', value: 70, unit: 'F',
  location: { lat: 50.45, lon: 30.52 }, measured_at: '2026-12-16T10:00:00Z',
};
const record = (patch) => ({ messageId: 'm1', body: JSON.stringify({ ...body, ...patch }), attributes: {} });

test('розбір повідомлення: ключ вимірювання і відхилення некоректних полів', () => {
  assert.equal(parseRecord(record()).key, 'temp-01|2026-12-16T10:00:00.000Z');
  for (const patch of [
    { sensor_id: 'a b' }, { sensor_type: 'toString' }, { value: '70' }, { location: {} },
    { measured_at: 'вчора' }, { measured_at: new Date(Date.now() + 3600_000).toISOString() },
  ]) assert.throws(() => parseRecord(record(patch)), InvalidMeasurementError, JSON.stringify(patch));
  assert.throws(() => parseRecord({ messageId: 'm', body: '{' }), InvalidMeasurementError);
});
