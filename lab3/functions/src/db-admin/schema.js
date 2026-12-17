// Схема бази. Усі команди ідемпотентні, тож міграцію можна запускати повторно.
// Первинний ключ (sensor_id, measured_at) виконує дві ролі: не допускає дублів
// і є індексом для запиту «датчик + часовий діапазон» (docs/DATA.md).
module.exports = `
CREATE TABLE IF NOT EXISTS measurements (
  sensor_id    text             NOT NULL,
  measured_at  timestamptz      NOT NULL,
  sensor_type  text             NOT NULL CHECK (sensor_type IN ('temperature', 'humidity', 'light', 'camera')),
  value        double precision NOT NULL,
  unit         text             NOT NULL,
  raw_value    double precision NOT NULL,
  raw_unit     text             NOT NULL,
  delta        double precision,
  anomaly      text,
  details      jsonb            NOT NULL DEFAULT '{}',
  object_key   text,
  lat          double precision NOT NULL,
  lon          double precision NOT NULL,
  message_id   text             NOT NULL,
  received_at  timestamptz      NOT NULL,
  processed_at timestamptz      NOT NULL DEFAULT now(),
  PRIMARY KEY (sensor_id, measured_at),
  CHECK ((sensor_type = 'camera') = (object_key IS NOT NULL))
);
-- Аномалій мало, тому частковий індекс: малий і майже не сповільнює вставку
CREATE INDEX IF NOT EXISTS measurements_anomalies
  ON measurements (measured_at DESC) WHERE anomaly IS NOT NULL;
`;
