# Лабораторна робота 3 — опрацювання даних з IoT-сенсорів (AWS, serverless)

Емулятор датчиків надсилає вимірювання через REST. API Gateway перевіряє ключ і схему та кладе повідомлення в чергу SQS. Lambda обробляє чергу пачками: оброблені вимірювання записує в PostgreSQL, первинні — у DynamoDB. Знімки камери завантажуються напряму в S3 за підписаним URL. Історію повертає окрема Lambda через той самий шлюз. Постійно запущених контейнерів немає, уся інфраструктура — у Terraform (`eu-north-1`).

```mermaid
flowchart LR
  E[Емулятор] -->|POST /measurements| G[API Gateway<br/>ключ, JSON Schema, ліміти]
  G -->|SendMessage| Q[(SQS)]
  Q -->|пачка до 50| P[Lambda processor]
  Q -.->|3 невдалі спроби| D[(DLQ)]
  P --> R[(RDS PostgreSQL<br/>оброблені)]
  P --> N[(DynamoDB<br/>первинні)]
  E -->|POST /uploads| G --> U[Lambda upload-url]
  E -->|PUT за підписаним URL| S[(S3)]
  C[Клієнт] -->|GET /sensors/id/history| G --> H[Lambda history]
  H --> R
  H --> N
```

Докладніше: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Публічна адреса приймача

> **Стенд зараз видалено.** Після розгортання впишіть сюди значення `terraform -chdir=terraform output -raw api_url` (вигляд: `https://<id>.execute-api.eu-north-1.amazonaws.com/v1`). Після кожного розгортання з нуля адреса нова.

| Метод | Шлях | Опис |
|---|---|---|
| POST | `/measurements` | прийняти вимірювання: `202` з `message_id` або `400` з описом помилки |
| GET | `/sensors/{sensor_id}/history` | історія: `from`, `to`, `limit`, `source=sql\|nosql` |
| POST | `/uploads` | одноразовий підписаний URL для знімка камери |

Усі запити потребують заголовка `x-api-key`; без нього — `403`.

## Завдання

| № | Завдання | Код | Документ |
|---|---|---|---|
| 1 | Емулятор датчиків | `emulator/` | [emulator/README.md](emulator/README.md) |
| 2 | Приймання в чергу | `terraform/api.tf`, `functions/schemas/` | [docs/INGEST.md](docs/INGEST.md) |
| 3 | Обробка функціями | `functions/src/processor/`, `terraform/queue.tf` | [docs/PROCESSING.md](docs/PROCESSING.md) |
| 4 | Збереження й історія | `functions/src/history/`, `functions/src/db-admin/`, `terraform/database.tf` | [docs/DATA.md](docs/DATA.md) |
| 5 | Черга недоставлених | `terraform/queue.tf` | [docs/DLQ.md](docs/DLQ.md) |
| 6 | Нереляційна база | `functions/src/processor/raw-store.js` | [docs/NOSQL.md](docs/NOSQL.md) |
| 7 | Бінарні дані | `functions/src/upload-url/`, `terraform/storage.tf` | [docs/BLOB.md](docs/BLOB.md) |

## Структура

```text
lab3/
├── emulator/            # емулятор: 3 датчики + камера, без npm-залежностей; Dockerfile
├── functions/
│   ├── src/processor/   # обробник черги: розбір, диспетчер sensors/, запис у бази
│   ├── src/history/     # GET /sensors/{id}/history
│   ├── src/upload-url/  # POST /uploads: підписаний URL для S3
│   ├── src/db-admin/    # службова: схема бази, статистика (без доступу з інтернету)
│   ├── src/shared/      # з'єднання з базою, клієнти AWS, час
│   ├── schemas/         # JSON Schema повідомлення; її ж використовує API Gateway
│   ├── local/           # локальний конвеєр без AWS
│   └── test/            # unit і наскрізні (e2e) тести
├── terraform/           # уся інфраструктура
├── docs/
├── DEPLOY.md            # розгортання в AWS крок за кроком
└── compose.yaml         # локальні замінники RDS, SQS, DynamoDB, S3
```

## Локальний запуск (без AWS)

Потрібні Docker і Node.js 22. Виконується той самий код функцій, що й у хмарі; шлюз і тригер черги замінює `functions/local/gateway.js`.

```bash
docker compose up -d
```

```bash
cd functions && npm ci && npm test && npm run local
```

В іншому терміналі — наскрізний тест і емулятор:

```bash
cd functions && npm run test:e2e
```

```bash
cd emulator && API_URL=http://localhost:8080/v1 API_KEY=local-key DURATION_SECONDS=60 npm start
```

## Розгортання в AWS

Покрокова інструкція — від збирання функцій до демонстрації й видалення — у [DEPLOY.md](DEPLOY.md).

## Результати в AWS

Прогін емулятора 5 хвилин, 2026-12-16 21:02–21:07 UTC:

| Показник | Значення |
|---|---|
| Надіслано / помилок | 23 311 / 0 (77.7 за секунду) |
| Рядків у PostgreSQL | 23 311: temp 5898, hum 2973, light 14 420, cam 20 |
| Відповідь шлюзу, p50 / p95 / p99 | 10 / 20 / 44 мс |
| Від черги до бази, у середньому | ~0.67 с |
| Викликів обробника | 1418, у середньому 16.4 повідомлення на пачку |
| Оплачений час виклику, середній / p95 | 26 / 60 мс |
| Одночасних обробників / відмов через ліміт | до 4 / 0 |
| З'єднань до бази | 5 із 79 |

Наскрізний тест проти хмари: 9 із 9.
