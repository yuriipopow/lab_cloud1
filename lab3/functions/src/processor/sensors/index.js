// Диспетчер: sensor_type -> модуль обробки. Новий тип датчика = новий файл і рядок тут.
//   normalize(message)        -> { value, unit, details, objectKey? } або InvalidMeasurementError
//   findAnomaly(value, delta) -> причина аномалії або null
module.exports = {
  temperature: require('./temperature'),
  humidity: require('./humidity'),
  light: require('./light'),
  camera: require('./camera'),
};
