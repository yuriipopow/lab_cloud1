// Генератори значень. Кожен датчик — випадкове блукання з поверненням до середнього:
// сусідні вимірювання близькі, як у справжнього датчика. Зрідка (anomaly_rate) додається
// різкий стрибок, щоб обробник мав що позначити як аномалію.

const MODELS = {
  // Датчик температури передає °F: обробник перераховує їх у °C
  temperature: { mean: 71.6, step: 0.15, pull: 0.01, min: -40, max: 185, spike: 30, digits: 2 },
  humidity: { mean: 55, step: 0.3, pull: 0.01, min: 0, max: 100, spike: 25, digits: 1 },
  light: { mean: 420, step: 6, pull: 0.01, min: 0, max: 100000, spike: 5000, digits: 0 },
};

function createGenerator(type, { anomalyRate = 0, random = Math.random } = {}) {
  const m = MODELS[type];
  let current = m.mean;
  return function next() {
    current += (random() - 0.5) * 2 * m.step + (m.mean - current) * m.pull;
    const value = random() < anomalyRate ? current + m.spike : current;
    return Number(Math.min(m.max, Math.max(m.min, value)).toFixed(m.digits));
  };
}

// Формат повідомлення однаковий для всіх типів (docs/INGEST.md)
function buildMessage(sensor, value, measuredAt = new Date(), extra = {}) {
  return {
    sensor_id: sensor.id,
    sensor_type: sensor.type,
    value,
    unit: sensor.unit,
    location: { lat: sensor.location.lat, lon: sensor.location.lon },
    measured_at: measuredAt.toISOString(), // завжди UTC, з мілісекундами
    ...extra,
  };
}

module.exports = { createGenerator, buildMessage, MODELS };
