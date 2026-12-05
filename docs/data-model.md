# Data model

How the trial data is structured, stored and published, and why. The schemas themselves live in
[`packages/shared/src`](../packages/shared/src). They are [Zod](https://zod.dev) schemas, so the TypeScript types and the
runtime checks come from the same definition.

## The data, in one picture

```
ClinicalTrials.gov API v2 (raw JSON)
   │  checked against RawStudy (loose objects, strict enums)
   ▼
normalize → Trial (our model)          ← checked again before it's stored
   │
   ▼
DynamoDB (one table per environment)   ← source of truth: current state + change history + run audit
   │
   ▼
export → published snapshot (JSON files in S3, served by CloudFront)
            data/manifest.json                              pointer to the current snapshot
            data/snapshots/<id>/index.json                  summary of every trial (list, chart, filters, search)
            data/snapshots/<id>/trials/<NCT id>.json        one full record per trial (detail page)
            data/snapshots/<id>/glossary.json               plain-language definitions
   │
   ▼
next build                             ← checked a third time; bad data fails the build
```

The same `Trial` schema is enforced at all three checkpoints. A record that reaches the site has passed it three times.

## The cohort

Interventional studies on ClinicalTrials.gov with the condition _recurrent glioblastoma_ that started on or after
2020-01-01: **131 trials** as of 2026-12-01. The query is in
[`packages/pipeline/src/ctgov/query.ts`](../packages/pipeline/src/ctgov/query.ts).

The reader this serves: someone facing recurrent glioblastoma, or a caregiver or care coordinator. They want to know what's
open, at what phase, testing what kind of treatment, and which trials are worth a closer look. Recurrent glioblastoma has
a limited standard of care, so trials are a real option.

**Known gap:** sponsors type condition labels freely. A trial that enrolls recurrent patients but is labelled only
"Glioblastoma" is not in this cohort. Matching eligibility text as well, with a human reviewing the extra matches, would
close most of that gap.

## File format: JSON, split three ways

**Why JSON.** The consumers are a browser and a JavaScript build, which parse JSON natively and quickly. The records are
nested (a trial has many interventions, locations and dates, each with their own fields), which CSV can't represent without
either repeating rows or inventing a column-encoding scheme. Everything is gzip/Brotli-compressed at the CDN, so JSON's
verbosity costs little on the wire (the 108 KB index is 15 KB gzipped).

Formats considered and not used:

| Format                         | Why not                                                                                                           |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| CSV                            | Flat. Interventions, locations and phases are lists, so it would need multiple files plus joins, or encoded cells |
| One big JSON file              | The list page would download every trial's eligibility text (median 5 KB, up to 17 KB each) that it never shows   |
| Parquet / Arrow                | Good for analytics, but needs a library in the browser and isn't readable by hand                                 |
| SQLite in the browser (sql.js) | A ~1 MB WASM download to query 131 rows                                                                           |

**Why split into index + per-trial files + manifest.**

- **`index.json`** holds only the ~20 fields the list, chart, filters and search need, for every trial. Its type
  (`TrialSummary`) is _derived_ from `Trial` with `.pick()`/`.extend()`, so the list can't drift from the detail pages.
- **`trials/<id>.json`** holds the full record, which only the detail page needs. All 131 together are 1.6 MB, mostly
  eligibility text.
- **`manifest.json`** is a few hundred bytes. It says which snapshot is current, when it was generated, when the upstream
  data was fetched, how many trials it has, and SHA-256 hashes of the index and the content.

Snapshot folders are **immutable**: a new export writes a new folder and then flips the manifest. That makes every file
except the manifest cacheable forever, and lets a reader's page keep using the snapshot it was built from even after a
newer one is published.

### `manifest.json`

```json
{
  "schemaVersion": 1,
  "env": "prod",
  "snapshotId": "20261201T2011Z-952b6a9f",
  "generatedAt": "2026-12-01T20:11:38.395Z",
  "source": {
    "registry": "clinicaltrials.gov",
    "query": "ClinicalTrials.gov: interventional studies, condition 'recurrent glioblastoma', start date ≥ 2020-01-01",
    "fetchedAt": "2026-12-01T19:27:49.111Z"
  },
  "counts": { "trials": 131 },
  "paths": {
    "index": "snapshots/20261201T2011Z-952b6a9f/index.json",
    "trialTemplate": "snapshots/20261201T2011Z-952b6a9f/trials/{id}.json",
    "glossary": "snapshots/20261201T2011Z-952b6a9f/glossary.json"
  },
  "indexSha256": "9d83…eb7d",
  "contentSha256": "952b…8c21"
}
```

The snapshot id is a timestamp plus the start of `contentSha256`. If a new export has the same `contentSha256` as the
live manifest, nothing is published.

### One `index.json` entry

A real one, chosen because it shows several kinds of uncertainty at once:

```json
{
  "id": "NCT04077866",
  "acronym": null,
  "title": "B7-H3 CAR-T for Recurrent or Refractory Glioblastoma",
  "status": "UNKNOWN",
  "statusGroup": "unverified",
  "lastKnownStatus": "RECRUITING",
  "phases": ["PHASE1", "PHASE2"],
  "phaseGroup": "1_2",
  "interventionTypes": ["BIOLOGICAL", "DRUG"],
  "interventionNames": ["Temozolomide", "B7-H3 CAR-T"],
  "hasResults": false,
  "flags": ["status_unverified", "start_date_estimated", "enrollment_estimated"],
  "countries": ["China"],
  "sponsor": "Second Affiliated Hospital, Zhejiang University, School of Medicine",
  "sponsorClass": "OTHER",
  "conditionTags": ["recurrent", "glioblastoma"],
  "start": { "date": "2023-06-01", "precision": "day", "kind": "estimated" },
  "primaryCompletion": { "date": "2025-06-01", "precision": "day", "kind": "estimated" },
  "lastUpdated": "2022-12-28",
  "enrollment": { "count": 40, "kind": "estimated" },
  "locationCount": 3
}
```

The full record (`Trial`, in [`trial.ts`](../packages/shared/src/trial.ts)) adds the official title, design, eligibility,
summary and description, every intervention with its description, every location, collaborators, MeSH terms, the raw
condition strings, curation notes and the source URL plus raw-payload hash.

## Missing and unusual information

The rule: **`null` means "the registry didn't say".** Nothing is filled in with a default, and uncertainty is stored as
data so the interface can be honest about it.

| Situation                                                                  | How it's modelled                                                         | What the reader sees                                                                                        |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Enrollment not reported                                                    | `enrollment.count = null`, flag `enrollment_missing`                      | "Not reported", never 0                                                                                     |
| A real enrollment of 0 (withdrawn before anyone joined)                    | `count = 0`, kept                                                         | 0                                                                                                           |
| Estimated vs actual numbers and dates                                      | `kind: "estimated" \| "actual"` on enrollment and every date              | "(est.)" beside the value                                                                                   |
| Month-only dates ("2021-03")                                               | `precision: "month"`; never padded to "2021-03-01"                        | "Mar 2021"                                                                                                  |
| Status `UNKNOWN` (past its completion date, not verified for 2+ years)     | `statusGroup = "unverified"`, `lastKnownStatus` keeps what it said before | An "Unverified" badge, and on the trial page: "It was last reported as Recruiting (last verified Dec 2022)" |
| Trial stopped early                                                        | `whyStopped` kept verbatim                                                | The reason, shown on the card and page                                                                      |
| Combined phases ("Phase 1/Phase 2")                                        | `phases` is a list; `phaseGroup = "1_2"` is its own chart column          | Counted once, not twice, and not merged into either phase                                                   |
| No phase because it isn't a drug trial (devices, procedures)               | `phaseGroup = "not_applicable"`                                           | Kept separate from "unspecified" (genuinely missing)                                                        |
| Free-text conditions (140+ spellings, including biomarkers and drug names) | `conditions.raw` kept; `conditions.tags` derived by rules                 | Filters on tags; the original text on the detail page                                                       |
| Status values the registry adds in future                                  | Upstream enums are strict                                                 | The record is quarantined and reported, not guessed at                                                      |

Seven **quality flags** are computed once in the pipeline, so the badges, the detail page and the About page always agree.
Counts in the current data:

| Flag                      | Trials |
| ------------------------- | ------ |
| `enrollment_estimated`    | 81     |
| `no_detailed_description` | 32     |
| `start_date_estimated`    | 22     |
| `dates_month_precision`   | 22     |
| `status_unverified`       | 18     |
| `no_locations`            | 8      |
| `enrollment_missing`      | 0      |

### Condition tags

Tags sit on four independent axes, so a trial can be, for example, `recurrent` + `glioblastoma` + `idh_wildtype`:

| Axis      | Tags                                                                                 |
| --------- | ------------------------------------------------------------------------------------ |
| Setting   | `recurrent`, `progressive`, `newly_diagnosed`                                        |
| Disease   | `glioblastoma`, `gliosarcoma`, `astrocytoma_grade_4`, `other_glioma`                 |
| Biomarker | `idh_wildtype`, `idh_mutant`, `mgmt_methylated`, `mgmt_unmethylated`, `egfr_altered` |
| Scope     | `other_cancer` (trials that also enroll other cancers)                               |

The rules are conservative on purpose. "WHO Grade 4 Glioma" is **not** tagged `glioblastoma`, because under the 2021 WHO
classification it could be an IDH-mutant astrocytoma. We tag what the text says; we don't diagnose. Every rule is pinned by
a test using a real string from the data
([`conditions.test.ts`](../packages/pipeline/src/normalize/conditions.test.ts)).

Rules rather than a model: at this size they're deterministic, explainable, testable and free.

### What is deliberately not stored

The registry's location records include **site staff names, emails and phone numbers**. The pipeline never reads that
field, so it can't reach the database or the site. Each trial links to its registry page for contacts. A test scans the
normalized data for contact fields and any email-address pattern.

## Relationships

| Relationship                   | Shape                    | Where                                                                     |
| ------------------------------ | ------------------------ | ------------------------------------------------------------------------- |
| Trial → interventions          | one-to-many, embedded    | `Trial.interventions[]`                                                   |
| Trial ↔ intervention type      | many-to-many             | `interventionTypes[]`, distinct and sorted; used for filtering and counts |
| Trial → locations / countries  | one-to-many, embedded    | `locations[]`; `countries[]` is derived and distinct                      |
| Trial → sponsor, collaborators | embedded                 | `sponsor`, `collaborators[]`                                              |
| Trial → glossary terms         | by key                   | The UI links terms (phase, randomized, …) to `glossary.json`              |
| Trial → change history         | one-to-many, in DynamoDB | `CHANGE#…` items under the trial's partition                              |
| Trial → raw payload            | claim check              | `source.rawSha256` → the payload in the versioned raw S3 bucket           |

Child records are embedded rather than normalized into separate files because they're always read together with their
trial and never on their own.

## DynamoDB: the source of truth

One table per environment, designed around how it's accessed (single-table design). Definition:
[`packages/pipeline/src/db/items.ts`](../packages/pipeline/src/db/items.ts) (keys and item schemas) and
[`infra/modules/data`](../infra/modules/data/main.tf) (Terraform).

| PK             | SK                      | Item                                                                                                                     |
| -------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `TRIAL#<nct>`  | `META`                  | Current normalized trial, plus `contentKey`, `inCohort`, `firstSeenAt`, `syncedAt`                                       |
| `TRIAL#<nct>`  | `CHANGE#<time>#<runId>` | What changed in one sync: `added`, `updated`, `renormalized`, `left_cohort` or `rejoined`, with field-level before/after |
| `TRIAL#<nct>`  | `RAWREF#<sha256>`       | Pointer to the raw API payload in S3                                                                                     |
| `SYNC#<runId>` | `RUN`                   | Audit record for one sync: status, counts, quarantined records, error                                                    |

**GSI1** is sparse: only `META` items (`GSI1PK = "TRIAL"`) and `RUN` items (`GSI1PK = "SYNC_RUN"`) are in it.

| Access pattern                                        | Operation                                        |
| ----------------------------------------------------- | ------------------------------------------------ |
| Everything about one trial (state, history, raw refs) | `Query PK = TRIAL#<nct>`                         |
| A trial's history only                                | `Query PK = TRIAL#<nct>, SK begins_with CHANGE#` |
| All current trials (export, sync comparison)          | `Query GSI1PK = TRIAL`                           |
| Latest sync runs                                      | `Query GSI1PK = SYNC_RUN`, newest first          |

There is no `Scan` anywhere.

**How writes work.**

- **Change detection.** `contentKey = sha256(canonical raw JSON) + ":v" + NORMALIZER_VERSION`. If the key is unchanged,
  nothing is written. A second sync of the same data makes zero writes, which means zero stream events and zero rebuilds.
  Including the normalizer version means an improved cleaning rule re-processes stored trials, recorded as `renormalized`
  so the history doesn't claim the registry changed.
- **No lost updates.** Each write is conditional on the `contentKey` that was read (optimistic locking). The `META` update
  and its `CHANGE` entry are written in one transaction, so state never changes without its history.
- **Soft delete.** A trial that leaves the cohort is marked `inCohort = false` and gets a `left_cohort` entry. Its
  history stays, and if it comes back it's recorded as `rejoined` rather than looking new. Only trials the registry
  stopped returning count as leaving: one it still returns but that fails validation is quarantined and keeps its last
  good version. If any record arrives without a readable ID, nothing is removed that run, since it could be any trial.
- **Size limit.** DynamoDB items max out at 400 KB. Raw payloads go to S3 (the claim-check pattern), and any normalized
  record over 350 KB is quarantined rather than failing the batch.

**Guards that stop a bad sync before it writes anything:** the source returned zero studies; more than 10% of records
failed validation (probably an upstream format change); or more than 20% of the cohort would disappear (probably a bad query
or partial response). The run is recorded as `failed` with the reason, and the site keeps serving the last good snapshot.

## Content written by people

Two kinds of content are written by hand and live in git, not DynamoDB, so they're reviewed in pull requests and can be
reverted:

- **Glossary** ([`packages/shared/src/glossary.ts`](../packages/shared/src/glossary.ts)): 30 plain-language definitions
  (phases, randomization, masking, statuses, …).
- **Curator overrides** ([`packages/pipeline/content/overrides.json`](../packages/pipeline/content/overrides.json)):
  corrections applied at export. Only display text can be overridden (title, acronym, summary, why stopped); status, dates
  and phases always come from the registry. Every override needs a note, author and date, and the site shows readers
  which fields were edited. The file is empty today.
