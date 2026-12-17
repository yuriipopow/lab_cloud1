// Освітленість: перерахунок клк у лк, рівень освітлення, різка зміна у кілька разів.
// Діапазон освітленості — кілька порядків, тому порівнюємо відношення, а не різницю.
const { InvalidMeasurementError } = require('../errors');

const TO_LUX = { lx: 1, klx: 1000 };
const MAX_LUX = 200_000; // пряме сонце — близько 100 000 лк
const LEVELS = [[10, 'dark'], [200, 'dim'], [1000, 'indoor'], [10_000, 'overcast'], [Infinity, 'daylight']];
const MAX_RATIO = 5;

module.exports = {
  normalize({ value, unit }) {
    const factor = TO_LUX[unit];
    if (!factor) throw new InvalidMeasurementError(`light: невідома одиниця «${unit}»`);
    if (value < 0) throw new InvalidMeasurementError(`light: від'ємна освітленість ${value}`);
    const lux = value * factor;
    return { value: lux, unit: 'lx', details: { level: LEVELS.find(([max]) => lux < max)[1] } };
  },
  findAnomaly(value, delta) {
    if (value > MAX_LUX) return 'out_of_range';
    if (delta !== null) {
      const previous = Math.max(value - delta, 1); // не менше 1 лк: у темряві не ділимо на нуль
      const ratio = Math.max(value, 1) / previous;
      if (ratio > MAX_RATIO || ratio < 1 / MAX_RATIO) return 'spike';
    }
    return null;
  },
};
