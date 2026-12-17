# HTTP-шлюз (docs/INGEST.md). REST API, а не HTTP API, бо лише він уміє сам, без функції:
# перевірити ключ x-api-key, провалідувати тіло за JSON Schema і відповісти 202.

resource "aws_api_gateway_rest_api" "main" {
  name = var.project_name
  endpoint_configuration {
    types = ["REGIONAL"]
  }
}

# ---------- Маршрути ----------
resource "aws_api_gateway_resource" "measurements" {
  rest_api_id = aws_api_gateway_rest_api.main.id
  parent_id   = aws_api_gateway_rest_api.main.root_resource_id
  path_part   = "measurements"
}

resource "aws_api_gateway_resource" "uploads" {
  rest_api_id = aws_api_gateway_rest_api.main.id
  parent_id   = aws_api_gateway_rest_api.main.root_resource_id
  path_part   = "uploads"
}

resource "aws_api_gateway_resource" "sensors" {
  rest_api_id = aws_api_gateway_rest_api.main.id
  parent_id   = aws_api_gateway_rest_api.main.root_resource_id
  path_part   = "sensors"
}

resource "aws_api_gateway_resource" "sensor" {
  rest_api_id = aws_api_gateway_rest_api.main.id
  parent_id   = aws_api_gateway_resource.sensors.id
  path_part   = "{sensor_id}"
}

resource "aws_api_gateway_resource" "history" {
  rest_api_id = aws_api_gateway_rest_api.main.id
  parent_id   = aws_api_gateway_resource.sensor.id
  path_part   = "history"
}

# ---------- POST /measurements -> SQS (без функції) ----------
resource "aws_api_gateway_model" "measurement" {
  rest_api_id  = aws_api_gateway_rest_api.main.id
  name         = "Measurement"
  content_type = "application/json"
  schema       = file("${path.module}/../functions/schemas/measurement.schema.json")
}

resource "aws_api_gateway_request_validator" "body" {
  rest_api_id           = aws_api_gateway_rest_api.main.id
  name                  = "validate-body"
  validate_request_body = true
}

resource "aws_api_gateway_method" "measurements" {
  rest_api_id          = aws_api_gateway_rest_api.main.id
  resource_id          = aws_api_gateway_resource.measurements.id
  http_method          = "POST"
  authorization        = "NONE"
  api_key_required     = true
  request_validator_id = aws_api_gateway_request_validator.body.id
  request_models       = { "application/json" = aws_api_gateway_model.measurement.name }
}

# Роль шлюзу: лише класти повідомлення в одну чергу
resource "aws_iam_role" "api_to_sqs" {
  name = "${var.project_name}-api-to-sqs"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "apigateway.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy" "api_to_sqs" {
  name = "send-measurements"
  role = aws_iam_role.api_to_sqs.id
  policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Action = "sqs:SendMessage", Resource = aws_sqs_queue.measurements.arn }]
  })
}

resource "aws_api_gateway_integration" "measurements" {
  rest_api_id             = aws_api_gateway_rest_api.main.id
  resource_id             = aws_api_gateway_resource.measurements.id
  http_method             = aws_api_gateway_method.measurements.http_method
  type                    = "AWS"
  integration_http_method = "POST"
  credentials             = aws_iam_role.api_to_sqs.arn
  uri                     = "arn:aws:apigateway:${var.aws_region}:sqs:path/${data.aws_caller_identity.current.account_id}/${aws_sqs_queue.measurements.name}"

  request_parameters = {
    "integration.request.header.Content-Type" = "'application/x-www-form-urlencoded'"
  }
  # Тіло запиту потрапляє в чергу без змін
  request_templates = {
    "application/json" = "Action=SendMessage&MessageBody=$util.urlEncode($input.body)"
  }
  # Інший Content-Type обійшов би перевірку схеми, тому 415
  passthrough_behavior = "NEVER"
}

resource "aws_api_gateway_method_response" "measurements" {
  for_each    = toset(["202", "502"])
  rest_api_id = aws_api_gateway_rest_api.main.id
  resource_id = aws_api_gateway_resource.measurements.id
  http_method = aws_api_gateway_method.measurements.http_method
  status_code = each.key
}

# SQS прийняла повідомлення -> 202 з його ідентифікатором
resource "aws_api_gateway_integration_response" "accepted" {
  rest_api_id       = aws_api_gateway_rest_api.main.id
  resource_id       = aws_api_gateway_resource.measurements.id
  http_method       = aws_api_gateway_method.measurements.http_method
  status_code       = aws_api_gateway_method_response.measurements["202"].status_code
  selection_pattern = "200"
  response_templates = {
    "application/json" = <<-VTL
      {"status":"accepted","message_id":"$input.path('$.SendMessageResponse.SendMessageResult.MessageId')"}
    VTL
  }
  depends_on = [aws_api_gateway_integration.measurements]
}

