// Функція-диспетчер (завдання 3). Тригер — черга SQS, пачка до 50 повідомлень.
//
// 1) розбір і перевірка  2) первинні дані в DynamoDB  3) обробка за sensor_type
// 4) відхилення від попереднього вимірювання й аномалії  5) вставка пачки в PostgreSQL
//
// Відповідь batchItemFailures: у чергу повертаються лише ті повідомлення, які не вдалося
// обробити; після 3 спроб SQS переносить їх у DLQ. Якщо недоступна база або DynamoDB,
// функція завершується винятком і повторюється вся пачка — це безпечно, запис ідемпотентний.
const { parseRecord } = require('./parse');
const { InvalidMeasurementError } = require('./errors');
const { saveRaw } = require('./raw-store');
const { findPrevious, insertMeasurements } = require('./repository');
const sensors = require('./sensors');

const MAX_GAP_MS = 60_000; // старіше вимірювання не вважаємо «попереднім»
const round = (v) => Number(v.toFixed(3));

function addDeltas(items, previous) {
  for (const item of items) { // items упорядковані за measured_at
    const { sensor_id: id, sensor_type: type } = item.body;
    const at = Date.parse(item.measuredAt);
    const last = previous.get(id);
    item.delta = last && at - last.at <= MAX_GAP_MS ? round(item.value - last.value) : null;
    item.anomaly = sensors[type].findAnomaly(item.value, item.delta);
    previous.set(id, { value: item.value, at });
  }
}

const toRow = (item) => ({
  sensor_id: item.body.sensor_id,
  measured_at: item.measuredAt,
  sensor_type: item.body.sensor_type,
  value: item.value,
  unit: item.unit,
  raw_value: item.body.value,
  raw_unit: item.body.unit,
  delta: item.delta,
  anomaly: item.anomaly,
  details: item.details,
  object_key: item.objectKey ?? null,
  lat: item.body.location.lat,
  lon: item.body.location.lon,
  message_id: item.messageId,
  received_at: item.receivedAt,
});

exports.handler = async (event) => {
  const failures = [];
  const reject = (record, err) => {
    failures.push({ itemIdentifier: record.messageId });
    console.error(JSON.stringify({
      type: 'message_failed',
      message_id: record.messageId,
      receive_count: Number(record.attributes?.ApproximateReceiveCount || 1),
      permanent: err instanceof InvalidMeasurementError,
      reason: err.message,
    }));
  };

  // 1. Розбір. Однакові вимірювання в межах пачки лишаємо один раз.
  const unique = new Map();
  let parsed = 0;
  for (const record of event.Records) {
    try {
      const item = { ...parseRecord(record), record };
      parsed++;
      if (!unique.has(item.key)) unique.set(item.key, item);
    } catch (err) { reject(record, err); }
  }

  // 2. Первинний вигляд зберігаємо до обробки: він потрібен і для вимірювань, що підуть у DLQ
  if (unique.size) await saveRaw([...unique.values()]);

  // 3. Обробка за типом датчика
  const ready = [];
  await Promise.all([...unique.values()].map(async (item) => {
    try {
      const result = await sensors[item.body.sensor_type].normalize(item.body);
      ready.push({ ...item, ...result, value: round(result.value) });
    } catch (err) { reject(item.record, err); }
  }));

  // 4–5. Відхилення, аномалії, запис
  let inserted = 0;
  if (ready.length) {
    ready.sort((a, b) => (a.measuredAt < b.measuredAt ? -1 : 1));
    const first = new Map();
    for (const item of ready) if (!first.has(item.body.sensor_id)) first.set(item.body.sensor_id, item.measuredAt);
    addDeltas(ready, await findPrevious(first));
    inserted = await insertMeasurements(ready.map(toRow));
  }

  const byType = {};
  for (const { body } of ready) byType[body.sensor_type] = (byType[body.sensor_type] || 0) + 1;
  console.log(JSON.stringify({
    type: 'batch',
    received: event.Records.length,
    inserted,
    duplicates: parsed - unique.size + ready.length - inserted,
    failed: failures.length,
    anomalies: ready.filter((i) => i.anomaly).length,
    by_type: byType,
    max_lag_ms: Math.max(0, ...ready.map((i) => Date.now() - Date.parse(i.receivedAt))),
  }));
  return { batchItemFailures: failures };
};
