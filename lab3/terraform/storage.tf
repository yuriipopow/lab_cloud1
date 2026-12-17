# Знімки камер (docs/BLOB.md). Доступ — лише через підписані URL, які видають функції.
resource "aws_s3_bucket" "images" {
  bucket        = "${var.project_name}-images-${data.aws_caller_identity.current.account_id}"
  force_destroy = true # terraform destroy видалить бакет разом зі знімками
}

resource "aws_s3_bucket_public_access_block" "images" {
  bucket                  = aws_s3_bucket.images.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_lifecycle_configuration" "images" {
  bucket = aws_s3_bucket.images.id
  rule {
    id     = "expire-images"
    status = "Enabled"
    filter {}
    expiration {
      days = 7
    }
  }
}
