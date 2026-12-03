# ──────────────────────────────────────────────────────────────────────────────────────────────────────────
# Bootstrap — applied ONCE, by a human administrator, before CI can do anything.
#
# Solves the chicken-and-egg problem: CI needs (1) a place to store Terraform state and (2) an AWS role to
# assume, but those can't be created by the CI that needs them. Everything else is created by CI using the
# roles defined here.
#
#   AWS_PROFILE=gte-admin terraform -chdir=infra/bootstrap init
#   AWS_PROFILE=gte-admin terraform -chdir=infra/bootstrap apply -var-file=bootstrap.tfvars
#
# Creates:
#   - S3 bucket for Terraform state (versioned, encrypted, TLS-only, never public)
#   - GitHub OIDC identity provider (CI gets short-lived credentials; no AWS keys stored in GitHub)
#   - CI roles: plan (read-only, PRs) and deploy (per environment, least privilege + permissions boundary)
#   - A monthly budget alarm
# ──────────────────────────────────────────────────────────────────────────────────────────────────────────

terraform {
  required_version = ">= 1.10" # S3-native state locking (use_lockfile)
  required_providers {
    aws = { source = "hashicorp/aws", version = "~> 6.0" }
  }
  # Bootstrap state started local (the bucket didn't exist yet); after the first apply it was migrated
  # into the bucket it created:  terraform init -migrate-state -backend-config="bucket=gte-tfstate-<account_id>"
  backend "s3" {
    key          = "bootstrap/terraform.tfstate"
    region       = "us-east-1"
    encrypt      = true
    use_lockfile = true
  }
}

provider "aws" {
  region = var.region
  default_tags {
    tags = { Project = "glioblastoma-trial-explorer", ManagedBy = "terraform", Stack = "bootstrap" }
  }
}

data "aws_caller_identity" "current" {}

locals {
  account_id   = data.aws_caller_identity.current.account_id
  state_bucket = "gte-tfstate-${local.account_id}"
  environments = toset(["staging", "prod"])
}

# ── Terraform state bucket ────────────────────────────────────────────────────────────────────────────────

resource "aws_s3_bucket" "state" {
  bucket = local.state_bucket
  lifecycle { prevent_destroy = true }
}

resource "aws_s3_bucket_versioning" "state" {
  bucket = aws_s3_bucket.state.id
  versioning_configuration { status = "Enabled" } # recover from a corrupted/overwritten state file
}

resource "aws_s3_bucket_server_side_encryption_configuration" "state" {
  bucket = aws_s3_bucket.state.id
  rule {
    apply_server_side_encryption_by_default { sse_algorithm = "AES256" }
  }
}

resource "aws_s3_bucket_public_access_block" "state" {
  bucket                  = aws_s3_bucket.state.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_lifecycle_configuration" "state" {
  bucket = aws_s3_bucket.state.id
  rule {
    id     = "expire-old-state-versions"
    status = "Enabled"
    filter {}
    abort_incomplete_multipart_upload { days_after_initiation = 7 }
    noncurrent_version_expiration { noncurrent_days = 90 }
  }
}

resource "aws_s3_bucket_policy" "state" {
  bucket = aws_s3_bucket.state.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Sid       = "DenyInsecureTransport"
      Effect    = "Deny"
      Principal = "*"
      Action    = "s3:*"
      Resource  = [aws_s3_bucket.state.arn, "${aws_s3_bucket.state.arn}/*"]
      Condition = { Bool = { "aws:SecureTransport" = "false" } }
    }]
  })
}

# ── GitHub Actions OIDC ───────────────────────────────────────────────────────────────────────────────────

resource "aws_iam_openid_connect_provider" "github" {
  url            = "https://token.actions.githubusercontent.com"
  client_id_list = ["sts.amazonaws.com"]
}

# ── Budget ────────────────────────────────────────────────────────────────────────────────────────────────

resource "aws_budgets_budget" "monthly" {
  name         = "gte-monthly"
  budget_type  = "COST"
  limit_amount = tostring(var.monthly_budget_usd)
  limit_unit   = "USD"
  time_unit    = "MONTHLY"

  dynamic "notification" {
    for_each = [50, 100]
    content {
      comparison_operator        = "GREATER_THAN"
      threshold                  = notification.value
      threshold_type             = "PERCENTAGE"
      notification_type          = notification.value == 100 ? "FORECASTED" : "ACTUAL"
      subscriber_email_addresses = [var.budget_alert_email]
    }
  }
}
