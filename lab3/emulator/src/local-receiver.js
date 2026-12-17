// Локальний приймач для перевірки емулятора без хмари (завдання 1).
// Перевіряє ключ і обов'язкові поля, відповідає 202/400/403 і рахує повідомлення за датчиками.
// Повний локальний конвеєр (черга, обробник, бази) — functions/local/gateway.js.
const http = require('node:http');
const { randomUUID } = require('node:crypto');

const PORT = Number(process.env.PORT || 8080);
const API_KEY = process.env.API_KEY || 'local-key';
const FIELDS = {
  sensor_id: 'string', sensor_type: 'string', value: 'number', unit: 'string', location: 'object', measured_at: 'string',
};

const counts = {};
const server = http.createServer(async (req, res) => {
  const reply = (status, body) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  let raw = '';
  for await (const part of req) raw += part;

  if (req.headers['x-api-key'] !== API_KEY) return reply(403, { message: 'Forbidden' });
  if (req.method !== 'POST' || !req.url.endsWith('/measurements')) return reply(404, { message: 'Not found' });
  let body;
  try { body = JSON.parse(raw); } catch { return reply(400, { message: 'Invalid JSON' }); }
  const wrong = Object.entries(FIELDS).filter(([name, type]) => typeof body?.[name] !== type).map(([name]) => name);
  if (wrong.length) return reply(400, { message: `Відсутні або некоректні поля: ${wrong.join(', ')}` });

  counts[body.sensor_id] = (counts[body.sensor_id] || 0) + 1;
  return reply(202, { status: 'accepted', message_id: randomUUID() });
});

server.listen(PORT, () => console.log(`Локальний приймач: http://localhost:${PORT} (API_KEY=${API_KEY})`));
setInterval(() => console.log('Отримано:', JSON.stringify(counts)), 5000).unref();
