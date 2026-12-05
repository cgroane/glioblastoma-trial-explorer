# ──────────────────────────────────────────────────────────────────────────────────────────────────────────
# CI roles, assumed by GitHub Actions via OIDC. Who can assume what is decided by the token's `sub` claim:
#
#   gte-ci-plan            ← pull requests and main      read-only: `terraform plan`, can't change anything
#   gte-ci-deploy-staging  ← GitHub environment "staging"     manages only gte-staging-* resources
#   gte-ci-deploy-prod     ← GitHub environment "production"  manages only gte-prod-* resources;
#                            the environment requires a human approval in GitHub before the job even starts
#   gte-ci-refresh-<env>   ← scheduled rebuild on main     site files + CDN invalidation only (bottom of file)
#
# Privilege-escalation guard: deploy roles may create IAM roles ONLY if those roles carry the environment's
# permissions boundary (gte-<env>-boundary). So even a compromised workflow can't mint an admin role.
# ──────────────────────────────────────────────────────────────────────────────────────────────────────────

locals {
  oidc_sub_prefix = var.github_oidc_subject_prefix
  github_env_name = { staging = "staging", prod = "production" }
}

data "aws_iam_policy_document" "trust_plan" {
  statement {
    actions = ["sts:AssumeRoleWithWebIdentity"]
    principals {
      type        = "Federated"
      identifiers = [aws_iam_openid_connect_provider.github.arn]
    }
    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:aud"
      values   = ["sts.amazonaws.com"]
    }
    condition {
      test     = "StringLike"
      variable = "token.actions.githubusercontent.com:sub"
      values   = ["${local.oidc_sub_prefix}:pull_request", "${local.oidc_sub_prefix}:ref:refs/heads/main"]
    }
  }
}

resource "aws_iam_role" "ci_plan" {
  name                 = "gte-ci-plan"
  assume_role_policy   = data.aws_iam_policy_document.trust_plan.json
  max_session_duration = 3600
}

resource "aws_iam_role_policy_attachment" "ci_plan_readonly" {
  role       = aws_iam_role.ci_plan.name
  policy_arn = "arn:aws:iam::aws:policy/ReadOnlyAccess"
}

resource "aws_iam_role_policy" "ci_plan_state" {
  name = "terraform-state"
  role = aws_iam_role.ci_plan.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = ["s3:ListBucket"], Resource = aws_s3_bucket.state.arn },
      { Effect = "Allow", Action = ["s3:GetObject"], Resource = "${aws_s3_bucket.state.arn}/*" },
      # `plan` takes the state lock (a .tflock object next to the state)
      { Effect = "Allow", Action = ["s3:PutObject", "s3:DeleteObject"], Resource = "${aws_s3_bucket.state.arn}/*.tflock" },
    ]
  })
}

# ── Per-environment deploy roles ──────────────────────────────────────────────────────────────────────────

data "aws_iam_policy_document" "trust_deploy" {
  for_each = local.environments
  statement {
    actions = ["sts:AssumeRoleWithWebIdentity"]
    principals {
      type        = "Federated"
      identifiers = [aws_iam_openid_connect_provider.github.arn]
    }
    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:aud"
      values   = ["sts.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:sub"
      values   = ["${local.oidc_sub_prefix}:environment:${local.github_env_name[each.key]}"]
    }
  }
}

resource "aws_iam_role" "ci_deploy" {
  for_each             = local.environments
  name                 = "gte-ci-deploy-${each.key}"
  assume_role_policy   = data.aws_iam_policy_document.trust_deploy[each.key].json
  max_session_duration = 3600
}

