// Наскрізний тест: однаково працює локально (npm run local) і проти хмари.
//   API_URL=… API_KEY=… npm run test:e2e
const test = require('node:test');
const assert = require('node:assert/strict');
const { createSnapshot } = require('../../../emulator/src/png');

const API_URL = (process.env.API_URL || 'http://localhost:8080/v1').replace(/\/+$/, '');
const API_KEY = process.env.API_KEY || 'local-key';
const run = Date.now().toString(36); // унікальні датчики на кожен запуск
const location = { lat: 50.45, lon: 30.52 };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function call(method, path, body, headers = {}) {
  const res = await fetch(API_URL + path, {
    method,
    headers: { 'x-api-key': API_KEY, ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
    body: body && JSON.stringify(body),
  });
  const text = await res.text();
  let parsed;
  try { parsed = JSON.parse(text); } catch { assert.fail(`${method} ${path}: відповідь ${res.status} — не JSON: ${text}`); }
  return { status: res.status, body: parsed };
}
const send = (message) => call('POST', '/measurements', { location, ...message });
const history = (id, query = '') => call('GET', `/sensors/${id}/history${query}`);

async function waitFor(check, timeoutMs = 40_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const result = await check();
    if (result) return result;
    if (Date.now() > deadline) assert.fail('не дочекалися результату обробки');
    await sleep(500);
  }
}
const waitForRows = (id, n, query = '') =>
  waitFor(async () => { const r = await history(id, query); return r.status === 200 && r.body.length >= n && r.body; });

test('приймач: 403 без ключа або з чужим ключем', async () => {
  assert.equal((await call('POST', '/measurements', {}, { 'x-api-key': '' })).status, 403);
  assert.equal((await call('GET', '/sensors/x/history', undefined, { 'x-api-key': 'wrong' })).status, 403);
});

test('приймач: 400 з описом помилки', async () => {
  const good = { sensor_id: `bad-${run}`, sensor_type: 'humidity', value: 50, unit: '%', measured_at: new Date().toISOString() };
  for (const [field, patch] of [
    ['value', { value: undefined }],
    ['sensor_type', { sensor_type: 'pressure' }],
    ['value', { value: '50' }],
    ['measured_at', { measured_at: '16.12.2026' }],
    ['object_key', { sensor_type: 'camera' }],
  ]) {
    const { status, body } = await send({ ...good, ...patch });
    assert.equal(status, 400, JSON.stringify({ patch, body }));
    assert.ok(body.details?.length > 5, `немає опису помилки для ${field}: ${JSON.stringify(body)}`);
  }
});

test('три типи датчиків: обробка, порядок, limit, from/to', async () => {
  const t0 = Date.now() - 10_000;
  const at = (i) => new Date(t0 + i * 100).toISOString();
  const temp = `t-${run}`;
  for (const [i, value] of [68, 68.2, 104].entries()) {
    const r = await send({ sensor_id: temp, sensor_type: 'temperature', value, unit: 'F', measured_at: at(i) });
    assert.equal(r.status, 202);
    assert.ok(r.body.message_id);
  }
  await send({ sensor_id: `h-${run}`, sensor_type: 'humidity', value: 20, unit: '%', measured_at: at(0) });
  await send({ sensor_id: `l-${run}`, sensor_type: 'light', value: 2, unit: 'klx', measured_at: at(0) });

  const rows = await waitForRows(temp, 3);
  assert.deepEqual(rows.map((r) => r.measured_at), [at(2), at(1), at(0)]); // від найновіших
  assert.equal(rows[2].value, 20); // 68 °F
  assert.equal(rows[2].raw_value, 68);
  assert.deepEqual(rows[2].location, location);
  assert.equal((await waitForRows(`h-${run}`, 1))[0].details.comfort, 'dry');
  assert.equal((await waitForRows(`l-${run}`, 1))[0].value, 2000);

  assert.equal((await history(temp, '?limit=1')).body.length, 1);
  const middle = await history(temp, `?from=${at(1)}&to=${at(1)}`);
  assert.deepEqual(middle.body.map((r) => r.measured_at), [at(1)]);
});

