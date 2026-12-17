// Локальний конвеєр без AWS: той самий код функцій, що й у хмарі.
// Замінює API Gateway (ключ, схема, маршрути) і тригер SQS -> Lambda (пачки, batchItemFailures).
// Черга, бази і сховище — контейнери з ../compose.yaml.
//
//   docker compose up -d && cd functions && npm run local
Object.assign(process.env, {
  AWS_REGION: 'eu-north-1', AWS_ACCESS_KEY_ID: 'localadmin', AWS_SECRET_ACCESS_KEY: 'localadmin',
  DB_HOST: 'localhost', DB_PORT: '15432', DB_USER: 'lab3', DB_PASSWORD: 'lab3', DB_NAME: 'telemetry',
  DYNAMODB_ENDPOINT: 'http://localhost:18000', RAW_TABLE: 'measurements-raw',
  S3_ENDPOINT: 'http://localhost:19000', IMAGES_BUCKET: 'lab3-images',
});
delete process.env.AWS_SESSION_TOKEN;

const http = require('node:http');
const Ajv = require('ajv');
const sqsSdk = require('@aws-sdk/client-sqs');
const { CreateTableCommand } = require('@aws-sdk/client-dynamodb');
const { CreateBucketCommand } = require('@aws-sdk/client-s3');
const { dynamo, s3 } = require('../src/shared/aws');
const { $schema, ...schema } = require('../schemas/measurement.schema.json'); // ajv не знає draft-04

const PORT = Number(process.env.PORT || 8080);
const API_KEY = process.env.API_KEY || 'local-key';
const functions = Object.fromEntries(
  ['processor', 'history', 'upload-url', 'db-admin'].map((f) => [f, require(`../src/${f}`).handler]),
);
const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
const sqs = new sqsSdk.SQSClient({ endpoint: 'http://localhost:19324' });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function retry(name, action) {
  for (let attempt = 1; ; attempt++) {
    try { return await action(); } catch (err) {
      if (/ResourceInUse|BucketAlready/.test(err.name)) return undefined;
      if (attempt === 30) throw new Error(`${name}: ${err.message || err.code}`);
      await sleep(1000);
    }
  }
}

async function setup() {
  await retry('PostgreSQL', () => functions['db-admin']({ action: 'migrate' }));
  await retry('DynamoDB', () => dynamo.send(new CreateTableCommand({
    TableName: process.env.RAW_TABLE, BillingMode: 'PAY_PER_REQUEST',
    AttributeDefinitions: [{ AttributeName: 'sensor_id', AttributeType: 'S' }, { AttributeName: 'measured_at', AttributeType: 'S' }],
    KeySchema: [{ AttributeName: 'sensor_id', KeyType: 'HASH' }, { AttributeName: 'measured_at', KeyType: 'RANGE' }],
  })));
  await retry('S3', () => s3.send(new CreateBucketCommand({ Bucket: process.env.IMAGES_BUCKET })));

  const queue = (QueueName, Attributes) =>
    retry('SQS', () => sqs.send(new sqsSdk.CreateQueueCommand({ QueueName, Attributes }))).then((r) => r.QueueUrl);
  const dlqUrl = await queue('measurements-dlq', {});
  const { Attributes } = await sqs.send(new sqsSdk.GetQueueAttributesCommand({ QueueUrl: dlqUrl, AttributeNames: ['QueueArn'] }));
  const queueUrl = await queue('measurements', {
    VisibilityTimeout: '5', // у хмарі 60 с; локально коротше, щоб швидше побачити DLQ
    RedrivePolicy: JSON.stringify({ deadLetterTargetArn: Attributes.QueueArn, maxReceiveCount: 3 }),
  });
  return { queueUrl, dlqUrl };
}

// Тригер SQS -> processor
async function pollQueue(queueUrl) {
  for (;;) {
    try {
      const parts = await Promise.all(Array.from({ length: 5 }, () => sqs.send(new sqsSdk.ReceiveMessageCommand({
        QueueUrl: queueUrl, MaxNumberOfMessages: 10, WaitTimeSeconds: 1, MessageSystemAttributeNames: ['All'],
      }))));
      const messages = parts.flatMap((p) => p.Messages || []);
      if (!messages.length) continue;
      const { batchItemFailures } = await functions.processor({
        Records: messages.map((m) => ({ messageId: m.MessageId, body: m.Body, attributes: m.Attributes })),
      });
      const failed = new Set(batchItemFailures.map((f) => f.itemIdentifier));
      const done = messages.filter((m) => !failed.has(m.MessageId));
      for (let i = 0; i < done.length; i += 10) {
        await sqs.send(new sqsSdk.DeleteMessageBatchCommand({
          QueueUrl: queueUrl,
          Entries: done.slice(i, i + 10).map((m, n) => ({ Id: String(n), ReceiptHandle: m.ReceiptHandle })),
        }));
      }
    } catch (err) {
      console.error('Пачку не оброблено, повториться:', err.message);
      await sleep(1000);
    }
  }
}

function startServer({ queueUrl, dlqUrl }) {
  http.createServer(async (req, res) => {
    const reply = (status, body) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(typeof body === 'string' ? body : JSON.stringify(body));
    };
    const url = new URL(req.url, 'http://local');
    let raw = '';
    for await (const part of req) raw += part;

    try {
      if (req.headers['x-api-key'] !== API_KEY) return reply(403, { message: 'Forbidden' });
      const route = `${req.method} ${url.pathname.replace(/^\/v1/, '')}`;

      if (route === 'POST /measurements') {
        let body;
        try { body = JSON.parse(raw); } catch { return reply(400, { message: 'Помилка валідації', details: 'Invalid JSON' }); }
        if (!validate(body)) {
          return reply(400, { message: 'Помилка валідації', details: validate.errors.map((e) => `${e.instancePath} ${e.message}`.trim()).join('; ') });
        }
        const { MessageId } = await sqs.send(new sqsSdk.SendMessageCommand({ QueueUrl: queueUrl, MessageBody: raw }));
        return reply(202, { status: 'accepted', message_id: MessageId });
      }

      const query = [...url.searchParams].length ? Object.fromEntries(url.searchParams) : null;
      const history = route.match(/^GET \/sensors\/([^/]+)\/history$/);
      if (history || route === 'POST /uploads') {
        const out = await functions[history ? 'history' : 'upload-url']({
          pathParameters: history ? { sensor_id: decodeURIComponent(history[1]) } : null,
          queryStringParameters: query, body: raw || null,
        });
        return reply(out.statusCode, out.body);
      }

      // Лише локально: стан бази і DLQ
      if (route === 'GET /_local/stats') {
        const { Attributes } = await sqs.send(new sqsSdk.GetQueueAttributesCommand({ QueueUrl: dlqUrl, AttributeNames: ['ApproximateNumberOfMessages'] }));
        return reply(200, { ...(await functions['db-admin']({ action: 'stats' })), dlq: Number(Attributes.ApproximateNumberOfMessages) });
      }
      return reply(403, { message: 'Missing Authentication Token' }); // так відповідає API Gateway на невідомий шлях
    } catch (err) {
      console.error(err);
      return reply(502, { message: 'Internal server error' });
    }
  }).listen(PORT, () => console.log(`Локальний конвеєр: http://localhost:${PORT}/v1 (API_KEY=${API_KEY})`));
}

setup().then((queues) => { startServer(queues); pollQueue(queues.queueUrl); })
  .catch((err) => { console.error(`Не вдалося підготувати середовище. Запущено docker compose up -d? ${err.message}`); process.exit(1); });
