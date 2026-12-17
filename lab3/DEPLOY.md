# Розгортання лабораторної 3 в AWS

Від нуля до робочого стенда — близько 10–15 хвилин, з них ~8 займає `terraform apply`. Усі команди виконуються з каталогу `lab3/`.

## 1. Що потрібно

| Інструмент | Перевірка |
|---|---|
| Node.js 22 або новіший | `node -v` |
| Terraform 1.5 або новіший | `terraform version` |
| AWS CLI v2 з налаштованим доступом | `aws sts get-caller-identity` |

Користувач AWS повинен мати права створювати VPC, RDS, Lambda, API Gateway, SQS, SNS, DynamoDB, S3, CloudWatch і ролі IAM. Docker потрібен лише для локального запуску та образу емулятора.

Регіон — `eu-north-1`, він заданий у Terraform. Командам `aws` його треба передавати явно (`--region`), якщо в профілі інший.

**Вартість:** база — ~$0.016 за годину плюс диск, 10 хвилин емулятора — ~$0.22 без безкоштовного рівня. Бюджет із лабораторної 1 надішле лист після перших $0.01.

## 2. Зібрати функції

```bash
(cd functions && npm ci && npm run build)
```

Обов'язково до Terraform: він пакує готові файли з `functions/dist/`, яких у репозиторії немає.

## 3. Сповіщення на пошту (за бажанням)

Щоб отримувати лист, коли в DLQ є повідомлення, створіть `terraform/terraform.tfvars` (він у `.gitignore`):

```hcl
alert_email = "you@example.com"
```

Після `apply` підтвердьте підписку з листа «AWS Notification – Subscription Confirmation». Інших змінних задавати не треба: пароль бази генерує Terraform, ключ API — AWS.

## 4. Розгорнути

```bash
terraform -chdir=terraform init
```

```bash
terraform -chdir=terraform apply
```

Terraform покаже план (75 ресурсів, з поштою — 76) і запитає підтвердження: `yes`. База створюється ~5 хвилин, функції у VPC — ще ~2.5. Таблиці створюються автоматично.

Записати адресу і ключ у змінні термінала (потрібні далі):

```bash
export API_URL=$(terraform -chdir=terraform output -raw api_url) API_KEY=$(terraform -chdir=terraform output -raw api_key)
```

Адресу впишіть у [README.md](README.md): після кожного розгортання з нуля вона нова.

## 5. Перевірити

```bash
(cd functions && npm run test:e2e)
```

Має бути `pass 9`, `fail 0`; триває близько 2 хвилин. Якщо частина тестів отримала `403`, зачекайте 3–5 хвилин і повторіть: новий ключ API поширюється не миттєво.

Тест надсилає і навмисно неможливе значення, тож за ~3 хвилини в DLQ з'явиться одне повідомлення і спрацює сповіщення. Це очікувано.

## 6. Показати роботу

**Журнал обробника** — в окремому вікні термінала:

```bash
aws logs tail /aws/lambda/lab3-iot-processor --follow --region eu-north-1
```

**Емулятор**, 5 хвилин (інша тривалість — `DURATION_SECONDS=60`):

```bash
(cd emulator && npm start)
```

**Наповнення бази.** Вона у приватній мережі, тому через службову функцію:

```bash
aws lambda invoke --region eu-north-1 --function-name lab3-iot-db-admin --cli-binary-format raw-in-base64-out --payload '{"action":"stats"}' /dev/stdout
```

**Історія** з PostgreSQL:

```bash
curl -s "$API_URL/sensors/temp-01/history?limit=5" -H "x-api-key: $API_KEY"
```

З DynamoDB:

```bash
curl -s "$API_URL/sensors/temp-01/history?limit=5&source=nosql" -H "x-api-key: $API_KEY"
```

Камера — `image_url` з відповіді відкривається в браузері 10 хвилин:

```bash
curl -s "$API_URL/sensors/cam-01/history?limit=1" -H "x-api-key: $API_KEY"
```

**Черга недоставлених** — [docs/DLQ.md](docs/DLQ.md#демонстрація).

## 7. Оновити після змін

Змінився код функцій:

```bash
(cd functions && npm test && npm run build) && terraform -chdir=terraform apply
```

Змінився лише Terraform або схема повідомлення — досить `terraform -chdir=terraform apply`.

## 8. Видалити

```bash
terraform -chdir=terraform destroy
```

Видаляє все разом із даними в базах і знімками в S3. Функції у VPC можуть видалятися довго, до кількох десятків хвилин: AWS не одразу звільняє їхні мережеві інтерфейси. Не переривайте команду.

Перевірити, що нічого не лишилося (має бути порожньо):

```bash
terraform -chdir=terraform state list
```

State зберігається локально в `terraform/terraform.tfstate`, тому видалити стенд можна лише з того комп'ютера, де його розгорнуто. Не стирайте цей файл, поки ресурси існують.

## Якщо щось пішло не так

| Симптом | Причина і дія |
|---|---|
| `apply`: немає файлу `functions/dist/…/index.js` | Не зібрано функції — крок 2 |
| `403 Forbidden` одразу після розгортання | Ключ ще поширюється — зачекати 3–5 хвилин |
| `403` постійно | Порожній або старий `API_KEY` — повторити `export` із кроку 4 |
| `403 Missing Authentication Token` | Помилка в шляху: адреса має закінчуватися на `/v1` |
| `429` | Перевищено 200 запитів/с або 300 тис. на добу (`throttle_rate`, `daily_quota` у `variables.tf`) |
| Поодиноке повідомлення з'являється в історії аж за 20 с | Особливість вікна пачки за малого трафіку ([пояснення](docs/PROCESSING.md#параметри-тригера)) |
| Лист про DLQ не приходить | Не задано `alert_email` або не підтверджено підписку |
| `ResourceNotFoundException` в командах `aws` | Не той регіон — додати `--region eu-north-1` |
| `apply` обірвався посередині | Запустити ще раз: Terraform продовжить з місця зупинки |