# The ceiling for every role the deploy role creates (Lambda execution roles, scheduler role): even if a
# role's own policy were too broad, it can never exceed this — and this only covers this env's resources.
resource "aws_iam_policy" "boundary" {
  for_each = local.environments
  name     = "gte-${each.key}-boundary"
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid    = "EnvResourcesOnly"
        Effect = "Allow"
        Action = [
          "dynamodb:*", "s3:GetObject", "s3:PutObject", "s3:ListBucket", "logs:CreateLogStream", "logs:PutLogEvents",
          "sqs:SendMessage", "sns:Publish", "lambda:InvokeFunction",
        ]
        Resource = [
          "arn:aws:dynamodb:${var.region}:${local.account_id}:table/gte-${each.key}-*",
          "arn:aws:s3:::gte-${each.key}-*",
          "arn:aws:logs:${var.region}:${local.account_id}:log-group:/aws/lambda/gte-${each.key}-*",
          "arn:aws:sqs:${var.region}:${local.account_id}:gte-${each.key}-*",
          "arn:aws:sns:${var.region}:${local.account_id}:gte-${each.key}-*",
          "arn:aws:lambda:${var.region}:${local.account_id}:function:gte-${each.key}-*",
        ]
      },
      {
        Sid      = "EventsDefaultBus"
        Effect   = "Allow"
        Action   = ["events:PutEvents"]
        Resource = "arn:aws:events:${var.region}:${local.account_id}:event-bus/default"
      },
      # These APIs have no resource-level permissions (AWS limitation).
      { Sid = "Telemetry", Effect = "Allow", Action = ["xray:PutTraceSegments", "xray:PutTelemetryRecords", "cloudwatch:PutMetricData"], Resource = "*" },
      { Sid = "NoIam", Effect = "Deny", Action = ["iam:*", "organizations:*", "account:*"], Resource = "*" },
    ]
  })
}

resource "aws_iam_role_policy" "ci_deploy" {
  for_each = local.environments
  name     = "deploy-${each.key}"
  role     = aws_iam_role.ci_deploy[each.key].id
  policy   = data.aws_iam_policy_document.deploy[each.key].json
}

data "aws_iam_policy_document" "deploy" {
  for_each = local.environments

  statement {
    sid       = "TerraformState"
    actions   = ["s3:ListBucket"]
    resources = [aws_s3_bucket.state.arn]
  }
  statement {
    sid       = "TerraformStateObjects"
    actions   = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"]
    resources = ["${aws_s3_bucket.state.arn}/envs/${each.key}/*"]
  }

  # Resources named for this environment only.
  statement {
    sid     = "EnvScopedResources"
    actions = ["s3:*", "dynamodb:*", "lambda:*", "sqs:*", "sns:*", "logs:*", "scheduler:*", "events:*", "cloudwatch:*"]
    resources = [
      "arn:aws:s3:::gte-${each.key}-*",
      "arn:aws:dynamodb:${var.region}:${local.account_id}:table/gte-${each.key}-*",
      "arn:aws:lambda:${var.region}:${local.account_id}:function:gte-${each.key}-*",
      "arn:aws:lambda:${var.region}:${local.account_id}:event-source-mapping:*",
      "arn:aws:sqs:${var.region}:${local.account_id}:gte-${each.key}-*",
      "arn:aws:sns:${var.region}:${local.account_id}:gte-${each.key}-*",
      "arn:aws:logs:${var.region}:${local.account_id}:log-group:/aws/lambda/gte-${each.key}-*",
      "arn:aws:logs:${var.region}:${local.account_id}:log-group:/aws/lambda/gte-${each.key}-*:*",
      "arn:aws:scheduler:${var.region}:${local.account_id}:schedule/default/gte-${each.key}-*",
      "arn:aws:events:${var.region}:${local.account_id}:rule/gte-${each.key}-*",
      "arn:aws:cloudwatch:${var.region}:${local.account_id}:alarm:gte-${each.key}-*",
    ]
  }

  # APIs that don't support resource-level permissions (AWS limitation) — read/describe/list style, plus
  # CloudFront, whose distributions get random IDs and so can't be name-scoped.
  statement {
    sid = "NonResourceScoped"
    actions = [
      "cloudfront:*", "lambda:CreateEventSourceMapping", "lambda:GetEventSourceMapping", "lambda:ListEventSourceMappings",
      "lambda:GetLayerVersion", "logs:DescribeLogGroups", "sqs:ListQueues", "sns:ListTopics", "dynamodb:ListTables",
      "dynamodb:DescribeLimits", "cloudwatch:DescribeAlarms", "scheduler:ListSchedules", "events:ListRules",
      "tag:GetResources", "sts:GetCallerIdentity",
    ]
    resources = ["*"]
  }

  # IAM: only roles/policies under this env's name, and only with the boundary attached.
  statement {
    sid       = "CreateBoundedRoles"
    actions   = ["iam:CreateRole", "iam:PutRolePermissionsBoundary"]
    resources = ["arn:aws:iam::${local.account_id}:role/gte-${each.key}-*"]
    condition {
      test     = "StringEquals"
      variable = "iam:PermissionsBoundary"
      values   = [aws_iam_policy.boundary[each.key].arn]
    }
  }
  statement {
    sid = "ManageEnvRoles"
    actions = [
      "iam:GetRole", "iam:DeleteRole", "iam:UpdateRole", "iam:TagRole", "iam:UntagRole", "iam:ListRolePolicies",
      "iam:ListAttachedRolePolicies", "iam:GetRolePolicy", "iam:PutRolePolicy", "iam:DeleteRolePolicy",
      "iam:ListInstanceProfilesForRole", "iam:UpdateAssumeRolePolicy",
    ]
    resources = ["arn:aws:iam::${local.account_id}:role/gte-${each.key}-*"]
  }
  statement {
    sid       = "PassEnvRolesToServices"
    actions   = ["iam:PassRole"]
    resources = ["arn:aws:iam::${local.account_id}:role/gte-${each.key}-*"]
    condition {
      test     = "StringEquals"
      variable = "iam:PassedToService"
      values   = ["lambda.amazonaws.com", "scheduler.amazonaws.com"]
    }
  }
  statement {
    sid       = "DenyBoundaryRemoval"
    effect    = "Deny"
    actions   = ["iam:DeleteRolePermissionsBoundary"]
    resources = ["*"]
  }
}

