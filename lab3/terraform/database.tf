# ---------- PostgreSQL: оброблені вимірювання (docs/DATA.md) ----------
# Пароль генерує Terraform; він є лише в state (не в репозиторії) і в змінних середовища функцій
resource "random_password" "db" {
  length  = 32
  special = false
}

resource "aws_db_subnet_group" "main" {
  name       = "${var.project_name}-db"
  subnet_ids = aws_subnet.private[*].id
}

resource "aws_db_instance" "postgres" {
  identifier             = "${var.project_name}-db"
  engine                 = "postgres"
  engine_version         = "16"
  instance_class         = "db.t4g.micro"
  allocated_storage      = 20
  storage_type           = "gp3"
  storage_encrypted      = true
  db_name                = "telemetry"
  username               = "dbadmin"
  password               = random_password.db.result
  db_subnet_group_name   = aws_db_subnet_group.main.name
  vpc_security_group_ids = [aws_security_group.db.id]
  publicly_accessible    = false

  # Навчальний стенд: живе кілька годин, тому без резервних копій і фінального знімка
  backup_retention_period = 0
  skip_final_snapshot     = true
  apply_immediately       = true
}

# Схема бази: Terraform викликає службову функцію після створення бази.
# Повторний виклик — лише коли змінився код функції (а з ним і схема).
resource "aws_lambda_invocation" "migrate" {
  function_name = aws_lambda_function.this["db-admin"].function_name
  input         = jsonencode({ action = "migrate" })
  triggers      = { code = data.archive_file.function["db-admin"].output_base64sha256 }

  depends_on = [
    aws_vpc_security_group_egress_rule.lambda_to_db,
    aws_vpc_security_group_ingress_rule.db_from_lambda,
  ]
}

# ---------- DynamoDB: первинні вимірювання (docs/NOSQL.md) ----------
resource "aws_dynamodb_table" "raw" {
  name         = "${var.project_name}-measurements-raw"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "sensor_id"
  range_key    = "measured_at"

  attribute {
    name = "sensor_id"
    type = "S"
  }
  attribute {
    name = "measured_at"
    type = "S"
  }

  # Первинні дані старші за 7 днів DynamoDB видаляє сама й безкоштовно
  ttl {
    attribute_name = "expires_at"
    enabled        = true
  }
}
