# Черга недоставлених повідомлень

Код: [`terraform/queue.tf`](../terraform/queue.tf).

## Налаштування

| Параметр | Значення | Чому |
|---|---|---|
| `maxReceiveCount` | 3 | тимчасовий збій зазвичай минає за 1–2 повтори |
| Час між спробами | 61 с (`visibility_timeout`) | у DLQ повідомлення потрапляє приблизно за 3 хвилини |
| Зберігання в основній черзі | 4 доби | — |
| Зберігання в DLQ | 14 діб (максимум) | має бути довшим: SQS рахує вік від першого надсилання, а не від перенесення |
| `redrive_allow_policy` | лише наша черга | інші черги не можуть скидати сюди повідомлення |
| Сповіщення | CloudWatch Alarm: у DLQ більше 0 → SNS → лист | без нього про проблему ніхто не дізнається |

Без DLQ зіпсоване повідомлення поверталося б у чергу щохвилини чотири доби, а потім зникло б безслідно.

## Демонстрація

Вологість 250 % проходить схему шлюзу (це число), але фізично неможлива, тож обробник її відхиляє. Разом надсилаємо справні 51 % і 52 %.

```bash
API_URL=$(terraform -chdir=terraform output -raw api_url); API_KEY=$(terraform -chdir=terraform output -raw api_key); T=$(date -u +%Y-%m-%dT%H:%M:%S); i=1; for v in 51 250 52; do curl -s -X POST "$API_URL/measurements" -H "x-api-key: $API_KEY" -H 'content-type: application/json' -d "{\"sensor_id\":\"hum-demo\",\"sensor_type\":\"humidity\",\"value\":$v,\"unit\":\"%\",\"location\":{\"lat\":49.84,\"lon\":24.03},\"measured_at\":\"$T.${i}00Z\"}"; echo; i=$((i+1)); done
```

Журнал обробника в AWS, 2026-12-16 (UTC). Між спробами — 61 с:

```text
21:08:22 {"type":"message_failed","message_id":"9d74ea5a-…","receive_count":1,"permanent":true,"reason":"humidity: 250 % поза межами 0–100"}
21:09:23 {"type":"message_failed","message_id":"9d74ea5a-…","receive_count":2,"permanent":true,"reason":"humidity: 250 % поза межами 0–100"}
21:10:24 {"type":"message_failed","message_id":"9d74ea5a-…","receive_count":3,"permanent":true,"reason":"humidity: 250 % поза межами 0–100"}
```

Справні 51 і 52 збережено о 21:08:22 і 21:08:24, не чекаючи на повтори зіпсованого: в історії `hum-demo` є лише вони. Повідомлення з 250 — у DLQ, а сповіщення `lab3-iot-dlq-not-empty` перейшло в стан `ALARM`. Те саме автоматично перевіряє тест «некоректне повідомлення не зупиняє обробку решти».

Кількість повідомлень у DLQ:

```bash
aws sqs get-queue-attributes --region eu-north-1 --queue-url "$(terraform -chdir=terraform output -raw dlq_url)" --attribute-names ApproximateNumberOfMessages
```

Переглянути вміст (повідомлення лишаються в черзі):

```bash
aws sqs receive-message --region eu-north-1 --queue-url "$(terraform -chdir=terraform output -raw dlq_url)" --max-number-of-messages 10 --visibility-timeout 5
```

## Хто і як розбирає

Відповідальний — розробник або черговий, який отримав лист.

1. **Подивитися повідомлення** і знайти його `message_id` в журналі обробника: поле `reason` пояснює причину.
2. **Визначити, що зламалося:**

| Причина | Дія |
|---|---|
| `permanent: false`, або `message_failed` немає взагалі: були недоступні база, S3 чи DynamoDB | дочекатися відновлення і повернути повідомлення в чергу |
| Помилка в коді, або датчик почав надсилати нову одиницю | виправити й розгорнути функцію, потім повернути повідомлення |
| Несправний датчик або справді некоректні дані | повідомити власника датчика, повідомлення видалити. Первинне значення лишається в DynamoDB ще 7 днів |

3. **Повернути в основну чергу** — лише після усунення причини, інакше за 3 хвилини вони повернуться:

```bash
aws sqs start-message-move-task --region eu-north-1 --source-arn "$(aws sqs get-queue-attributes --region eu-north-1 --queue-url "$(terraform -chdir=terraform output -raw dlq_url)" --attribute-names QueueArn --query Attributes.QueueArn --output text)"
```

Повторна обробка безпечна: вже збережені вимірювання дублів не створять ([PROCESSING.md](PROCESSING.md#ідемпотентність)).

Автоматично повертати повідомлення з DLQ не варто: вийде той самий нескінченний повтор, від якого вона захищає.
