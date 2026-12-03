# Data layer: the DynamoDB source of truth + the raw-payload bucket (claim-check store).
# Key schema must match packages/pipeline/src/db/table.ts (used for DynamoDB Local) — the integration
# tests exercise exactly these keys and indexes.

variable "env" { type = string }
variable "name_prefix" { type = string } # gte-<env>
variable "account_id" { type = string }
variable "protect" {
  description = "Production safety: deletion protection, point-in-time recovery, retain on destroy."
  type        = bool
}

resource "aws_dynamodb_table" "trials" {
  name         = "${var.name_prefix}-trials"
  billing_mode = "PAY_PER_REQUEST" # no capacity planning; ~$0 at this volume, scales automatically
  hash_key     = "PK"
  range_key    = "SK"

  attribute {
    name = "PK"
    type = "S"
  }
  attribute {
    name = "SK"
    type = "S"
  }
  attribute {
    name = "GSI1PK"
    type = "S"
  }
  attribute {
    name = "GSI1SK"
    type = "S"
  }

  global_secondary_index {
    name            = "GSI1"
    projection_type = "ALL"
    key_schema {
      attribute_name = "GSI1PK"
      key_type       = "HASH"
    }
    key_schema {
      attribute_name = "GSI1SK"
      key_type       = "RANGE"
    }
  }

  stream_enabled   = true
  stream_view_type = "NEW_AND_OLD_IMAGES"

  # Restore to any second in the last 35 days. On in every env: near-free, and identical settings avoid drift.
  point_in_time_recovery { enabled = true }
  deletion_protection_enabled = var.protect
  # Encryption at rest is always on in DynamoDB (AWS-owned key, no cost). A `server_side_encryption` block
  # would switch to a KMS key instead — only worth it for key-level audit/control (see .checkov.yaml).
}

resource "aws_s3_bucket" "raw" {
  bucket        = "${var.name_prefix}-raw-${var.account_id}"
  force_destroy = !var.protect
}

resource "aws_s3_bucket_versioning" "raw" {
  bucket = aws_s3_bucket.raw.id
  versioning_configuration { status = "Enabled" }
}

resource "aws_s3_bucket_public_access_block" "raw" {
  bucket                  = aws_s3_bucket.raw.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_server_side_encryption_configuration" "raw" {
  bucket = aws_s3_bucket.raw.id
  rule {
    apply_server_side_encryption_by_default { sse_algorithm = "AES256" }
  }
}

# Raw payloads are audit material: rarely read after the first week → cheaper storage class.
resource "aws_s3_bucket_lifecycle_configuration" "raw" {
  bucket = aws_s3_bucket.raw.id
  rule {
    id     = "infrequent-access"
    status = "Enabled"
    filter {}
    abort_incomplete_multipart_upload { days_after_initiation = 7 }
    transition {
      days          = 30
      storage_class = "STANDARD_IA"
    }
    noncurrent_version_expiration { noncurrent_days = 365 }
  }
}

output "table_name" { value = aws_dynamodb_table.trials.name }
output "table_arn" { value = aws_dynamodb_table.trials.arn }
output "stream_arn" { value = aws_dynamodb_table.trials.stream_arn }
output "raw_bucket" { value = aws_s3_bucket.raw.bucket }
output "raw_bucket_arn" { value = aws_s3_bucket.raw.arn }
