# Черга вимірювань і черга недоставлених повідомлень (docs/PROCESSING.md, docs/DLQ.md)

resource "aws_sqs_queue" "dlq" {
  name                      = "${var.project_name}-measurements-dlq"
  message_retention_seconds = 1209600 # 14 днів — найбільше можливе: час розібратися
}

resource "aws_sqs_queue" "measurements" {
  name                      = "${var.project_name}-measurements"
  message_retention_seconds = 345600 # 4 дні

  # Рекомендація AWS: щонайменше 6 × тайм-аут функції + вікно пачки. Інакше повідомлення
  # стане видимим і обробиться вдруге, поки перший виклик ще працює.
  visibility_timeout_seconds = 6 * var.processor_timeout_seconds + var.batch_window_seconds

  redrive_policy = jsonencode({
    deadLetterTargetArn = aws_sqs_queue.dlq.arn
    maxReceiveCount     = var.max_receive_count
  })
}

# Лише наша черга може використовувати цю DLQ
resource "aws_sqs_queue_redrive_allow_policy" "dlq" {
  queue_url = aws_sqs_queue.dlq.id
  redrive_allow_policy = jsonencode({
    redrivePermission = "byQueue"
    sourceQueueArns   = [aws_sqs_queue.measurements.arn]
  })
}

# Тригер: Lambda сама опитує чергу й викликає обробник із пачкою повідомлень
resource "aws_lambda_event_source_mapping" "measurements" {
  event_source_arn                   = aws_sqs_queue.measurements.arn
  function_name                      = aws_lambda_function.this["processor"].arn
  batch_size                         = var.batch_size
  maximum_batching_window_in_seconds = var.batch_window_seconds

  # У чергу повертаються лише невдалі повідомлення, а не вся пачка
  function_response_types = ["ReportBatchItemFailures"]

  # Обмеження паралельності = обмеження кількості з'єднань до бази
  scaling_config {
    maximum_concurrency = var.processor_max_concurrency
  }

  # Не починати обробку, доки немає таблиці й прав
  depends_on = [aws_lambda_invocation.migrate, aws_iam_role_policy.function]
}

# ---------- Сповіщення: у DLQ є хоч одне повідомлення ----------
resource "aws_sns_topic" "alerts" {
  name = "${var.project_name}-alerts"
}

resource "aws_sns_topic_subscription" "email" {
  count     = var.alert_email == "" ? 0 : 1
  topic_arn = aws_sns_topic.alerts.arn
  protocol  = "email"
  endpoint  = var.alert_email
}

resource "aws_cloudwatch_metric_alarm" "dlq_not_empty" {
  alarm_name          = "${var.project_name}-dlq-not-empty"
  alarm_description   = "У черзі недоставлених є повідомлення: див. lab3/docs/DLQ.md"
  namespace           = "AWS/SQS"
  metric_name         = "ApproximateNumberOfMessagesVisible"
  dimensions          = { QueueName = aws_sqs_queue.dlq.name }
  statistic           = "Maximum"
  period              = 60
  evaluation_periods  = 1
  comparison_operator = "GreaterThanThreshold"
  threshold           = 0
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.alerts.arn]
}
