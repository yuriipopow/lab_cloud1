# Функції. Перед apply: cd functions && npm ci && npm run build

locals {
  db_env = {
    DB_HOST     = aws_db_instance.postgres.address
    DB_PORT     = tostring(aws_db_instance.postgres.port)
    DB_NAME     = aws_db_instance.postgres.db_name
    DB_USER     = aws_db_instance.postgres.username
    DB_PASSWORD = random_password.db.result
    DB_SSL_CA   = "/var/runtime/ca-cert.pem" # сертифікати Amazon у середовищі Lambda Node.js
  }

  images_objects = "${aws_s3_bucket.images.arn}/camera/*"

  # statements — права понад запис журналу (принцип найменших привілеїв)
  functions = {
    processor = {
      timeout = var.processor_timeout_seconds
      vpc     = true
      env = merge(local.db_env, {
        RAW_TABLE     = aws_dynamodb_table.raw.name
        IMAGES_BUCKET = aws_s3_bucket.images.id
      })
      statements = [
        {
          Effect   = "Allow"
          Action   = ["sqs:ReceiveMessage", "sqs:DeleteMessage", "sqs:GetQueueAttributes"]
          Resource = aws_sqs_queue.measurements.arn
        },
        { Effect = "Allow", Action = ["dynamodb:BatchWriteItem"], Resource = aws_dynamodb_table.raw.arn },
        { Effect = "Allow", Action = ["s3:GetObject"], Resource = local.images_objects },
        # Без цього права S3 на відсутній об'єкт відповідає 403 замість 404
        { Effect = "Allow", Action = ["s3:ListBucket"], Resource = aws_s3_bucket.images.arn },
      ]
    }

    history = {
      timeout = 10
      vpc     = true
      env = merge(local.db_env, {
        RAW_TABLE     = aws_dynamodb_table.raw.name
        IMAGES_BUCKET = aws_s3_bucket.images.id
      })
      statements = [
        { Effect = "Allow", Action = ["dynamodb:Query"], Resource = aws_dynamodb_table.raw.arn },
        { Effect = "Allow", Action = ["s3:GetObject"], Resource = local.images_objects },
      ]
    }

    upload-url = {
      timeout = 5
      vpc     = false # бази не потребує
      env     = { IMAGES_BUCKET = aws_s3_bucket.images.id }
      statements = [
        { Effect = "Allow", Action = ["s3:PutObject"], Resource = local.images_objects },
      ]
    }

    db-admin = {
      timeout    = 30
      vpc        = true
      env        = local.db_env
      statements = []
    }
  }
}

data "archive_file" "function" {
  for_each    = local.functions
  type        = "zip"
  source_file = "${path.module}/../functions/dist/${each.key}/index.js"
  output_path = "${path.module}/.build/${each.key}.zip"
}

resource "aws_cloudwatch_log_group" "function" {
  for_each          = local.functions
  name              = "/aws/lambda/${var.project_name}-${each.key}"
  retention_in_days = 7
}

resource "aws_iam_role" "function" {
  for_each = local.functions
  name     = "${var.project_name}-${each.key}"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy" "function" {
  for_each = local.functions
  name     = "access"
  role     = aws_iam_role.function[each.key].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = concat([{
      Effect   = "Allow"
      Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
      Resource = "${aws_cloudwatch_log_group.function[each.key].arn}:*"
    }], each.value.statements)
  })
}

# Мережеві інтерфейси у VPC створює сервіс Lambda від імені ролі функції
resource "aws_iam_role_policy_attachment" "vpc" {
  for_each   = { for name, f in local.functions : name => f if f.vpc }
  role       = aws_iam_role.function[each.key].name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaVPCAccessExecutionRole"
}

resource "aws_lambda_function" "this" {
  for_each         = local.functions
  function_name    = "${var.project_name}-${each.key}"
  role             = aws_iam_role.function[each.key].arn
  runtime          = "nodejs22.x"
  architectures    = ["arm64"] # дешевше за x86 на ~20 %
  handler          = "index.handler"
  filename         = data.archive_file.function[each.key].output_path
  source_code_hash = data.archive_file.function[each.key].output_base64sha256
  memory_size      = 256
  timeout          = each.value.timeout

  environment {
    variables = each.value.env
  }

  dynamic "vpc_config" {
    for_each = each.value.vpc ? [1] : []
    content {
      subnet_ids         = aws_subnet.private[*].id
      security_group_ids = [aws_security_group.lambda.id]
    }
  }

  depends_on = [
    aws_cloudwatch_log_group.function,
    aws_iam_role_policy.function,
    aws_iam_role_policy_attachment.vpc,
  ]
}
