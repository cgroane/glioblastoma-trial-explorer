output "state_bucket" {
  value = aws_s3_bucket.state.bucket
}

output "ci_plan_role_arn" {
  value = aws_iam_role.ci_plan.arn
}

output "ci_deploy_role_arns" {
  value = { for env, role in aws_iam_role.ci_deploy : env => role.arn }
}

output "permissions_boundary_arns" {
  value = { for env, p in aws_iam_policy.boundary : env => p.arn }
}

output "ci_refresh_role_arns" {
  value = { for env, role in aws_iam_role.ci_refresh : env => role.arn }
}
