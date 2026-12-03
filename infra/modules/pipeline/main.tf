# Backend jobs: nightly sync (Scheduler → Lambda) and change-driven publish (DynamoDB Stream → Lambda),
# with retries, dead-letter queues and alarms. All roles carry the environment's permissions boundary.

terraform {
  required_providers {
    aws     = { source = "hashicorp/aws" }
    archive = { source = "hashicorp/archive" }
  }
}

variable "env" { type = string }
variable "name_prefix" { type = string }
variable "region" { type = string }
variable "account_id" { type = string }
variable "permissions_boundary_arn" { type = string }
variable "table_name" { type = string }
variable "table_arn" { type = string }
variable "stream_arn" { type = string }
variable "raw_bucket" { type = string }
variable "raw_bucket_arn" { type = string }
variable "site_bucket" { type = string }
variable "site_bucket_arn" { type = string }
variable "lambda_dist_dir" { type = string }
variable "sync_schedule" {
  description = <<-EOT
    When the sync runs (UTC). Every 12 h, so the freshness target (data < 24 h old) survives one failed run,
    and the 24 h staleness alarm never sits on a boundary.
  EOT
  type        = string
  default     = "cron(0 6,18 * * ? *)"
}
variable "alarm_email" {
  type      = string
  default   = ""
  sensitive = true
}
variable "log_retention_days" {
  type    = number
  default = 30
}

locals {
  common_env = {
    APP_ENV              = var.env
    TRIALS_TABLE         = var.table_name
    RAW_BUCKET           = var.raw_bucket
    SITE_BUCKET          = var.site_bucket
    SYNC_SOURCE          = "live"
    PUBLISH_MAX_DROP_PCT = "20"
    NODE_OPTIONS         = "--enable-source-maps" # readable stack traces from the minified bundle
  }
}

# ── Packaging ─────────────────────────────────────────────────────────────────────────────────────────────

data "archive_file" "lambda" {
  for_each    = toset(["sync", "publish"])
  type        = "zip"
  source_dir  = "${var.lambda_dist_dir}/${each.key}"
  output_path = "${path.root}/.build/${each.key}.zip"
}

# ── Execution roles (least privilege, bounded) ────────────────────────────────────────────────────────────

data "aws_iam_policy_document" "lambda_trust" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "sync" {
  name                 = "${var.name_prefix}-sync-lambda"
  assume_role_policy   = data.aws_iam_policy_document.lambda_trust.json
  permissions_boundary = var.permissions_boundary_arn
}

resource "aws_iam_role_policy" "sync" {
  role = aws_iam_role.sync.id
  name = "sync"
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "TrialsTable"
        Effect   = "Allow"
        Action   = ["dynamodb:Query", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:ConditionCheckItem"]
        Resource = [var.table_arn, "${var.table_arn}/index/GSI1"]
      },
      { Sid = "RawPayloads", Effect = "Allow", Action = ["s3:PutObject"], Resource = "${var.raw_bucket_arn}/raw/*" },
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "${aws_cloudwatch_log_group.lambda["sync"].arn}:*"
      },
      { Sid = "Tracing", Effect = "Allow", Action = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"], Resource = "*" },
      { Sid = "DeadLetters", Effect = "Allow", Action = ["sqs:SendMessage"], Resource = aws_sqs_queue.dlq["sync"].arn },
    ]
  })
}

resource "aws_iam_role" "publish" {
  name                 = "${var.name_prefix}-publish-lambda"
  assume_role_policy   = data.aws_iam_policy_document.lambda_trust.json
  permissions_boundary = var.permissions_boundary_arn
}

resource "aws_iam_role_policy" "publish" {
  role = aws_iam_role.publish.id
  name = "publish"
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "ReadTrials"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = [var.table_arn, "${var.table_arn}/index/GSI1"]
      },
      {
        Sid      = "ReadStream"
        Effect   = "Allow"
        Action   = ["dynamodb:GetRecords", "dynamodb:GetShardIterator", "dynamodb:DescribeStream", "dynamodb:ListStreams"]
        Resource = var.stream_arn
      },
      # Without ListBucket, S3 answers GetObject on a missing key with 403 instead of 404 — the very first
      # publish (no manifest yet) would fail. Scoped to the data/ prefix.
      {
        Sid       = "ListSnapshots"
        Effect    = "Allow"
        Action    = ["s3:ListBucket"]
        Resource  = var.site_bucket_arn
        Condition = { StringLike = { "s3:prefix" = ["data/*"] } }
      },
      # Only the data/ prefix: the publisher can't overwrite site code.
      {
        Sid      = "WriteSnapshots"
        Effect   = "Allow"
        Action   = ["s3:GetObject", "s3:PutObject"]
        Resource = "${var.site_bucket_arn}/data/*"
      },
      { Sid = "Announce", Effect = "Allow", Action = ["events:PutEvents"], Resource = "arn:aws:events:${var.region}:${var.account_id}:event-bus/default" },
      { Sid = "FailedBatches", Effect = "Allow", Action = ["sqs:SendMessage"], Resource = aws_sqs_queue.dlq["publish"].arn },
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "${aws_cloudwatch_log_group.lambda["publish"].arn}:*"
      },
      { Sid = "Tracing", Effect = "Allow", Action = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"], Resource = "*" },
    ]
  })
}

