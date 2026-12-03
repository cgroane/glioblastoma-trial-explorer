# staging environment. Applied by CI (role gte-ci-deploy-staging) or locally with an admin profile.
#   terraform -chdir=infra/envs/staging init -backend-config="bucket=gte-tfstate-<account_id>"
#   terraform -chdir=infra/envs/staging apply

terraform {
  required_version = ">= 1.10"
  required_providers {
    aws     = { source = "hashicorp/aws", version = "~> 6.0" }
    archive = { source = "hashicorp/archive", version = "~> 2.0" }
  }
  backend "s3" {
    # bucket is passed at init (-backend-config) so the account id isn't hard-coded in the repo
    key          = "envs/staging/terraform.tfstate"
    region       = "us-east-1"
    encrypt      = true
    use_lockfile = true # S3-native locking (Terraform >= 1.10) — no DynamoDB lock table
  }
}

variable "alarm_email" {
  type      = string
  default   = ""
  sensitive = true
}

provider "aws" {
  region = "us-east-1"
  default_tags {
    tags = { Project = "glioblastoma-trial-explorer", Environment = "staging", ManagedBy = "terraform" }
  }
}

module "stack" {
  source          = "../../modules/stack"
  env             = "staging"
  region          = "us-east-1"
  protect         = false
  lambda_dist_dir = "${path.root}/../../../packages/pipeline/dist/lambda"
  alarm_email     = var.alarm_email
}

output "site_url" { value = module.stack.site_url }
output "site_bucket" { value = module.stack.site_bucket }
output "distribution_id" { value = module.stack.distribution_id }
output "sync_function" { value = module.stack.sync_function }
output "publish_function" { value = module.stack.publish_function }
