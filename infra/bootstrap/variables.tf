variable "region" {
  type    = string
  default = "us-east-1"
}

variable "github_oidc_subject_prefix" {
  description = <<-EOT
    Start of the `sub` claim in this repository's GitHub OIDC tokens; only tokens starting with it can assume
    the CI roles. This repo uses GitHub's immutable subject format, which includes the numeric owner and repo
    IDs ("repo:<owner>@<owner_id>/<name>@<repo_id>"), so a deleted-and-recreated repo with the same name can't
    assume these roles. Look it up with:
      gh api repos/<owner>/<name>/actions/oidc/customization/sub --jq .sub_claim_prefix
  EOT
  type        = string
  default     = "repo:cgroane@10970973/glioblastoma-trial-explorer@1479809056"
}

variable "monthly_budget_usd" {
  type    = number
  default = 10
}

variable "budget_alert_email" {
  description = "Where budget alerts go. Set in bootstrap.tfvars (gitignored) — never committed."
  type        = string
  sensitive   = true
}
