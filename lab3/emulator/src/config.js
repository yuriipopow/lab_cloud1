// Конфігурація: config.json (датчики, тривалість) + змінні середовища (адреса, ключ, частоти).
// Ключ доступу лише у змінній середовища, щоб він не потрапив у репозиторій.
const fs = require('node:fs');
const path = require('node:path');

// Межі періоду надсилання, мс. Нижня межа 20 мс — вимога лабораторної (безкоштовні ліміти).
const LIMITS = {
  temperature: [20, 100],
  humidity: [20, 100],
  light: [20, 100],
  camera: [10_000, 30_000],
};

function loadConfig(env = process.env) {
  const file = env.CONFIG_FILE || path.join(__dirname, '..', 'config.json');
  const config = JSON.parse(fs.readFileSync(file, 'utf8'));

  if (!env.API_URL) throw new Error('Не задано API_URL — адресу приймача');
  if (!env.API_KEY) throw new Error('Не задано API_KEY — ключ доступу до приймача');
  config.api_url = env.API_URL.replace(/\/+$/, '');
  config.api_key = env.API_KEY;
  if (env.DURATION_SECONDS) config.duration_seconds = Number(env.DURATION_SECONDS);
  if (!(config.duration_seconds > 0)) throw new Error('duration_seconds має бути додатним числом');

  if (env.CAMERA_ENABLED === 'false') {
    config.sensors = config.sensors.filter((s) => s.type !== 'camera');
  }

  for (const sensor of config.sensors) {
    const limits = LIMITS[sensor.type];
    if (!limits) throw new Error(`${sensor.id}: невідомий тип датчика «${sensor.type}»`);

    // Частоту типу можна перевизначити без зміни файлу: TEMPERATURE_INTERVAL_MS=20
    const override = env[`${sensor.type.toUpperCase()}_INTERVAL_MS`];
    if (override) sensor.interval_ms = Number(override);

    const [min, max] = limits;
    if (!(sensor.interval_ms >= min && sensor.interval_ms <= max)) {
      throw new Error(`${sensor.id}: interval_ms має бути від ${min} до ${max} мс, задано ${sensor.interval_ms}`);
    }
  }
  return config;
}

module.exports = { loadConfig, LIMITS };
