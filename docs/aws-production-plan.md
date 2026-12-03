# AWS production plan

How this system runs on AWS: hosting, storage, content updates, what the backend is responsible for, who can do what,
and what happens when something fails.

This isn't only a plan. The design below is written in Terraform ([`infra/`](../infra)) and running: staging deploys
automatically from `main`, and production deploys the same commit after a manual approval.

## The shape of it

```
                         ┌──────────────── every 12 h ─────────────────┐
                         ▼                                             │
 ClinicalTrials.gov ◀── Sync Lambda ──raw payloads──▶ S3 raw bucket    EventBridge Scheduler
       API v2            │                            (versioned)
                         │ writes only real changes
                         ▼
                   DynamoDB table ──Stream──▶ Publish Lambda ──▶ S3 site bucket: data/ (snapshot + manifest)
                   (source of truth)                                        │
                                                                            │  GitHub Actions (on deploy, and when the
                                                                            │  live site is behind the data): next build
                                                                            ▼
               readers ──HTTPS──▶ CloudFront ──OAC──▶ S3 site bucket: HTML, JS, CSS (private)
```

**The key decision: the backend runs when the data changes, not when someone loads a page.** Trials change a few
times a day at most, and readers only read. So the backend's job is to keep a published copy of the data correct and
current, and the reader-facing side is static files on a CDN.

|          | Why it matters here                                                                                  |
| -------- | ---------------------------------------------------------------------------------------------------- |
| Scale    | CloudFront serves any number of readers. DynamoDB and Lambda never see reader traffic                |
| Security | No public API and no database reachable from the internet. The attack surface is a CDN serving files |
| Speed    | Pre-rendered HTML from edge caches. No cold starts or database calls on page loads                   |
| Failure  | If the backend fails, the last good site keeps serving. Readers can't be affected by a sync failure  |
| Cost     | About $0/month at this size. Everything is pay-per-use, with nothing idle                            |

## Hosting

- **S3 (private) + CloudFront.** The bucket blocks all public access. CloudFront reads it through **Origin Access
  Control**, and the bucket policy only allows this distribution, over TLS. Requesting the bucket directly returns 403.
- **A CloudFront Function** rewrites `/trials/NCT…/` to `/trials/NCT…/index.html`, because S3 origins don't serve directory
  indexes. Missing pages return the site's 404 page (S3 returns 403 for a missing key in a private bucket, so both map to
  it).
- **Caching** by path:

  | Path                                                       | Cache                                            | Why                                                 |
  | ---------------------------------------------------------- | ------------------------------------------------ | --------------------------------------------------- |
  | `/_next/static/*` (JS/CSS with a content hash in the name) | 1 year, `immutable`                              | A new build produces new file names                 |
  | `/data/snapshots/<id>/*`                                   | 1 year, `immutable`                              | Snapshot folders are never modified                 |
  | `/data/manifest.json`                                      | 60 s, then `stale-while-revalidate`              | The pointer that changes when new data is published |
  | HTML                                                       | Browser revalidates every time; CloudFront 5 min | Pages are rebuilt when data changes                 |

  The query string isn't part of the cache key. Filters run in the browser, so `/?status=open` is served from the
  same cached copy as `/`.
- **Security headers** on every response: HSTS, a Content-Security-Policy, `X-Content-Type-Options`, `frame-ancestors 'none'`
  and a referrer policy. One trade-off: the CSP allows inline scripts, because a static export inlines its startup
  script and there's no server to issue per-request nonces.
- HTTP/2 and HTTP/3, IPv6, Brotli/gzip, North America + Europe edges (`PriceClass_100`).

## Storage

| Store                                    | Holds                                                              | Settings                                                                                     |
| ---------------------------------------- | ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| **DynamoDB** (one table per environment) | Current state of every trial, its change history, sync run records | On-demand capacity, point-in-time recovery, Streams. Production also has deletion protection |
| **S3 raw bucket**                        | Every raw API payload, by SHA-256                                  | Versioned, encrypted, private. Moves to Infrequent Access after 30 days                      |
| **S3 site bucket**                       | The built site and the published data snapshots                    | Versioned, encrypted, private, read only by CloudFront                                       |
| **S3 state bucket**                      | Terraform state                                                    | Versioned, encrypted, TLS only, S3-native locking                                            |

