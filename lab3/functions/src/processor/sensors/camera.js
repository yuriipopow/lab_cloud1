// Камера: у повідомленні лише ключ об'єкта. Перевіряємо, що файл справді завантажено,
// що він належить цьому датчику і що це зображення до 1 МБ. Сам файл функція не читає.
const { HeadObjectCommand } = require('@aws-sdk/client-s3');
const { s3 } = require('../../shared/aws');
const { InvalidMeasurementError } = require('../errors');

const MAX_BYTES = 1024 * 1024;

module.exports = {
  async normalize({ sensor_id: sensorId, object_key: key }) {
    if (typeof key !== 'string' || !key.startsWith(`camera/${sensorId}/`)) {
      throw new InvalidMeasurementError(`camera: object_key не належить датчику ${sensorId}`);
    }
    let head;
    try {
      head = await s3.send(new HeadObjectCommand({ Bucket: process.env.IMAGES_BUCKET, Key: key }));
    } catch (err) {
      if (err.$metadata?.httpStatusCode === 404) throw new InvalidMeasurementError(`camera: об'єкта ${key} немає у сховищі`);
      throw err; // тимчасова помилка S3 — повідомлення обробиться повторно
    }
    if (head.ContentLength > MAX_BYTES || !head.ContentType?.startsWith('image/')) {
      throw new InvalidMeasurementError(`camera: ${key} — не зображення до 1 МБ`);
    }
    return { value: head.ContentLength, unit: 'byte', details: { content_type: head.ContentType }, objectKey: key };
  },
  // Розмір знімка з попереднім не порівнюємо: змістовний сигнал тут — майже порожній кадр
  findAnomaly: (bytes) => (bytes < 1024 ? 'empty_frame' : null),
};
