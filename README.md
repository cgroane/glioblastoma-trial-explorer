# Glioblastoma Trial Explorer

An explorer for the **131 interventional clinical trials for recurrent glioblastoma** that started in 2020 or later,
built from ClinicalTrials.gov data.

**Live demo:** https://d2m6aat54cbcg6.cloudfront.net (staging, which every merge deploys to first:
https://d1jd6es219671u.cloudfront.net)

It's for someone facing recurrent glioblastoma, or a caregiver or care coordinator, who wants to know:

- What's open, at what phase, and testing what kind of treatment?
- Which trials are worth a closer look?
- How far can each record be trusted?

## What's on the page

- **A status × phase chart** answers "where do these trials stand?" Each cell is a count of trials, and clicking it
  filters the list to exactly those trials. The chart and the list use the same filtering function, and a test checks
  that every cell's count equals the length of the list it opens.
- **Filters and search:** status, phase, treatment type, disease details (IDH, MGMT, gliosarcoma, …), country and posted
  results. Every filter shows how many trials it would leave, and the filter state lives in the URL, so a view can be
  shared as a link.
- **A page for every trial,** pre-rendered. Long descriptions and eligibility criteria are collapsed, and medical
  terms link to a plain-language **glossary**.
- **Honest about missing information.** Estimated dates and counts are marked. Trials whose status hasn't been verified in
  years are flagged, with their last reported status. Stopped trials show why they stopped. The **About** page covers
  scope, completeness and known limitations, and the site warns readers if its data is getting old.
- **Accessible and responsive:** semantic HTML (the chart is a real table), keyboard support throughout, WCAG 2.2 AA
  checked automatically in light and dark mode, and layouts tested at phone width. The first 25 trials, the chart and
  every trial page work without JavaScript.
- **Built to scale:** the list renders only what's on screen, so it behaves the same with 131 trials or 20,000 (measured
  with a synthetic 20,000-trial dataset).

## How it works

```
ClinicalTrials.gov ─▶ Sync Lambda ─▶ DynamoDB ─Stream─▶ Publish Lambda ─▶ JSON snapshot in S3
   (every 12 h)        validate,       source of truth                      │
                       write only      + change history                     ▼
                       what changed                               next build (static pages)
                                                                            │
                                               readers ─▶ CloudFront ─▶ S3 (private)
```

The backend runs when the **data** changes, not when someone loads a page. Readers get static files from a CDN, so there
is no public API or database to attack, and nothing for reader traffic to overload. If the backend fails, the last good
version of the site keeps serving.

- **[docs/data-model.md](docs/data-model.md):** the data files, why JSON split into index + per-trial files + manifest, how
  missing and unusual values are represented, and the DynamoDB design.
- **[docs/aws-production-plan.md](docs/aws-production-plan.md):** hosting, storage, content updates, backend
  responsibilities, permissions and failure handling, plus what would change at larger scale.

### The data files

The site is driven by the published snapshot, which you can open directly:

