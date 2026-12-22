#!/usr/bin/env bash
# Production equity fetch + import for GHA (single path or stale-only shards).
# No DB writes except import-stock-bars upserts. Requires env from workflow.
set -euo pipefail

SHARD_COUNT="${FETCH_SHARD_COUNT:-1}"
USE_STALE="${USE_STALE:-0}"
FAIL_THRESHOLD_PCT="${FETCH_SHARD_FAIL_THRESHOLD_PCT:-5}"
MANIFEST_PATH="${FETCH_SHARD_MANIFEST_PATH:-fetch-shard-manifest.json}"
WORK_DIR="${GITHUB_WORKSPACE:-$(pwd)}"

END_DATE="${1:-}"
if [ -z "$END_DATE" ]; then
  echo "Usage: run-production-equity-fetch.sh <end-date YYYY-MM-DD>" >&2
  exit 1
fi

for var in STOCK_JSON RUNNER_TEMP SYMBOLS_JSON; do
  if [ -z "${!var:-}" ]; then
    echo "Missing env $var" >&2
    exit 1
  fi
done

if [ "$SHARD_COUNT" != "1" ] && [ "$SHARD_COUNT" != "2" ]; then
  echo "FETCH_SHARD_COUNT must be 1 or 2 (got $SHARD_COUNT)" >&2
  exit 1
fi

if [ "$SHARD_COUNT" -eq 2 ] && [ "$USE_STALE" != "1" ]; then
  echo "fetch_shard_count=2 requires stale-only mode (0 < stale < full universe)." >&2
  exit 1
fi

if [ "$SHARD_COUNT" -eq 2 ] && [ -z "${STALE_SYMBOLS_JSON:-}" ]; then
  echo "Missing env STALE_SYMBOLS_JSON (frozen stale snapshot from workflow listing step)" >&2
  exit 1
fi

python3 <<'PY' > "$MANIFEST_PATH.partial"
import json, os, datetime
summary_path = os.environ.get("STALE_TARGET_SUMMARY_JSON", "")
summary = {}
if summary_path and os.path.isfile(summary_path):
    with open(summary_path) as f:
        summary = json.load(f)
initial = summary.get("fetchTargetCount")
print(json.dumps({
    "generatedAt": datetime.datetime.utcnow().isoformat() + "Z",
    "fetchShardCount": int(os.environ.get("FETCH_SHARD_COUNT", "1")),
    "fetchTargetCount": initial,
    "initialFetchTargetCount": initial,
    "universeSize": summary.get("universeSize"),
    "expectedLatestSessionDay": summary.get("expectedLatestSessionDay"),
    "equityFetchMode": "stale-only" if os.environ.get("USE_STALE") == "1" else "full-universe",
    "frozenSnapshotPath": None,
    "shardTargetCounts": [],
    "uniqueTargetCount": None,
    "overlapCount": None,
    "shards": [],
}, indent=2))
PY

append_shard_manifest() {
  local idx="$1"
  local count="$2"
  local sym_file="$3"
  local stock_file="$4"
  local retry_file="$5"
  local target_count="$6"
  local failed="$7"
  local duration="$8"
  local import_ok="$9"
  python3 - "$MANIFEST_PATH.partial" "$idx" "$count" "$sym_file" "$stock_file" "$retry_file" "$target_count" "$failed" "$duration" "$import_ok" <<'PY'
import json, sys
path, idx, count, sym, stock, retry, target_count, failed, duration, import_ok = sys.argv[1:11]
target_count = int(target_count)
failed = int(failed)
fetched = max(0, target_count - failed)
with open(path) as f:
    doc = json.load(f)
doc["shards"].append({
    "shardIndex": int(idx),
    "shardCount": int(count),
    "targetSymbolCount": target_count,
    "symbolCount": target_count,
    "fetchedSymbolCount": fetched,
    "importedSymbolCount": fetched if import_ok == "true" else 0,
    "symbolsFile": sym,
    "stockBarsFile": stock,
    "retryQueueFile": retry,
    "failedSymbolCount": failed,
    "fetchDurationSeconds": int(duration),
    "importOk": import_ok == "true",
})
with open(path, "w") as f:
    json.dump(doc, f, indent=2)
PY
}

merge_frozen_split_into_manifest() {
  local freeze_meta="$1"
  python3 - "$MANIFEST_PATH.partial" "$freeze_meta" <<'PY'
import json, sys
path, meta_raw = sys.argv[1], sys.argv[2]
meta = json.loads(meta_raw)
with open(path) as f:
    doc = json.load(f)
doc["initialFetchTargetCount"] = meta["initialFetchTargetCount"]
doc["fetchTargetCount"] = meta["initialFetchTargetCount"]
doc["shardTargetCounts"] = meta["shardTargetCounts"]
doc["uniqueTargetCount"] = meta["uniqueTargetCount"]
doc["overlapCount"] = meta["overlapCount"]
doc["frozenSnapshotPath"] = meta["frozenSnapshotPath"]
with open(path, "w") as f:
    json.dump(doc, f, indent=2)
PY
}