# ── Functions ─────────────────────────────────────────────────────────────────────────────────────────────

resource "aws_cloudwatch_log_group" "lambda" {
  for_each          = toset(["sync", "publish"])
  name              = "/aws/lambda/${var.name_prefix}-${each.key}"
  retention_in_days = var.log_retention_days # logs aren't free forever
}

resource "aws_lambda_function" "sync" {
  function_name    = "${var.name_prefix}-sync"
  role             = aws_iam_role.sync.arn
  runtime          = "nodejs24.x"
  architectures    = ["arm64"] # Graviton: ~20% cheaper per GB-second
  handler          = "index.handler"
  filename         = data.archive_file.lambda["sync"].output_path
  source_code_hash = data.archive_file.lambda["sync"].output_base64sha256
  memory_size      = 512
  timeout          = 300 # well above a normal run (~10 s); bounds a hung upstream
  # At most one sync at a time. Overlap is already safe (optimistic locking); this makes it impossible.
  reserved_concurrent_executions = 1
  environment { variables = local.common_env }
  tracing_config { mode = "Active" }
  # Async invocations (the Scheduler) that still fail after Lambda's own retries land here.
  dead_letter_config { target_arn = aws_sqs_queue.dlq["sync"].arn }
  depends_on = [aws_cloudwatch_log_group.lambda]
}

resource "aws_lambda_function" "publish" {
  function_name    = "${var.name_prefix}-publish"
  role             = aws_iam_role.publish.arn
  runtime          = "nodejs24.x"
  architectures    = ["arm64"]
  handler          = "index.handler"
  filename         = data.archive_file.lambda["publish"].output_path
  source_code_hash = data.archive_file.lambda["publish"].output_base64sha256
  memory_size      = 512
  timeout          = 120
  # One publish at a time. A stream can have several shards processed in parallel; on the first staging run two
  # invocations raced, both saw "no manifest" and both published (harmless — identical content-addressed
  # snapshot — but wasted work and a duplicate event). With 1, concurrent batches queue and the second sees
  # "unchanged".
  reserved_concurrent_executions = 1
  environment { variables = local.common_env }
  tracing_config { mode = "Active" }
  depends_on = [aws_cloudwatch_log_group.lambda]
}

# ── Trigger 1: nightly schedule → sync ────────────────────────────────────────────────────────────────────

resource "aws_iam_role" "scheduler" {
  name                 = "${var.name_prefix}-scheduler"
  permissions_boundary = var.permissions_boundary_arn
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "scheduler.amazonaws.com" }
      Action    = "sts:AssumeRole"
      Condition = { StringEquals = { "aws:SourceAccount" = var.account_id } } # confused-deputy guard
    }]
  })
}

resource "aws_iam_role_policy" "scheduler" {
  role = aws_iam_role.scheduler.id
  name = "invoke-sync"
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = "lambda:InvokeFunction", Resource = aws_lambda_function.sync.arn },
      { Effect = "Allow", Action = "sqs:SendMessage", Resource = aws_sqs_queue.dlq["sync"].arn },
    ]
  })
}

resource "aws_scheduler_schedule" "sync" {
  name                         = "${var.name_prefix}-scheduled-sync"
  schedule_expression          = var.sync_schedule
  schedule_expression_timezone = "UTC"
  flexible_time_window { mode = "OFF" }
  target {
    arn      = aws_lambda_function.sync.arn
    role_arn = aws_iam_role.scheduler.arn
    retry_policy {
      maximum_retry_attempts       = 2
      maximum_event_age_in_seconds = 3600
    }
    dead_letter_config { arn = aws_sqs_queue.dlq["sync"].arn }
  }
}

# ── Trigger 2: trial changes → publish ────────────────────────────────────────────────────────────────────

resource "aws_lambda_event_source_mapping" "publish" {
  event_source_arn = var.stream_arn
  function_name    = aws_lambda_function.publish.arn
  # TRIM_HORIZON, not LATEST: a new/recreated mapping takes ~1 min to enable, and LATEST would silently skip
  # every change written in that window (it did, on the first staging deploy). Replaying old records is
  # harmless because the publisher reads full table state, not the records themselves.
  starting_position                  = "TRIM_HORIZON"
  batch_size                         = 1000
  maximum_batching_window_in_seconds = 60 # one publish per sync, not one per changed trial
  bisect_batch_on_function_error     = true
  maximum_retry_attempts             = 3
  maximum_record_age_in_seconds      = 3600
  destination_config {
    on_failure { destination_arn = aws_sqs_queue.dlq["publish"].arn }
  }
  # Only trial items matter; sync-run audit records also hit the stream and are ignored here.
  filter_criteria {
    filter { pattern = jsonencode({ dynamodb = { NewImage = { entity = { S = ["trial"] } } } }) }
  }
}