# ── Data-refresh roles (scheduled site rebuild) ───────────────────────────────────────────────────────────────
# The publisher Lambda writes a new snapshot whenever the data changes; the static pages must be rebuilt to
# show it. That rebuild runs on a schedule with no human in the loop, so it does NOT get the deploy role:
# it can replace the site's pages and invalidate the CDN — and nothing else. No infrastructure, no IAM, and an
# explicit Deny on data/ (owned by the publisher). It also rebuilds the commit already live in that env
# (read from the site's build.json), so it can never ship unreviewed code to prod.
#
#   gte-ci-refresh-<env>   ← workflows on main (refresh.yml)

data "aws_iam_policy_document" "trust_refresh" {
  statement {
    actions = ["sts:AssumeRoleWithWebIdentity"]
    principals {
      type        = "Federated"
      identifiers = [aws_iam_openid_connect_provider.github.arn]
    }
    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:aud"
      values   = ["sts.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:sub"
      values   = ["${local.oidc_sub_prefix}:ref:refs/heads/main"]
    }
  }
}

resource "aws_iam_role" "ci_refresh" {
  for_each             = local.environments
  name                 = "gte-ci-refresh-${each.key}"
  assume_role_policy   = data.aws_iam_policy_document.trust_refresh.json
  max_session_duration = 3600
}

data "aws_iam_policy_document" "refresh" {
  for_each = local.environments

  # `terraform output` (bucket + distribution names) reads this env's state; read-only, no lock needed.
  statement {
    sid       = "ReadState"
    actions   = ["s3:ListBucket"]
    resources = [aws_s3_bucket.state.arn]
  }
  statement {
    sid       = "ReadStateObjects"
    actions   = ["s3:GetObject"]
    resources = ["${aws_s3_bucket.state.arn}/envs/${each.key}/*"]
  }

  statement {
    sid       = "SiteBucketList"
    actions   = ["s3:ListBucket"]
    resources = ["arn:aws:s3:::gte-${each.key}-site-${local.account_id}"]
  }
  statement {
    sid       = "SiteObjects"
    actions   = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"]
    resources = ["arn:aws:s3:::gte-${each.key}-site-${local.account_id}/*"]
  }
  statement {
    sid       = "NeverTouchPublishedData"
    effect    = "Deny"
    actions   = ["s3:PutObject", "s3:DeleteObject"]
    resources = ["arn:aws:s3:::gte-${each.key}-site-${local.account_id}/data/*"]
  }

  # Distribution IDs are random, so this can't be name-scoped; an invalidation only empties the cache.
  statement {
    sid       = "Invalidate"
    actions   = ["cloudfront:CreateInvalidation"]
    resources = ["arn:aws:cloudfront::${local.account_id}:distribution/*"]
  }
}

resource "aws_iam_role_policy" "ci_refresh" {
  for_each = local.environments
  name     = "refresh-${each.key}"
  role     = aws_iam_role.ci_refresh[each.key].id
  policy   = data.aws_iam_policy_document.refresh[each.key].json
}
