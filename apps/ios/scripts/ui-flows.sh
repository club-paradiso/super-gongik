#!/usr/bin/env bash
# UI flows and Figma captures on one iOS Simulator device.
#
#   apps/ios/scripts/ui-flows.sh "<device name>" <output dir> [all|captures-only] [required|optional]
#
# Runs SuperGongikUITests (scheme SuperGongikUI) on a fresh simulator with the
# status bar pinned to 9:41, writes the Figma captures to <out>/captures and
# the result bundle to <out>/UITests.xcresult. With "captures-only" only
# FigmaCaptureTests runs (used for the extra widths).
#
# The verdict comes from the result bundle, not from xcodebuild's exit code
# alone (scripts/test-verdict.py): zero executed tests, a missing or unreadable
# bundle, or a failed test all fail the run. A device type the runner does not
# have is NOT_RUN: that fails a `required` run (the default for mode `all`) and
# is reported, not passed, for an `optional` one (the default for
# `captures-only`). The verdict is written to <out>/verdict.json.
set -euo pipefail

DEVICE="$1"
OUT="$2"
MODE="${3:-all}"
if [[ "$MODE" == "captures-only" ]]; then default_req=optional; else default_req=required; fi
REQUIREMENT="${4:-$default_req}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LABEL="UI tests ($DEVICE, $MODE)"
mkdir -p "$OUT/captures"
rm -f "$OUT/skipped.txt" "$OUT/verdict.json" "$OUT/summary.json"

RUNTIME="$(xcrun simctl list runtimes -j | python3 -c 'import json,sys; r=[x for x in json.load(sys.stdin)["runtimes"] if x["platform"]=="iOS" and x["isAvailable"]]; print(sorted(r,key=lambda x:[int(p) for p in x["version"].split(".")])[-1]["identifier"] if r else "")')"
if [[ -z "$RUNTIME" ]]; then
  echo "NOT_RUN: no available iOS Simulator runtime on this runner" | tee "$OUT/skipped.txt"
  exec python3 "$HERE/test-verdict.py" --requirement "$REQUIREMENT" --label "$LABEL" \
    --not-run "no available iOS Simulator runtime" --out "$OUT/verdict.json"
fi
TYPE="$(xcrun simctl list devicetypes -j | python3 -c "import json,sys; print(next((d['identifier'] for d in json.load(sys.stdin)['devicetypes'] if d['name']=='$DEVICE'), ''))")"
if [[ -z "$TYPE" ]]; then
  echo "NOT_RUN: device type '$DEVICE' is not available on this runner" | tee "$OUT/skipped.txt"
  exec python3 "$HERE/test-verdict.py" --requirement "$REQUIREMENT" --label "$LABEL" \
    --not-run "device type '$DEVICE' is not available on this runner" --out "$OUT/verdict.json"
fi
UDID="$(xcrun simctl create "UI $DEVICE" "$TYPE" "$RUNTIME")"
echo "device=$DEVICE udid=$UDID runtime=$RUNTIME requirement=$REQUIREMENT"
xcrun simctl boot "$UDID"
xcrun simctl bootstatus "$UDID" -b >/dev/null
xcrun simctl status_bar "$UDID" override --time 9:41 --batteryState charged --batteryLevel 100 --cellularBars 4 || true

ONLY=()
if [[ "$MODE" == "captures-only" ]]; then
  ONLY=(-only-testing:SuperGongikUITests/FigmaCaptureTests)
fi

status=0
rm -rf "$OUT/UITests.xcresult"
TEST_RUNNER_SG_SHOT_DIR="$OUT/captures" xcodebuild -project SuperGongik.xcodeproj -scheme SuperGongikUI \
  -destination "platform=iOS Simulator,id=$UDID" \
  -derivedDataPath "${DERIVED_DATA:-$PWD/build/DerivedData-ui}" \
  -resultBundlePath "$OUT/UITests.xcresult" \
  "${ONLY[@]+"${ONLY[@]}"}" \
  CODE_SIGNING_ALLOWED=NO test || status=$?

xcrun simctl shutdown "$UDID" || true
xcrun simctl delete "$UDID" || true
echo "$(find "$OUT/captures" -name '*.png' | wc -l | tr -d ' ') captures in $OUT/captures"

summary_args=()
if [[ -d "$OUT/UITests.xcresult" ]] \
  && xcrun xcresulttool get test-results summary --path "$OUT/UITests.xcresult" > "$OUT/summary.json" 2>/dev/null; then
  summary_args=(--summary "$OUT/summary.json")
fi
exec python3 "$HERE/test-verdict.py" --requirement "$REQUIREMENT" --label "$LABEL" \
  --xcodebuild-status "$status" "${summary_args[@]+"${summary_args[@]}"}" --out "$OUT/verdict.json"
