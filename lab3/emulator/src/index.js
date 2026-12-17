// Емулятор датчиків (лаб. 3, завдання 1 і 7).
//
// Кожен датчик працює незалежно у своєму циклі: виміряти -> надіслати окремим POST -> чекати
// interval_ms. Відповідь не чекаємо перед наступним вимірюванням: при періоді 20 мс
// час запиту до хмари (~50 мс) більший за період.
const { loadConfig } = require('./config');
const { createClient } = require('./client');
const { createGenerator, buildMessage } = require('./sensors');
const { createSnapshot } = require('./png');

let config;
try {
  config = loadConfig();
} catch (err) {
  console.error(`Помилка конфігурації: ${err.message}`);
  process.exit(2);
}

// Лічильники на кожен датчик: sent — прийнято приймачем (202), errors — не вдалося надіслати
const stats = new Map(config.sensors.map((s) => [s.id, { sent: 0, errors: 0, retries: 0, skipped: 0, inFlight: 0 }]));
const log = (record) => console.log(JSON.stringify({ time: new Date().toISOString(), ...record }));

let stopping = false;
let wake = () => {};
const stopped = new Promise((resolve) => { wake = resolve; });
function stop(reason) {
  if (stopping) return;
  stopping = true;
  log({ type: 'stopping', reason });
  wake();
}

function createSender(sensor, counters) {
  const client = createClient({
    apiUrl: config.api_url,
    apiKey: config.api_key,
    timeoutMs: config.request_timeout_ms,
    maxRetries: config.max_retries,
    onRetry: () => { counters.retries++; },
  });

  if (sensor.type === 'camera') {
    let frame = 0;
    return async () => {
      const measuredAt = new Date();
      const image = createSnapshot(frame++);
      // 1) підписаний URL  2) файл напряму в сховище  3) звичайне повідомлення з ключем об'єкта
      const upload = await client.requestUpload({
        sensor_id: sensor.id, content_type: 'image/png', size_bytes: image.length,
      });
      await client.uploadImage(upload.upload_url, upload.headers, image);
      await client.sendMeasurement(buildMessage(sensor, image.length, measuredAt, { object_key: upload.object_key }));
      log({ type: 'snapshot', sensor_id: sensor.id, object_key: upload.object_key, bytes: image.length });
    };
  }

  const next = createGenerator(sensor.type, { anomalyRate: config.anomaly_rate });
  return () => client.sendMeasurement(buildMessage(sensor, next()));
}

const inFlight = new Set();
let lastErrorLog = 0;

function runSensor(sensor) {
  const counters = stats.get(sensor.id);
  const send = createSender(sensor, counters);

  const tick = () => {
    if (stopping) return;
    // Наступне надсилання — не раніше ніж через interval_ms після цього
    setTimeout(tick, sensor.interval_ms);

    // Приймач не встигає: пропускаємо вимірювання, а не накопичуємо запити в пам'яті
    if (counters.inFlight >= config.max_in_flight) {
      counters.skipped++;
      return;
    }
    counters.inFlight++;
    const task = send()
      .then(() => { counters.sent++; })
      .catch((err) => {
        counters.errors++;
        // Не частіше одного повідомлення про помилку за секунду, щоб не залити журнал
        if (Date.now() - lastErrorLog > 1000) {
          lastErrorLog = Date.now();
          log({ type: 'error', sensor_id: sensor.id, error: err.cause?.code || err.message });
        }
      })
      .finally(() => { counters.inFlight--; inFlight.delete(task); });
    inFlight.add(task);
  };
  tick();
}

function report(type, seconds) {
  const sensors = Object.fromEntries([...stats].map(([id, { inFlight: _, ...c }]) => [id, c]));
  const total = { sent: 0, errors: 0 };
  for (const c of stats.values()) { total.sent += c.sent; total.errors += c.errors; }
  log({ type, seconds, sent: total.sent, errors: total.errors, per_second: Number((total.sent / seconds).toFixed(1)), sensors });
  return total;
}

async function main() {
  const startedAt = Date.now();
  const elapsed = () => Math.max(1, Math.round((Date.now() - startedAt) / 1000));
  log({
    type: 'started', api_url: config.api_url, duration_seconds: config.duration_seconds,
    sensors: config.sensors.map((s) => `${s.id} (${s.type}) кожні ${s.interval_ms} мс`),
  });

  process.on('SIGINT', () => stop('SIGINT'));
  process.on('SIGTERM', () => stop('SIGTERM'));
  const deadline = setTimeout(() => stop('duration'), config.duration_seconds * 1000);
  const ticker = setInterval(() => report('stats', elapsed()), config.stats_interval_seconds * 1000);

  config.sensors.forEach(runSensor);
  await stopped;
  clearTimeout(deadline);
  clearInterval(ticker);
  const seconds = elapsed();
  await Promise.allSettled(inFlight); // дочекатися вже надісланих запитів
  const total = report('finished', seconds);
  process.exit(total.sent === 0 ? 1 : 0);
}

main();
