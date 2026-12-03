variable "region" {
  type    = string
  default = "us-east-1"
}

variable "github_repo" {
  description = "owner/name of the GitHub repository allowed to assume the CI roles"
  type        = string
  default     = "cgroane/glioblastoma-trial-explorer"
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
