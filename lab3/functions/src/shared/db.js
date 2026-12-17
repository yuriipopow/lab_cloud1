// З'єднання з PostgreSQL для Lambda.
//
// Екземпляр функції обробляє лише один виклик одночасно, тому йому досить одного
// з'єднання (max: 1). Пул створюється поза обробником і живе між «теплими» викликами.
// Отже, з'єднань до бази не більше, ніж одночасних екземплярів функцій (docs/DATA.md).
const fs = require('node:fs');
const { Pool } = require('pg');

let pool;
function getPool() {
  if (!pool) {
    pool = new Pool({
      host: process.env.DB_HOST,
      port: Number(process.env.DB_PORT || 5432),
      user: process.env.DB_USER,
      password: process.env.DB_PASSWORD,
      database: process.env.DB_NAME,
      max: 1,
      idleTimeoutMillis: 0, // між викликами середовище «заморожене», таймери пулу не потрібні
      connectionTimeoutMillis: 5000,
      keepAlive: true,
      // TLS із перевіркою сертифіката RDS; кореневі CA Amazon вбудовані в середовище Lambda
      ssl: process.env.DB_SSL_CA ? { ca: fs.readFileSync(process.env.DB_SSL_CA, 'utf8') } : false,
    });
    // База закрила неактивне з'єднання: без обробника ця подія завершила б процес
    pool.on('error', (err) => console.warn(JSON.stringify({ type: 'db_idle_error', error: err.message })));
  }
  return pool;
}

const CONNECTION_LOST = /terminated|ECONNRESET|EPIPE|not queryable/i;

// Після «замороження» з'єднання могло обірватися. Один повтор на новому з'єднанні безпечний:
// усі запити функцій — читання або ідемпотентна вставка.
async function query(text, params) {
  try {
    return await getPool().query(text, params);
  } catch (err) {
    if (!CONNECTION_LOST.test(`${err.code} ${err.message}`)) throw err;
    return getPool().query(text, params);
  }
}

const close = async () => { if (pool) { await pool.end(); pool = undefined; } };

module.exports = { query, close };
