// Температура: перерахунок °F/K у °C, фізична межа, робочий діапазон, різкий стрибок.
const { InvalidMeasurementError } = require('../errors');

const TO_CELSIUS = {
  C: (v) => v,
  F: (v) => ((v - 32) * 5) / 9,
  K: (v) => v - 273.15,
};
const ABSOLUTE_ZERO = -273.15;
const WORKING_RANGE = [-40, 85]; // типовий промисловий діапазон датчика
const MAX_STEP = 5; // °C між сусідніми вимірюваннями

module.exports = {
  normalize({ value, unit }) {
    const convert = TO_CELSIUS[unit];
    if (!convert) throw new InvalidMeasurementError(`temperature: невідома одиниця «${unit}»`);
    const celsius = convert(value);
    if (celsius < ABSOLUTE_ZERO) throw new InvalidMeasurementError(`temperature: ${value} ${unit} нижче абсолютного нуля`);
    return { value: celsius, unit: 'C', details: {} };
  },
  findAnomaly(value, delta) {
    if (value < WORKING_RANGE[0] || value > WORKING_RANGE[1]) return 'out_of_range';
    if (delta !== null && Math.abs(delta) > MAX_STEP) return 'spike';
    return null;
  },
};
