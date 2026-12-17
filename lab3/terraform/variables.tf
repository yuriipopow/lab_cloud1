variable "aws_region" {
  type    = string
  default = "eu-north-1"
}

variable "project_name" {
  type    = string
  default = "lab3-iot"
}

variable "alert_email" {
  description = "Пошта для сповіщення про повідомлення в DLQ. Порожньо — без підписки"
  type        = string
  default     = ""
}

# ---------- Черга і обробник ----------
variable "batch_size" {
  description = "Найбільше повідомлень на один виклик обробника"
  type        = number
  default     = 50
}

variable "batch_window_seconds" {
  description = "Скільки чекати, поки назбирається пачка"
  type        = number
  default     = 1
}

variable "processor_max_concurrency" {
  description = "Найбільше одночасних обробників = найбільше їхніх з'єднань до бази (мінімум AWS — 2)"
  type        = number
  default     = 5
  validation {
    condition     = var.processor_max_concurrency >= 2
    error_message = "AWS дозволяє maximum_concurrency від 2."
  }
}

variable "processor_timeout_seconds" {
  type    = number
  default = 10
}

variable "max_receive_count" {
  description = "Після скількох невдалих спроб повідомлення переходить у DLQ"
  type        = number
  default     = 3
}

# ---------- Захист приймача ----------
variable "throttle_rate" {
  description = "Запитів за секунду на ключ (емулятор надсилає до ~150/с)"
  type        = number
  default     = 200
}

variable "throttle_burst" {
  type    = number
  default = 200
}

variable "daily_quota" {
  description = "Запитів на добу на ключ: запобіжник від забутого емулятора"
  type        = number
  default     = 300000
}