# Fetch and import are two passes. Every shard is fetched first, the losses are
# judged ONCE on the sum of all shards (scripts/check-fetch-failures.ts; rule in
# src/lib/market/fetch-failure-threshold.ts), and only then is anything imported.
# Judging each shard alone let two small shards that both failed completely pass.
SHARD_LABELS=()
SHARD_INDEXES=()
SHARD_SYMBOLS=()
SHARD_STOCK=()
SHARD_MANIFESTS=()
SHARD_STARTS=()

fetch_shard() {
  local shard_index="${1:-}"
  local symbols_json="$2"
  local stock_json="$3"
  local label="${4:-single}"
  local manifest="${RUNNER_TEMP}/fetch-manifest-${label}.json"

  SHARD_STARTS+=("$(date +%s)")
  python scripts/fetch_stock_bars.py \
    --symbols-file "$symbols_json" \
    --output "$stock_json" \
    --manifest "$manifest" \
    --sleep 3.2 \
    --calendar-days 200 \
    --end-date "$END_DATE" \
    --retry-errored-passes 2 \
    --retry-wait 45

  SHARD_LABELS+=("$label")
  SHARD_INDEXES+=("$shard_index")
  SHARD_SYMBOLS+=("$symbols_json")
  SHARD_STOCK+=("$stock_json")
  SHARD_MANIFESTS+=("$manifest")
}

import_shard() {
  local n="$1"
  local shard_index="${SHARD_INDEXES[$n]}"
  local symbols_json="${SHARD_SYMBOLS[$n]}"
  local stock_json="${SHARD_STOCK[$n]}"
  local label="${SHARD_LABELS[$n]}"
  local start="${SHARD_STARTS[$n]}"
  local end duration failed

  local retry_file="${RUNNER_TEMP}/fetch-retry-queue-${label}.json"
  local retry_meta
  retry_meta="$(npx tsx scripts/build-fetch-retry-queue.ts "$stock_json" --out="$retry_file")"
  failed="$(echo "$retry_meta" | python3 -c "import json,sys; print(json.load(sys.stdin).get('failedSymbolCount',0))")"
  local sym_count
  sym_count="$(python3 -c "import json; print(len(json.load(open('$symbols_json')).get('symbols',[])))")"

  npx tsx scripts/import-stock-bars.ts "$stock_json"

  end=$(date +%s)
  duration=$((end - start))

  if [ -n "$shard_index" ]; then
    cp "$stock_json" "${WORK_DIR}/stock-bars-shard-${shard_index}.json"
    cp "$retry_file" "${WORK_DIR}/fetch-retry-queue-shard-${shard_index}.json"
    append_shard_manifest "$shard_index" "$SHARD_COUNT" \
      "${WORK_DIR}/stale-fetch-targets-shard-${shard_index}.json" \
      "${WORK_DIR}/stock-bars-shard-${shard_index}.json" \
      "${WORK_DIR}/fetch-retry-queue-shard-${shard_index}.json" \
      "$sym_count" "$failed" "$duration" "true"
  else
    cp "$retry_file" "${WORK_DIR}/fetch-retry-queue.json" 2>/dev/null || true
    append_shard_manifest "0" "1" "$symbols_json" "$stock_json" "${WORK_DIR}/fetch-retry-queue.json" \
      "$sym_count" "$failed" "$duration" "true"
  fi
}

if [ "$SHARD_COUNT" -eq 1 ]; then
  if [ "$USE_STALE" = "1" ]; then
    fetch_shard "" "${FETCH_SYMBOLS_JSON}" "$STOCK_JSON" "single"
  else
    fetch_shard "" "$SYMBOLS_JSON" "$STOCK_JSON" "single"
  fi
else
  echo "Freezing stale targets from ${STALE_SYMBOLS_JSON} before shard fetch/import"
  FREEZE_META="$(npx tsx scripts/write-frozen-stale-shard-files.ts \
    --frozen-file="$STALE_SYMBOLS_JSON" \
    --shard-count="$SHARD_COUNT" \
    --work-dir="$WORK_DIR" \
    --runner-temp="$RUNNER_TEMP")"
  echo "$FREEZE_META"
  merge_frozen_split_into_manifest "$FREEZE_META"

  OVERLAP_COUNT="$(echo "$FREEZE_META" | python3 -c "import json,sys; print(json.load(sys.stdin)['overlapCount'])")"
  if [ "$OVERLAP_COUNT" != "0" ]; then
    echo "Frozen shard overlap count $OVERLAP_COUNT (expected 0)" >&2
    exit 1
  fi

  i=0
  while [ "$i" -lt "$SHARD_COUNT" ]; do
    fetch_shard "$i" "${RUNNER_TEMP}/stale-fetch-targets-shard-${i}.json" \
      "${RUNNER_TEMP}/stock-bars-shard-${i}.json" "shard-${i}"
    i=$((i + 1))
  done
fi

# FETCH_SHARD_FAIL_THRESHOLD_PCT keeps its name in the workflow; it is now the
# share of symbols that may still ERROR after retries.
FETCH_ERRORED_MAX_PCT="$FAIL_THRESHOLD_PCT" npx tsx scripts/check-fetch-failures.ts "${SHARD_MANIFESTS[@]}"

n=0
while [ "$n" -lt "${#SHARD_LABELS[@]}" ]; do
  import_shard "$n"
  n=$((n + 1))
done

mv "$MANIFEST_PATH.partial" "$MANIFEST_PATH"
echo "Wrote $MANIFEST_PATH"
