// Первинні дані в DynamoDB (завдання 6). Запис із тим самим ключем sensor_id + measured_at
// перезаписує елемент тим самим вмістом, тому повторна доставка дубля не створює.
const { BatchWriteCommand } = require('@aws-sdk/lib-dynamodb');
const { dynamo } = require('../shared/aws');

const TTL_DAYS = 7;
const CHUNK = 25; // межа BatchWriteItem
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function writeChunk(items) {
  let pending = { [process.env.RAW_TABLE]: items.map((Item) => ({ PutRequest: { Item } })) };
  for (let attempt = 0; attempt < 5; attempt++) {
    const { UnprocessedItems } = await dynamo.send(new BatchWriteCommand({ RequestItems: pending }));
    if (!UnprocessedItems || Object.keys(UnprocessedItems).length === 0) return;
    pending = UnprocessedItems; // таблиця не встигла прийняти частину — повторюємо лише її
    await sleep(50 * 2 ** attempt);
  }
  throw new Error('DynamoDB не прийняла частину записів після 5 спроб');
}

async function saveRaw(records) {
  const items = records.map((r) => ({
    sensor_id: r.body.sensor_id,
    measured_at: r.measuredAt,
    payload: r.body, // тіло запиту без змін
    message_id: r.messageId,
    received_at: r.receivedAt,
    expires_at: Math.floor(Date.now() / 1000) + TTL_DAYS * 86400, // TTL: DynamoDB видалить сама
  }));
  const chunks = [];
  for (let i = 0; i < items.length; i += CHUNK) chunks.push(items.slice(i, i + CHUNK));
  await Promise.all(chunks.map(writeChunk));
}

module.exports = { saveRaw };
