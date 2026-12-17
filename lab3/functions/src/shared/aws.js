// Клієнти AWS. Права — з ролі функції. *_ENDPOINT задаються лише для локального запуску.
const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient } = require('@aws-sdk/lib-dynamodb');
const { S3Client } = require('@aws-sdk/client-s3');

const dynamo = DynamoDBDocumentClient.from(new DynamoDBClient({
  endpoint: process.env.DYNAMODB_ENDPOINT,
  // Регіональна адреса: саме її обслуговує gateway endpoint у VPC
  accountIdEndpointMode: 'disabled',
}));

const s3 = new S3Client({
  endpoint: process.env.S3_ENDPOINT,
  forcePathStyle: Boolean(process.env.S3_ENDPOINT),
  // Інакше SDK додасть у підписаний URL контрольну суму порожнього тіла, і завантаження не вдасться
  requestChecksumCalculation: 'WHEN_REQUIRED',
  responseChecksumValidation: 'WHEN_REQUIRED',
});

module.exports = { dynamo, s3 };