# Будь-яка інша відповідь SQS -> 502: емулятор повторить запит
resource "aws_api_gateway_integration_response" "failed" {
  rest_api_id = aws_api_gateway_rest_api.main.id
  resource_id = aws_api_gateway_resource.measurements.id
  http_method = aws_api_gateway_method.measurements.http_method
  status_code = aws_api_gateway_method_response.measurements["502"].status_code
  response_templates = {
    "application/json" = jsonencode({ message = "Черга недоступна, повторіть запит" })
  }
  depends_on = [aws_api_gateway_integration.measurements]
}

# 400 з описом того, яке поле не пройшло перевірку
resource "aws_api_gateway_gateway_response" "bad_body" {
  rest_api_id   = aws_api_gateway_rest_api.main.id
  response_type = "BAD_REQUEST_BODY"
  status_code   = "400"
  response_templates = {
    "application/json" = "{\"message\":\"Помилка валідації\",\"details\":\"$context.error.validationErrorString\"}"
  }
}

# ---------- Маршрути з функціями ----------
locals {
  lambda_routes = {
    history = {
      function    = "history"
      http_method = "GET"
      resource_id = aws_api_gateway_resource.history.id
      path        = aws_api_gateway_resource.history.path
    }
    uploads = {
      function    = "upload-url"
      http_method = "POST"
      resource_id = aws_api_gateway_resource.uploads.id
      path        = aws_api_gateway_resource.uploads.path
    }
  }
}

resource "aws_api_gateway_method" "lambda" {
  for_each         = local.lambda_routes
  rest_api_id      = aws_api_gateway_rest_api.main.id
  resource_id      = each.value.resource_id
  http_method      = each.value.http_method
  authorization    = "NONE"
  api_key_required = true
}

resource "aws_api_gateway_integration" "lambda" {
  for_each                = local.lambda_routes
  rest_api_id             = aws_api_gateway_rest_api.main.id
  resource_id             = each.value.resource_id
  http_method             = aws_api_gateway_method.lambda[each.key].http_method
  type                    = "AWS_PROXY"
  integration_http_method = "POST" # Lambda завжди викликається методом POST
  uri                     = aws_lambda_function.this[each.value.function].invoke_arn
}

resource "aws_lambda_permission" "api" {
  for_each      = local.lambda_routes
  statement_id  = "AllowApiGateway"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.this[each.value.function].function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_api_gateway_rest_api.main.execution_arn}/*/${each.value.http_method}${each.value.path}"
}

# ---------- Публікація ----------
# Зміни REST API діють лише після нового deployment; хеш цього файлу і схеми його запускає
resource "aws_api_gateway_deployment" "main" {
  rest_api_id = aws_api_gateway_rest_api.main.id
  triggers = {
    config = sha1(join("", [
      filesha1("${path.module}/api.tf"),
      filesha1("${path.module}/../functions/schemas/measurement.schema.json"),
    ]))
  }
  lifecycle {
    create_before_destroy = true
  }
  depends_on = [
    aws_api_gateway_integration.measurements,
    aws_api_gateway_integration.lambda,
    aws_api_gateway_integration_response.accepted,
    aws_api_gateway_integration_response.failed,
    aws_api_gateway_gateway_response.bad_body,
  ]
}

resource "aws_api_gateway_stage" "v1" {
  rest_api_id   = aws_api_gateway_rest_api.main.id
  deployment_id = aws_api_gateway_deployment.main.id
  stage_name    = "v1"
}

# ---------- Ключ доступу ----------
# Значення ключа генерує AWS; отримати: terraform output -raw api_key
resource "aws_api_gateway_api_key" "emulator" {
  name = "${var.project_name}-emulator"
}

resource "aws_api_gateway_usage_plan" "main" {
  name = var.project_name
  api_stages {
    api_id = aws_api_gateway_rest_api.main.id
    stage  = aws_api_gateway_stage.v1.stage_name
  }
  throttle_settings {
    rate_limit  = var.throttle_rate
    burst_limit = var.throttle_burst
  }
  quota_settings {
    limit  = var.daily_quota
    period = "DAY"
  }
}

resource "aws_api_gateway_usage_plan_key" "emulator" {
  key_id        = aws_api_gateway_api_key.emulator.id
  key_type      = "API_KEY"
  usage_plan_id = aws_api_gateway_usage_plan.main.id
}
