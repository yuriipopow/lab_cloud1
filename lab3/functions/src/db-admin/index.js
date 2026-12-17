// Службова функція: база в приватній мережі, з комп'ютера до неї не під'єднатися.
// {"action":"migrate"} — створити схему (викликає Terraform)
// {"action":"stats"}   — наповнення бази (для демонстрації)
// До API Gateway не під'єднана: викликати може лише той, хто має права IAM в акаунті.
const db = require('../shared/db');
const schema = require('./schema');

const actions = {
  async migrate() {
    await db.query(schema);
    return { status: 'ok' };
  },
  async stats() {
    const sensors = await db.query(
      `SELECT sensor_id, sensor_type, count(*)::int AS rows, count(anomaly)::int AS anomalies,
              min(measured_at) AS first_at, max(measured_at) AS last_at,
              round(avg(extract(epoch FROM processed_at - received_at) * 1000))::int AS avg_lag_ms
         FROM measurements GROUP BY sensor_id, sensor_type ORDER BY sensor_id`,
    );
    const connections = await db.query(
      `SELECT count(*)::int AS open, current_setting('max_connections')::int AS max
         FROM pg_stat_activity WHERE datname = current_database()`,
    );
    return { sensors: sensors.rows, connections: connections.rows[0] };
  },
};

exports.handler = async (event) => {
  if (!Object.hasOwn(actions, event.action)) throw new Error(`Невідома дія: ${event.action}`);
  return actions[event.action]();
};
