// GET /sensors/{sensor_id}/history?from&to&limit&source (завдання 4, 6, 7)
// source=sql (за замовчуванням) — оброблені дані з PostgreSQL; source=nosql — первинні з DynamoDB.
const { QueryCommand } = require('@aws-sdk/lib-dynamodb');
const { GetObjectCommand } = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
const { dynamo, s3 } = require('../shared/aws');
const db = require('../shared/db');
const { normalizeUtc } = require('../shared/time');
const { json } = require('../shared/http');

const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 1000;
const URL_TTL_SECONDS = 600;

function parseQuery(event) {
  const errors = [];
  const sensorId = event.pathParameters?.sensor_id || '';
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(sensorId)) errors.push('sensor_id: 1–64 символи A–Z, a–z, 0–9, _ або -');

  const q = event.queryStringParameters || {};
  const time = (name, fallback) => {
    if (q[name] === undefined) return fallback;
    const value = normalizeUtc(q[name]);
    if (!value) errors.push(`${name}: очікується час ISO 8601 в UTC, наприклад 2026-12-16T10:00:00Z`);
    return value;
  };
  const from = time('from', '1970-01-01T00:00:00.000Z');
  const to = time('to', new Date().toISOString());
  if (from && to && from > to) errors.push('from має бути не пізніше за to');

  const limit = q.limit === undefined ? DEFAULT_LIMIT : Number(q.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) errors.push(`limit: ціле число від 1 до ${MAX_LIMIT}`);
  const source = q.source ?? 'sql';
  if (!['sql', 'nosql'].includes(source)) errors.push('source: sql або nosql');
  return { errors, sensorId, from, to, limit, source };
}

async function fromSql({ sensorId, from, to, limit }) {
  const { rows } = await db.query(
    `SELECT sensor_id, sensor_type, value, unit, raw_value, raw_unit, delta, anomaly, details,
            object_key, lat, lon, measured_at, processed_at
       FROM measurements
      WHERE sensor_id = $1 AND measured_at BETWEEN $2 AND $3
      ORDER BY measured_at DESC
      LIMIT $4`,
    [sensorId, from, to, limit],
  );
  return rows.map(({ lat, lon, object_key: objectKey, ...row }) => ({
    ...row, location: { lat, lon }, ...(objectKey ? { object_key: objectKey } : {}),
  }));
}

async function fromNoSql({ sensorId, from, to, limit }) {
  const { Items } = await dynamo.send(new QueryCommand({
    TableName: process.env.RAW_TABLE,
    KeyConditionExpression: 'sensor_id = :id AND measured_at BETWEEN :from AND :to',
    ExpressionAttributeValues: { ':id': sensorId, ':from': from, ':to': to },
    ScanIndexForward: false, // від найновіших до найстаріших
    Limit: limit,
  }));
  return Items.map((i) => ({ ...i.payload, measured_at: i.measured_at, received_at: i.received_at }));
}

// Підпис обчислюється локально, без звернення до S3
async function addImageUrl(item) {
  if (!item.object_key) return item;
  const command = new GetObjectCommand({ Bucket: process.env.IMAGES_BUCKET, Key: item.object_key });
  return {
    ...item,
    image_url: await getSignedUrl(s3, command, { expiresIn: URL_TTL_SECONDS }),
    image_url_expires_at: new Date(Date.now() + URL_TTL_SECONDS * 1000).toISOString(),
  };
}

exports.handler = async (event) => {
  const query = parseQuery(event);
  if (query.errors.length) return json(400, { message: 'Некоректний запит', errors: query.errors });
  try {
    const items = await (query.source === 'nosql' ? fromNoSql(query) : fromSql(query));
    console.log(JSON.stringify({ type: 'history', sensor_id: query.sensorId, source: query.source, returned: items.length }));
    return json(200, await Promise.all(items.map(addImageUrl)));
  } catch (err) {
    console.error(JSON.stringify({ type: 'history_failed', error: err.message }));
    return json(500, { message: 'Внутрішня помилка' }); // деталі лише в журналі
  }
};
