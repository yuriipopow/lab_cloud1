// POST /uploads {sensor_id, content_type, size_bytes} -> підписаний URL для PUT в S3 (завдання 7)
//
// У підпис входять тип, точний розмір і If-None-Match: *. Тому за цим URL можна завантажити
// лише заявлений файл і лише один раз: повторний PUT у той самий ключ S3 відхилить (412).
const { randomUUID } = require('node:crypto');
const { PutObjectCommand } = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
const { s3 } = require('../shared/aws');
const { json } = require('../shared/http');

const MAX_BYTES = 1024 * 1024;
const URL_TTL_SECONDS = 300;
const EXTENSIONS = { 'image/png': 'png', 'image/jpeg': 'jpg' };

exports.handler = async (event) => {
  let body;
  try { body = JSON.parse(event.body); } catch { return json(400, { message: 'Тіло запиту — не JSON' }); }

  const { sensor_id: sensorId, content_type: contentType, size_bytes: size } = body ?? {};
  const errors = [];
  if (typeof sensorId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(sensorId)) errors.push('sensor_id: 1–64 символи A–Z, a–z, 0–9, _ або -');
  if (!Object.hasOwn(EXTENSIONS, contentType)) errors.push(`content_type: ${Object.keys(EXTENSIONS).join(' або ')}`);
  if (!Number.isInteger(size) || size < 1 || size > MAX_BYTES) errors.push(`size_bytes: ціле число від 1 до ${MAX_BYTES}`);
  if (errors.length) return json(400, { message: 'Некоректний запит', errors });

  const day = new Date().toISOString().slice(0, 10);
  const key = `camera/${sensorId}/${day}/${randomUUID()}.${EXTENSIONS[contentType]}`;
  const url = await getSignedUrl(
    s3,
    new PutObjectCommand({
      Bucket: process.env.IMAGES_BUCKET, Key: key, ContentType: contentType, ContentLength: size, IfNoneMatch: '*',
    }),
    { expiresIn: URL_TTL_SECONDS, signableHeaders: new Set(['host', 'content-type', 'content-length', 'if-none-match']) },
  );
  console.log(JSON.stringify({ type: 'upload_url', sensor_id: sensorId, object_key: key, size_bytes: size }));
  return json(200, {
    object_key: key,
    upload_url: url,
    headers: { 'content-type': contentType, 'if-none-match': '*' }, // клієнт має надіслати саме їх
    expires_in: URL_TTL_SECONDS,
  });
};
