#!/usr/bin/env bash
# Build the static site from an environment's CURRENT snapshot and publish it to that environment.
# Used by CI (deploy workflow) and for manual deploys — one code path, no drift.
#
#   scripts/deploy-site.sh staging          # needs AWS credentials for that environment
#
# Steps:
#   1. read the env's Terraform outputs (bucket, distribution)
#   2. download the live snapshot (manifest + the snapshot it points at) from S3; a brand-new environment
#      has none yet, so run its first sync and wait for the publisher
#   3. `next build` against it — the build validates the data with the shared schemas and FAILS on bad data
#   4. upload: content-hashed assets first (immutable), then HTML (short cache) — never touching data/,
#      which belongs to the publisher Lambda
#   5. invalidate CloudFront so edges pick up the new HTML
#   6. smoke-test the live URL
set -euo pipefail

ENV="${1:?usage: deploy-site.sh <staging|prod>}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TF_DIR="$ROOT/infra/envs/$ENV"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

tf_out() { terraform -chdir="$TF_DIR" output -raw "$1"; }
BUCKET="$(tf_out site_bucket)"
DIST="$(tf_out distribution_id)"
URL="$(tf_out site_url)"
echo "→ $ENV: s3://$BUCKET  ($URL)"

# ── 2. Snapshot ─────────────────────────────────────────────────────────────────────────────────────────
# A brand-new environment has no data yet: its first scheduled sync could be up to 12 h away. Run that sync now
# (the same Lambda the schedule runs) and wait for the publisher to write the first snapshot, so a new
# environment comes up in one deploy. Every later deploy skips this.
if ! aws s3api head-object --bucket "$BUCKET" --key data/manifest.json >/dev/null 2>&1; then
  SYNC_FN="$(tf_out sync_function)"
  echo "→ no published data yet (new environment): running the first sync ($SYNC_FN)"
  err="$(aws lambda invoke --function-name "$SYNC_FN" --cli-read-timeout 330 \
    --query FunctionError --output text "$WORK/sync-result.json")"
  if [ "$err" != "None" ]; then
    echo "first sync failed ($err):"; cat "$WORK/sync-result.json"; echo; exit 1
  fi
  # The publisher batches stream events for up to 60 s, then exports; allow 5 minutes in all.
  echo "→ sync done; waiting for the publisher to write the first snapshot"
  for _ in $(seq 1 30); do
    aws s3api head-object --bucket "$BUCKET" --key data/manifest.json >/dev/null 2>&1 && break
    sleep 10
  done
  aws s3api head-object --bucket "$BUCKET" --key data/manifest.json >/dev/null 2>&1 \
    || { echo "no snapshot published within 5 minutes; check the publish Lambda's logs"; exit 1; }
fi

mkdir -p "$WORK/data"
aws s3 cp "s3://$BUCKET/data/manifest.json" "$WORK/data/manifest.json" --only-show-errors
SNAPSHOT="$(node -p "require('$WORK/data/manifest.json').snapshotId")"
aws s3 cp "s3://$BUCKET/data/snapshots/$SNAPSHOT/" "$WORK/data/snapshots/$SNAPSHOT/" --recursive --only-show-errors
echo "→ snapshot $SNAPSHOT"

# ── 3. Build ────────────────────────────────────────────────────────────────────────────────────────────
SNAPSHOT_DIR="$WORK/data" npm run build -w @gte/web --silent
OUT="$ROOT/apps/web/out"

# What's live, machine-readable: the scheduled refresh (refresh.yml) compares snapshotId with the current
# manifest, and rebuilds THIS commit — never newer, unreviewed code.
COMMIT="$(git -C "$ROOT" rev-parse HEAD 2>/dev/null || echo "${GITHUB_SHA:-unknown}")"
DIRTY="$([ -n "$(git -C "$ROOT" status --porcelain 2>/dev/null)" ] && echo true || echo false)"
printf '{"commit":"%s","dirty":%s,"snapshotId":"%s","builtAt":"%s"}\n' \
  "$COMMIT" "$DIRTY" "$SNAPSHOT" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$OUT/build.json"

# ── 4. Upload (order matters: assets before the HTML that references them) ─────────────────────────────
aws s3 sync "$OUT/_next/static" "s3://$BUCKET/_next/static" --only-show-errors \
  --cache-control "public, max-age=31536000, immutable"
aws s3 sync "$OUT" "s3://$BUCKET" --only-show-errors --delete \
  --exclude "data/*" --exclude "_next/static/*" \
  --cache-control "public, max-age=0, s-maxage=300, must-revalidate"
# Old hashed assets are kept (not --delete'd) so pages already open in a browser can still load their chunks.

# ── 5. Invalidate (one wildcard path counts as one of the 1,000 free paths/month) ───────────────────────
aws cloudfront create-invalidation --distribution-id "$DIST" --paths "/*" --query 'Invalidation.Id' --output text \
  | xargs -I{} echo "→ invalidation {}"

# ── 6. Smoke test (retry while the invalidation propagates) ─────────────────────────────────────────────
TRIAL="$(node -p "require('$WORK/data/snapshots/$SNAPSHOT/index.json').trials[0].id")"
for path in "/" "/trials/$TRIAL/" "/glossary/" "/about/" "/data/manifest.json" "/build.json"; do
  for attempt in 1 2 3 4 5 6; do
    code="$(curl -s -o /dev/null -w '%{http_code}' "$URL$path")"
    [ "$code" = 200 ] && break
    sleep 10
  done
  echo "  $code  $path"
  [ "$code" = 200 ] || { echo "smoke test failed: $path"; exit 1; }
done
echo "✓ $ENV deployed: $URL"
