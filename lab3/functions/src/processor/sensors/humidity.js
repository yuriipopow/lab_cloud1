// Відносна вологість: лише 0–100 %, позначення конденсації/сухості, різкий стрибок.
const { InvalidMeasurementError } = require('../errors');

const MAX_STEP = 10; // відсоткових пунктів між сусідніми вимірюваннями

module.exports = {
  normalize({ value, unit }) {
    if (unit !== '%') throw new InvalidMeasurementError(`humidity: невідома одиниця «${unit}»`);
    if (value < 0 || value > 100) throw new InvalidMeasurementError(`humidity: ${value} % поза межами 0–100`);
    const comfort = value < 30 ? 'dry' : value > 70 ? 'humid' : 'normal';
    return { value, unit: '%', details: { comfort } };
  },
  findAnomaly(value, delta) {
    if (value >= 99) return 'condensation';
    if (delta !== null && Math.abs(delta) > MAX_STEP) return 'spike';
    return null;
  },
};