- [`/data/manifest.json`](https://d2m6aat54cbcg6.cloudfront.net/data/manifest.json): which snapshot is current, when it
  was fetched, counts and hashes
- `index.json`: every trial's summary fields, used by the list, chart, filters and search
- `trials/<NCT id>.json`: the full record for each trial
- `glossary.json`: the plain-language definitions

The manifest links to the rest. The raw API response the pipeline is tested against is in
[`packages/pipeline/fixtures/ctgov/studies.json`](packages/pipeline/fixtures/ctgov/studies.json).

## Key decisions

- **One option, done in depth.** The brief gives no extra credit for more options, and most of the grade is backend
  reasoning, so the time went into one explorer with a real pipeline behind it.
- **A cohort chosen from real counts.** All glioblastoma trials (2,293) is too many to be useful; Phase 3 only (122)
  makes a phase chart pointless. Recurrent glioblastoma, interventional, started since 2020 (131) has a clear reader
  and a real mix of statuses, phases and treatments.
- **The backend runs when the data changes, not when someone reads.** There's no always-on server: readers get static
  files from a CDN, and two Lambdas run on a schedule and on database changes. The cost is freshness (data is up to
  12 hours old, and the site says how old). Per-user features would need an API, which the production plan covers.
- **DynamoDB over Postgres (RDS), as the source of truth.** ClinicalTrials.gov only feeds it; the site is published from
  it, and each trial keeps a change history. A trial is one document with nested lists (locations, interventions), so
  it's one item to read or write instead of rows joined across tables, with migrations for every schema change.
  DynamoDB is an HTTPS API that the Lambda calls with its IAM role, so there's no private network to join, no NAT
  gateway, no database password to rotate and no connection pool. Security comes from identity: the sync role may do
  four things to one table ([`infra/modules/pipeline/main.tf`](infra/modules/pipeline/main.tf)), and readers never
  reach the database at all. Streams turn every real change into a publish. _Cost:_ weak ad-hoc querying, which readers
  don't need because they query the published snapshot. _Would change if_ we needed reporting across trials
  (Postgres) or full-text search at scale (OpenSearch, in the production plan).
- **Static generation over server rendering (SSR) or incremental regeneration (ISR).** Every trial page is
  pre-rendered, works without JavaScript and is served from the CDN, so nothing on the read path can fail or be
  attacked. Readers never need to clear a cache: HTML is revalidated on every visit, and scripts and styles are cached
  forever under content-hashed names. _Cost:_ any data change rebuilds the whole site, which takes about half a minute
  at 131 trials. _Would change_ in the thousands of pages: the publisher already knows which trials changed, so
  on-demand ISR (`revalidatePath`, via OpenNext on AWS) could regenerate just those, at the price of putting servers
  on the read path. Search moves from the browser to OpenSearch at about 20,000 trials.
- **Fail safe, not fail empty.** One bad record is quarantined and logged without blocking the rest. A run that looks
  wrong (no results, more than 10% invalid, or more than 20% of trials disappearing) stops before writing anything, and
  publishing refuses a large drop too. Either way the last good site keeps serving and an alarm emails a person.
- **No stored AWS keys: GitHub OIDC instead of an IAM user's access key.** A stored key works until someone revokes
  it, from wherever it has been copied, and CloudTrail can't tell CI's use from an attacker's. Instead, each workflow
  run trades a token GitHub signs for AWS credentials that expire within an hour, and each role's trust policy says
  which runs qualify ([`infra/bootstrap/iam.tf`](infra/bootstrap/iam.tf)). Pull requests get a read-only plan role.
  Production credentials go only to a job in the `production` GitHub environment, which needs a human's approval after
  the same commit has deployed to staging, so merging to `main` can't by itself change production. _Would change_ with
  canary releases and automatic rollback, which could replace the human approval.

## Repository layout

```
apps/web/            Next.js site (static export): pages, chart, filters, list, Playwright tests
packages/shared/     Zod schemas shared by everything: Trial, snapshot files, config, glossary
packages/pipeline/   Sync, normalization, DynamoDB access, export; Lambda handlers; recorded API data
infra/bootstrap/     Applied once by hand: Terraform state bucket, GitHub OIDC, CI roles, budget alarm
infra/modules/       data (DynamoDB, raw bucket), site (S3, CloudFront), pipeline (Lambdas, schedule, alarms)
infra/envs/          staging and prod: the same stack, differing only in names and deletion protection
scripts/             deploy-site.sh: the one site-deploy path, used by CI and by hand
.github/workflows/   CI on pull requests; deploy to staging then production; scheduled data refresh
```

## Run it locally

Requires Node 24 (see `.nvmrc`) and Docker.

```sh
npm ci
cp .env.example .env.local
npm run local:up              # DynamoDB Local in Docker
npm run seed                  # create the table, sync from recorded API data, publish a snapshot
npm run dev -w @gte/web       # http://localhost:3000
```

The local sync reads recorded API responses by default, so it needs no network and gives the same result every time.
Set `SYNC_SOURCE=live` in `.env.local` to fetch from ClinicalTrials.gov instead.

## Tests

```sh
npm run lint && npm run typecheck
npx vitest run --project unit             # normalization, condition tagging, filters, config, API client
npm run test:int                          # sync + export against DynamoDB Local (needs `npm run local:up`)
npm run build -w @gte/web
npx playwright install chromium           # once
npm run test:e2e -w @gte/web              # user flows + axe accessibility, desktop and mobile, light and dark
```

CI runs all of these on every pull request, plus `terraform fmt`/`validate`, a Checkov security scan and a read-only
Terraform plan for both environments.

## Deployment

Trunk-based: merging to `main` deploys to **staging** automatically, and **production** deploys the same commit after a
required reviewer approves it in GitHub. GitHub Actions authenticates to AWS with OIDC, so no AWS keys are stored in the
repository or its settings.

New data reaches the site without a code deploy. The scheduled sync publishes a new snapshot, and a scheduled job rebuilds
the site from the commit that's already live. Details in the
[production plan](docs/aws-production-plan.md#content-updates).

## How I built this

I built this with an AI coding assistant (Claude Code), per email encouragement. I chose the stack and
the scope, and set how the list should scale (render only the rows on screen). I kept a running log of every
significant decision, with the alternatives and why I rejected them, and reviewed the design against the brief's rubric
before writing code. I provided granular specifications to ensure critical pieces were accounted for top to bottom.

The assistant wrote most of the code. I made sure I could explain and change it: while walking through the sync to
explain its safety checks, I found that a trial which failed validation was being treated as if it had left the study
set. I fixed it so only trials the registry stopped returning are removed, and added tests that fail on the old code.

Deploying to real AWS taught things local tests couldn't: GitHub's newer OIDC token format broke the CI sign-in, and
a brand-new environment couldn't come up in one deploy because staging had been seeded by hand. Both are fixed in the
pipeline rather than worked around.

## Known limitations

- **The cohort depends on sponsors' condition labels.** Trials that enroll recurrent patients but are labelled only
  "Glioblastoma" are missed. Matching eligibility text as well would catch most of them.
- **Disease tags are rule-based and conservative.** They tag what the text says rather than inferring a diagnosis. For
  example, "WHO grade 4 glioma" is not tagged as glioblastoma.
- **Search runs in the browser.** That's instant at this size and works to roughly 20,000 trials. Beyond that it would
  move to OpenSearch behind an API (see the production plan).
- **Site contact details are deliberately not republished.** Each trial links to its ClinicalTrials.gov page for contacts.
- This is not medical advice. Trial details come from the registry, which sponsors maintain.

## License

[MIT](LICENSE)