Why DynamoDB rather than a relational database: the database is written by one job and read by one job, never by
readers. It needs change tracking more than ad-hoc queries, and Streams provide change tracking for free. It also
needs no VPC, no connection pool and no password: Lambda authenticates with IAM. The table design is in
[`data-model.md`](data-model.md#dynamodb-the-source-of-truth).

Raw payloads go to S3 instead of DynamoDB because DynamoDB items are capped at 400 KB. Keeping them also means any
stored trial can be re-derived from exactly what the registry sent.

## Content updates

**Trial data** flows on its own:

1. **EventBridge Scheduler** runs the sync Lambda at 06:00 and 18:00 UTC.
2. **Sync** fetches the cohort from ClinicalTrials.gov, validates and normalizes each study, and compares a content hash
   with what's stored. **Only trials that actually changed are written.** An unchanged registry means zero writes.
3. Each write appears on the **DynamoDB Stream**. The publish Lambda waits up to 60 s to batch them, so one sync produces
   one publish, not one per trial.
4. **Publish** reads the full current state from the table, writes a new immutable snapshot folder, and writes
   `manifest.json` **last**. Readers never see a manifest pointing at files that aren't there yet. If the content hash
   equals the live one, it stops and publishes nothing.
5. **Rebuild.** Pages are pre-rendered, so new data reaches the HTML on the next build. A scheduled GitHub Actions job
   (`refresh.yml`, 40 minutes after each sync) compares the live site's `/build.json` with the current manifest. If the
   site is behind, it rebuilds **the commit that's already deployed** with the new data and uploads it.

So data is at most about 12 hours old under normal operation. The site shows when its data was fetched, and warns
readers if it's more than 48 hours old.

**Code** goes through `main`:

```
pull request ──▶ main ──▶ staging (automatic) ──▶ production (after a required reviewer approves)
```

Every pull request runs lint, type checks, unit tests, integration tests against DynamoDB Local, a full site build,
Playwright end-to-end and accessibility tests, Terraform validation, a Checkov security scan, and a read-only Terraform
plan for both environments. A merge to `main` runs all of that again, then applies to staging, deploys the site and
smoke-tests it. Production waits in a GitHub environment that requires approval and only accepts `main`, then deploys
**the same commit**.

Because pages contain data, staging and production HTML are different files. What gets promoted is the commit, built the
same way against each environment's own data. The data is checked separately: the same schemas validate it in the
pipeline and again at build time, where invalid data fails the build.

**Hand-written content** (the glossary and curator corrections) lives in git, so it's reviewed in pull requests and
deployed like code.

## Backend responsibilities

| Component           | Responsible for                                                                                                 | Not responsible for                          |
| ------------------- | --------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| **Sync Lambda**     | Fetching the cohort, validating input, normalizing, change detection, writing changes + history, the run record | Publishing; anything readers see             |
| **Publish Lambda**  | Turning the table's current state into a published snapshot; refusing a suspicious one                          | Talking to ClinicalTrials.gov; building HTML |
| **GitHub Actions**  | Tests, infrastructure changes, building and uploading the site                                                  | Touching data. It can't write to `data/`     |
| **CloudFront + S3** | Serving files, caching, TLS, security headers                                                                   | Any logic beyond the URL rewrite             |

Both Lambdas are thin: they read their configuration (validated at cold start, so a misconfiguration fails on the first
call with a readable error), build their dependencies, and call the same tested functions the local CLI uses. They run
Node 24 on arm64, bundle the AWS SDK version the tests ran against, and have **reserved concurrency of 1** so two syncs
or two publishes can never overlap.

## Permissions

Each piece gets only what its job needs, scoped to its own environment. All names are prefixed `gte-<env>-`, and every
policy is written against those prefixes.

| Who                            | Can                                                                                                   | Can't                                                                                |
| ------------------------------ | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| **Sync Lambda**                | Query/Put/Update this env's table; put objects under `raw/`                                           | Read the site bucket; delete anything                                                |
| **Publish Lambda**             | Query the table, read its stream; read/write `data/` in the site bucket; announce `SnapshotPublished` | Write the table; touch site HTML                                                     |
| **Scheduler**                  | Invoke the sync Lambda                                                                                | Anything else. Its trust policy checks `aws:SourceAccount`                           |
| **CloudFront**                 | Read the site bucket (via OAC)                                                                        | Write anything                                                                       |
| **CI: `gte-ci-plan`**          | Read-only, for `terraform plan` on pull requests                                                      | Change anything                                                                      |
| **CI: `gte-ci-deploy-<env>`**  | Manage that environment's resources                                                                   | Touch the other environment; create IAM roles without the env's permissions boundary |
| **CI: `gte-ci-refresh-<env>`** | Replace site files, invalidate the CDN                                                                | Apply Terraform, change IAM or Lambda, write `data/` (explicitly denied)             |

**No AWS keys exist in GitHub.** Workflows exchange a GitHub-signed OIDC token for credentials lasting at most an hour.
Each role's trust policy names this repository and the exact context allowed to use it:

- The plan role: pull requests and `main`.
- Deploy roles: their GitHub environment only. The production environment requires an approval.
- Refresh roles: `main` only.

Pull requests from forks can't assume any role.

**Stopping a deploy role from granting itself more access.** A role that can create IAM roles can normally create an
admin role and use it. Here a deploy role can only create roles that carry its environment's **permissions boundary**.
The boundary only allows that environment's resources and denies all IAM actions. Removing a boundary is explicitly
denied. Even a compromised workflow can't get more access than the environment's own workload has.

**Data minimization** is part of permissions too. Registry records include site staff names, emails and phone numbers.
The pipeline never reads them, so there's nothing to protect or leak.

## Failure handling

The guiding rule: **a failure leaves the last good site in place.** Readers keep getting correct, slightly older data,
and a person gets an email.

| What fails                                                                                 | What happens                                                                                                                                                | Who finds out                                                                                 |
| ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| ClinicalTrials.gov slow or down                                                            | Every request has a timeout. Retries back off exponentially with jitter. The run is marked failed; nothing is written                                       | `sync-errors` alarm                                                                           |
| The API returns empty or malformed data                                                    | Guards abort **before any write**: zero results; more than 10% invalid; or more than 20% of the cohort vanishing                                            | `sync-errors` alarm; the reason is in the run record                                          |
| One bad record                                                                             | Quarantined with the reason; the rest of the batch continues                                                                                                | Listed in the run record                                                                      |
| Sync crashes midway                                                                        | Re-running is safe: unchanged trials aren't rewritten. Scheduler retries twice, then the event goes to a dead-letter queue                                  | `sync-dlq-not-empty` alarm                                                                    |
| Two writers at once                                                                        | Conditional writes reject the stale one. It's counted as a conflict, and the next run reconciles                                                            | Run record                                                                                    |
| Publish sees a suspicious snapshot (trial count down > 20%, schema mismatch, empty cohort) | Refuses. The previous snapshot stays live. A person can force it after checking                                                                             | `publish-refused` alarm                                                                       |
| Publish crashes                                                                            | The stream retries, splits the batch to isolate a bad record, then sends it to a dead-letter queue. Publishing is idempotent, so retries are safe           | `publish-errors`, `publish-dlq-not-empty`                                                     |
| No successful sync for 24 h                                                                | —                                                                                                                                                           | `data-stale` alarm (missing data counts as failing). The site itself warns readers after 48 h |
| Bad data reaches a build                                                                   | Schema validation fails the build; nothing is uploaded                                                                                                      | Failed workflow                                                                               |
| A deploy breaks the site                                                                   | Smoke tests fail the workflow before production is offered. To roll back, redeploy the previous commit. Old JS/CSS files are kept, so open tabs don't break | Failed workflow                                                                               |
| A reader's data request hangs                                                              | The page times out after 15 s and offers "Try again". The first 25 trials, the chart and every trial page are already plain HTML                            | —                                                                                             |

Alarms go to an encrypted SNS topic that emails the operator, and recovery sends an OK notification too. Lambdas log
structured JSON (queryable in CloudWatch Logs Insights), publish custom metrics through log lines (no extra API calls),
and trace with X-Ray. Logs are kept 30 days.

A monthly **AWS Budget** alarm covers the other kind of failure: a surprise bill.

## What I'd change for a larger production

| Situation                         | Change                                                                                                                                                                                                                                                                                                                 |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A real organization               | **One AWS account per environment** (AWS Organizations) instead of one account with environment-scoped policies. An account boundary is the strongest isolation AWS offers                                                                                                                                             |
| A custom domain                   | ACM certificate + Route 53 alias; HSTS preload                                                                                                                                                                                                                                                                         |
| Faster updates                    | Trigger the rebuild from the `SnapshotPublished` event (CodeBuild, or a GitHub dispatch) instead of a twice-daily check                                                                                                                                                                                                |
| Pages need to update individually | Server-rendered Next.js on Lambda (OpenNext) with **incremental static regeneration**: revalidate just the changed trial pages, without a full rebuild                                                                                                                                                                 |
| Tens of thousands of trials       | The list is already windowed and the page size stays constant, which holds to about 20k trials (a 2 MB compressed index). Beyond that: **OpenSearch** fed from the DynamoDB Stream, behind API Gateway + Lambda with cursor pagination. DynamoDB stays the source of truth, so the index can always be rebuilt from it |
| More reader traffic               | Nothing. It's a CDN                                                                                                                                                                                                                                                                                                    |
| Abuse or bots                     | AWS WAF with rate limiting (not worth $5+/month for a static demo; Shield Standard is already included)                                                                                                                                                                                                                |
| Compliance                        | Customer-managed KMS keys, CloudTrail data events, S3 access logs. All skipped here with written reasons in [`infra/.checkov.yaml`](../infra/.checkov.yaml), because the data is public                                                                                                                                |

## Cost at this size

Everything is pay-per-use, so the system costs about nothing while idle:

- CloudFront and S3: a few cents.
- DynamoDB on-demand: about 131 writes when the registry changes, and none when it doesn't.
- Lambda: two short runs a day.
- EventBridge and SNS: within the free tier.

OpenSearch would be the first fixed monthly cost, which is why search runs in the browser until the data is too big for
that.