# ── Failure plumbing: DLQs, alarms, notifications ─────────────────────────────────────────────────────────

resource "aws_sqs_queue" "dlq" {
  for_each                  = toset(["sync", "publish"])
  name                      = "${var.name_prefix}-${each.key}-dlq"
  message_retention_seconds = 1209600 # 14 days to investigate
  sqs_managed_sse_enabled   = true
}

resource "aws_sns_topic" "alarms" {
  name              = "${var.name_prefix}-alarms"
  kms_master_key_id = "alias/aws/sns"
}

data "aws_iam_policy_document" "alarms_topic" {
  statement {
    sid     = "CloudWatchAlarmsPublish"
    actions = ["sns:Publish"]
    principals {
      type        = "Service"
      identifiers = ["cloudwatch.amazonaws.com"]
    }
    resources = [aws_sns_topic.alarms.arn]
    condition {
      test     = "StringEquals"
      variable = "aws:SourceAccount"
      values   = [var.account_id]
    }
  }
}

# The topic is encrypted with the AWS-managed SNS key, so CloudWatch needs an explicit grant to publish.
resource "aws_sns_topic_policy" "alarms" {
  arn    = aws_sns_topic.alarms.arn
  policy = data.aws_iam_policy_document.alarms_topic.json
}

resource "aws_sns_topic_subscription" "email" {
  count     = var.alarm_email == "" ? 0 : 1
  topic_arn = aws_sns_topic.alarms.arn
  protocol  = "email"
  endpoint  = var.alarm_email
}

locals {
  alarms = {
    sync-errors = {
      description = "The scheduled sync failed (guard tripped, upstream down, or a bug). Last good data stays live."
      namespace   = "AWS/Lambda", metric = "Errors", stat = "Sum", period = 3600, missing = "notBreaching"
      comparison  = "GreaterThanOrEqualToThreshold"
      dimensions  = { FunctionName = aws_lambda_function.sync.function_name }
    }
    publish-errors = {
      description = "The publisher failed to export a snapshot."
      namespace   = "AWS/Lambda", metric = "Errors", stat = "Sum", period = 3600, missing = "notBreaching"
      comparison  = "GreaterThanOrEqualToThreshold"
      dimensions  = { FunctionName = aws_lambda_function.publish.function_name }
    }
    publish-refused = {
      description = "A publish guard refused a snapshot (e.g. trial count dropped sharply). Needs a human."
      namespace   = "GTE/Pipeline", metric = "PublishRefused", stat = "Sum", period = 3600, missing = "notBreaching"
      comparison  = "GreaterThanOrEqualToThreshold"
      dimensions  = { Env = var.env }
    }
    data-stale = {
      description = "No successful sync in 24 hours (two scheduled runs missed) — the site is serving stale data."
      namespace   = "GTE/Pipeline", metric = "SyncSucceeded", stat = "Sum", period = 86400, missing = "breaching"
      dimensions  = { Env = var.env }
      comparison  = "LessThanThreshold"
    }
  }
}

resource "aws_cloudwatch_metric_alarm" "pipeline" {
  for_each            = local.alarms
  alarm_name          = "${var.name_prefix}-${each.key}"
  alarm_description   = each.value.description
  namespace           = each.value.namespace
  metric_name         = each.value.metric
  statistic           = each.value.stat
  period              = each.value.period
  evaluation_periods  = 1
  threshold           = 1
  comparison_operator = each.value.comparison
  treat_missing_data  = each.value.missing
  dimensions          = each.value.dimensions
  alarm_actions       = [aws_sns_topic.alarms.arn]
  ok_actions          = [aws_sns_topic.alarms.arn]
}

resource "aws_cloudwatch_metric_alarm" "dlq" {
  for_each            = aws_sqs_queue.dlq
  alarm_name          = "${var.name_prefix}-${each.key}-dlq-not-empty"
  alarm_description   = "Failed ${each.key} events are waiting in ${each.value.name} for investigation."
  namespace           = "AWS/SQS"
  metric_name         = "ApproximateNumberOfMessagesVisible"
  statistic           = "Maximum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"
  treat_missing_data  = "notBreaching"
  dimensions          = { QueueName = each.value.name }
  alarm_actions       = [aws_sns_topic.alarms.arn]
}

output "sync_function" { value = aws_lambda_function.sync.function_name }
output "publish_function" { value = aws_lambda_function.publish.function_name }
output "alarm_topic_arn" { value = aws_sns_topic.alarms.arn }
