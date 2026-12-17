// Розбір повідомлення з черги. Шлюз уже перевірив схему, але обробник не покладається на це:
// у чергу можна написати й напряму, а один некоректний рядок зіпсував би вставку всієї пачки.
const { normalizeUtc } = require('../shared/time');
const { InvalidMeasurementError } = require('./errors');
const sensors = require('./sensors');

const MAX_CLOCK_SKEW_MS = 5 * 60 * 1000;
const inRange = (v, limit) => Number.isFinite(v) && Math.abs(v) <= limit;

function parseRecord(record) {
  const fail = (reason) => { throw new InvalidMeasurementError(reason); };
  let body;
  try { body = JSON.parse(record.body); } catch { fail('тіло повідомлення — не JSON'); }
  if (body === null || typeof body !== 'object') fail('тіло повідомлення — не об\'єкт');

  if (!/^[A-Za-z0-9_-]{1,64}$/.test(body.sensor_id)) fail('некоректний sensor_id');
  if (!Object.hasOwn(sensors, body.sensor_type)) fail(`невідомий sensor_type «${body.sensor_type}»`);
  if (!Number.isFinite(body.value)) fail('value — не число');
  if (typeof body.unit !== 'string') fail('unit — не рядок');
  if (!inRange(body.location?.lat, 90) || !inRange(body.location?.lon, 180)) fail('некоректні координати');
  const measuredAt = normalizeUtc(body.measured_at);
  if (!measuredAt) fail('measured_at — не час ISO 8601 в UTC');
  if (Date.parse(measuredAt) > Date.now() + MAX_CLOCK_SKEW_MS) fail('measured_at у майбутньому');

  return {
    messageId: record.messageId,
    // Час, коли SQS прийняла повідомлення: різниця з «зараз» — затримка конвеєра
    receivedAt: new Date(Number(record.attributes?.SentTimestamp || Date.now())).toISOString(),
    body,
    measuredAt,
    key: `${body.sensor_id}|${measuredAt}`, // природний ключ вимірювання
  };
}

module.exports = { parseRecord };
