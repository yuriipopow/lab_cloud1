// Запити до PostgreSQL. Пачка вставляється одним запитом: 1 звернення до бази замість 50.
const db = require('../shared/db');

// Останнє збережене вимірювання кожного датчика перед початком пачки (пошук за первинним ключем)
async function findPrevious(firstBySensor) {
  const input = [...firstBySensor].map(([sensor_id, first_at]) => ({ sensor_id, first_at }));
  const { rows } = await db.query(
    `SELECT s.sensor_id, p.value, p.measured_at
       FROM jsonb_to_recordset($1::jsonb) AS s(sensor_id text, first_at timestamptz)
      CROSS JOIN LATERAL (
        SELECT value, measured_at FROM measurements m
         WHERE m.sensor_id = s.sensor_id AND m.measured_at < s.first_at
         ORDER BY m.measured_at DESC LIMIT 1) AS p`,
    [JSON.stringify(input)],
  );
  return new Map(rows.map((r) => [r.sensor_id, { value: r.value, at: r.measured_at.getTime() }]));
}

// Ідемпотентність: ON CONFLICT DO NOTHING за первинним ключем (sensor_id, measured_at).
// Повертає кількість справді нових рядків.
async function insertMeasurements(rows) {
  const { rowCount } = await db.query(
    `INSERT INTO measurements (sensor_id, measured_at, sensor_type, value, unit, raw_value, raw_unit,
                               delta, anomaly, details, object_key, lat, lon, message_id, received_at)
     SELECT sensor_id, measured_at, sensor_type, value, unit, raw_value, raw_unit,
            delta, anomaly, details, object_key, lat, lon, message_id, received_at
       FROM jsonb_to_recordset($1::jsonb) AS r(
            sensor_id text, measured_at timestamptz, sensor_type text, value float8, unit text,
            raw_value float8, raw_unit text, delta float8, anomaly text, details jsonb, object_key text,
            lat float8, lon float8, message_id text, received_at timestamptz)
     ON CONFLICT (sensor_id, measured_at) DO NOTHING`,
    [JSON.stringify(rows)],
  );
  return rowCount;
}

module.exports = { findPrevious, insertMeasurements };
