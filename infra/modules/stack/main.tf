# One environment = this stack. staging and prod call it with different inputs; nothing else differs,
# so environment drift is visible in a diff of two short files (envs/*/main.tf).

terraform {
  required_providers {
    aws = { source = "hashicorp/aws" }
  }
}

variable "env" { type = string }
variable "region" { type = string }
variable "protect" {
  description = "Prod-grade safety (deletion protection, PITR, retain buckets)."
  type        = bool
}
variable "lambda_dist_dir" { type = string }
variable "alarm_email" {
  type      = string
  default   = ""
  sensitive = true
}

data "aws_caller_identity" "current" {}

locals {
  name_prefix = "gte-${var.env}"
  account_id  = data.aws_caller_identity.current.account_id
  # Created by infra/bootstrap; every role this stack creates must carry it. Built as a string rather than
  # looked up with a data source: the lookup needs iam:GetPolicy*, which the CI deploy role deliberately lacks.
  boundary_arn = "arn:aws:iam::${local.account_id}:policy/${local.name_prefix}-boundary"
}

module "data" {
  source      = "../data"
  env         = var.env
  name_prefix = local.name_prefix
  account_id  = local.account_id
  protect     = var.protect
}

module "site" {
  source      = "../site"
  name_prefix = local.name_prefix
  account_id  = local.account_id
  protect     = var.protect
}

module "pipeline" {
  source                   = "../pipeline"
  env                      = var.env
  name_prefix              = local.name_prefix
  region                   = var.region
  account_id               = local.account_id
  permissions_boundary_arn = local.boundary_arn
  table_name               = module.data.table_name
  table_arn                = module.data.table_arn
  stream_arn               = module.data.stream_arn
  raw_bucket               = module.data.raw_bucket
  raw_bucket_arn           = module.data.raw_bucket_arn
  site_bucket              = module.site.bucket
  site_bucket_arn          = module.site.bucket_arn
  lambda_dist_dir          = var.lambda_dist_dir
  alarm_email              = var.alarm_email
}

output "site_url" { value = module.site.url }
output "site_bucket" { value = module.site.bucket }
output "distribution_id" { value = module.site.distribution_id }
output "table_name" { value = module.data.table_name }
output "sync_function" { value = module.pipeline.sync_function }
output "publish_function" { value = module.pipeline.publish_function }