test('стрибок відносно попереднього вимірювання позначається як аномалія', async () => {
  const id = `s-${run}`;
  const t = Date.now() - 5000;
  await send({ sensor_id: id, sensor_type: 'humidity', value: 50, unit: '%', measured_at: new Date(t).toISOString() });
  await waitForRows(id, 1); // друге надсилаємо після збереження першого: порядок у черзі не гарантований
  await send({ sensor_id: id, sensor_type: 'humidity', value: 75, unit: '%', measured_at: new Date(t + 100).toISOString() });
  const [last] = await waitForRows(id, 2);
  assert.equal(last.delta, 25);
  assert.equal(last.anomaly, 'spike');
});

test('ідемпотентність: повтор того самого вимірювання не створює дубля', async () => {
  const id = `d-${run}`;
  const message = { sensor_id: id, sensor_type: 'light', value: 100, unit: 'lx', measured_at: new Date().toISOString() };
  await Promise.all(Array.from({ length: 5 }, () => send(message)));
  await waitForRows(id, 1);
  await send(message); // і окремо, коли рядок уже в базі
  await sleep(4000);
  assert.equal((await history(id)).body.length, 1);
  assert.equal((await history(id, '?source=nosql')).body.length, 1);
});

test('нереляційна база: первинний вигляд, той самий порядок', async () => {
  const id = `n-${run}`;
  const t = Date.now() - 1000;
  for (const i of [0, 1]) {
    await send({ sensor_id: id, sensor_type: 'temperature', value: 70 + i, unit: 'F', measured_at: new Date(t + i * 50).toISOString() });
  }
  const rows = await waitForRows(id, 2, '?source=nosql');
  assert.deepEqual(rows.map((r) => [r.value, r.unit]), [[71, 'F'], [70, 'F']]);
});

test('некоректне повідомлення не зупиняє обробку решти', async () => {
  const id = `q-${run}`;
  const t = Date.now() - 1000;
  const message = (value, i) => ({ sensor_id: id, sensor_type: 'humidity', value, unit: '%', measured_at: new Date(t + i).toISOString() });
  const statuses = await Promise.all([50, 250, 51].map((v, i) => send(message(v, i)))); // 250 % проходить схему, але неможливе
  assert.deepEqual(statuses.map((r) => r.status), [202, 202, 202]);
  const rows = await waitForRows(id, 2);
  assert.deepEqual(rows.map((r) => r.value), [51, 50]);
});

test('камера: підписаний URL одноразовий, історія повертає URL для читання', async () => {
  const id = `c-${run}`;
  const image = createSnapshot(1, 120, 90);
  const upload = await call('POST', '/uploads', { sensor_id: id, content_type: 'image/png', size_bytes: image.length });
  assert.equal(upload.status, 200);
  const put = (data, headers = upload.body.headers) => fetch(upload.body.upload_url, { method: 'PUT', headers, body: data });

  assert.equal((await put(Buffer.concat([image, Buffer.alloc(10)]))).status, 403); // інший розмір
  assert.equal((await put(image, { 'content-type': 'image/png' })).status, 403); // без if-none-match
  assert.equal((await put(image)).status, 200);
  assert.equal((await put(image)).status, 412); // вдруге — ні

  await send({
    sensor_id: id, sensor_type: 'camera', value: image.length, unit: 'byte',
    measured_at: new Date().toISOString(), object_key: upload.body.object_key,
  });
  const [row] = await waitForRows(id, 1);
  assert.equal(row.value, image.length);
  const downloaded = Buffer.from(await (await fetch(row.image_url)).arrayBuffer());
  assert.ok(downloaded.equals(image));
  const direct = await fetch(row.image_url.split('?')[0]);
  assert.equal(direct.status, 403); // без підпису об'єкт недоступний
});

test('функції: 400 на некоректні параметри', async () => {
  assert.equal((await history('x', '?limit=0')).status, 400);
  assert.equal((await history('x', '?from=вчора')).status, 400);
  assert.equal((await history('x', '?from=2026-12-16T10:00:00Z&to=2026-12-15T10:00:00Z')).status, 400);
  assert.equal((await call('POST', '/uploads', { sensor_id: 'c', content_type: 'image/png', size_bytes: 2 ** 20 + 1 })).status, 400);
});
