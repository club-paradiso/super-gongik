#!/usr/bin/env bash
# Native screenshot QA on real iOS Simulators.
#
# Builds the Debug app once, then for a deliberate matrix of device width ×
# appearance × theme × Dynamic Type × Increase Contrast launches the app with
# the DEBUG-only hooks (-SGSeedDemo, -SGTheme, -SGInitialTab) and saves one
# PNG per case plus manifest.tsv. The demo document is created through the
# shared core commands on first launch (SuperGongik/Core/DebugSeed.swift).
#
# Usage: apps/ios/scripts/screenshot-qa.sh <output-dir>   (run from apps/ios)
#
# The matrix is QA material (artifacts for review), not a visual acceptance
# gate. It still must not end green with nothing captured: the run fails when
# the primary device ($PRIMARY_DEVICE) could not run or no screenshot was
# taken. Other devices that are not available are listed as NOT RUN.
set -euo pipefail
PRIMARY_DEVICE="${PRIMARY_DEVICE:-iPhone 16}"

OUT="${1:-$PWD/build/screenshots}"
DERIVED="${DERIVED_DATA:-$PWD/build/DerivedData-qa}"
mkdir -p "$OUT"

xcodebuild -project SuperGongik.xcodeproj -scheme SuperGongik -configuration Debug \
  -destination 'generic/platform=iOS Simulator' -derivedDataPath "$DERIVED" \
  CODE_SIGNING_ALLOWED=NO build -quiet
APP="$(find "$DERIVED/Build/Products/Debug-iphonesimulator" -maxdepth 1 -name 'SuperGongik.app' | head -1)"
BUNDLE_ID="$(/usr/libexec/PlistBuddy -c 'Print CFBundleIdentifier' "$APP/Info.plist")"
RUNTIME="$(xcrun simctl list runtimes -j | python3 -c 'import json,sys; r=[x for x in json.load(sys.stdin)["runtimes"] if x["platform"]=="iOS" and x["isAvailable"]]; print(sorted(r,key=lambda x:[int(p) for p in x["version"].split(".")])[-1]["identifier"])')"
echo "app=$APP bundle=$BUNDLE_ID runtime=$RUNTIME"

# Runs a command, killing it after $1 seconds. macOS ships no `timeout`; an alarm set
# before exec survives the exec, so SIGALRM ends the command itself.
bounded() { local seconds="$1"; shift; perl -e 'alarm shift @ARGV; exec @ARGV or die "exec: $!"' "$seconds" "$@"; }

# A fresh simulator sometimes never finishes booting on the hosted runner (seen on
# iPhone 16 Plus, which also takes ~10 min when it does boot). Without a bound the
# matrix waits until the job's 60-minute limit cancels everything, so each boot gets
# BOOT_SECONDS and one retry on a brand-new device.
BOOT_SECONDS="${BOOT_SECONDS:-600}"

device() { # name -> udid (created fresh so the store starts empty)
  local type
  type="$(xcrun simctl list devicetypes -j | python3 -c "import json,sys; print(next(d['identifier'] for d in json.load(sys.stdin)['devicetypes'] if d['name']=='$1'))")"
  local udid attempt
  for attempt in 1 2; do
    udid="$(xcrun simctl create "QA $1" "$type" "$RUNTIME")"
    if bounded "$BOOT_SECONDS" xcrun simctl boot "$udid" >&2 \
      && bounded "$BOOT_SECONDS" xcrun simctl bootstatus "$udid" -b >/dev/null; then
      xcrun simctl status_bar "$udid" override --time 9:41 --batteryState charged --batteryLevel 100 --cellularBars 4 >&2 || true
      xcrun simctl install "$udid" "$APP" >&2
      echo "$udid"
      return 0
    fi
    echo "boot of $1 did not finish within ${BOOT_SECONDS}s (attempt $attempt)" >&2
    xcrun simctl shutdown "$udid" >/dev/null 2>&1 || true
    xcrun simctl delete "$udid" >/dev/null 2>&1 || true
  done
  return 1
}

printf 'file\tdevice\tappearance\ttheme\tcontent_size\tcontrast\ttab\n' > "$OUT/manifest.tsv"

# device|appearance|theme|content size|increase contrast|tabs
MATRIX=(
  "iPhone 16|light|standard|large|disabled|today records leave pay more"
  "iPhone 16|dark|standard|large|disabled|today more"
  "iPhone 16|light|warrior|large|disabled|today records leave pay more"
  "iPhone 16|dark|warrior|large|disabled|today records leave pay more"
  "iPhone 16|light|standard|accessibility-extra-extra-large|disabled|today"
  "iPhone 16|light|warrior|accessibility-extra-extra-large|disabled|leave"
  "iPhone 16|dark|warrior|accessibility-extra-extra-large|disabled|pay"
  "iPhone 16|dark|standard|accessibility-extra-extra-large|disabled|records more"
  "iPhone SE (3rd generation)|light|standard|accessibility-extra-extra-large|disabled|today records"
  "iPhone 16 Plus|dark|warrior|accessibility-extra-extra-large|disabled|today pay"
  "iPhone 16|light|standard|large|enabled|today"
  "iPhone 16|dark|warrior|large|enabled|today"
  "iPhone SE (3rd generation)|light|standard|large|disabled|today records"
  "iPhone SE (3rd generation)|dark|warrior|large|disabled|today"
  "iPhone 16 Plus|light|warrior|large|disabled|today"
  "iPhone 16 Plus|light|standard|large|disabled|records"
)

DEVICES="$OUT/.devices"  # "name|udid" lines (macOS /bin/bash 3.2 has no associative arrays)
: > "$DEVICES"
for row in "${MATRIX[@]}"; do
  IFS='|' read -r name appearance theme size contrast tabs <<<"$row"
  udid="$(grep -F "$name|" "$DEVICES" | cut -d'|' -f2 || true)"
  if [[ -z "$udid" ]]; then
    # A device that already failed to boot is not tried again for its next row.
    if grep -qxF "SKIPPED: $name is not available with $RUNTIME" "$OUT/skipped.txt" 2>/dev/null; then continue; fi
    if ! udid="$(device "$name" | tail -1)" || [[ -z "$udid" ]]; then
      echo "SKIPPED: $name is not available with $RUNTIME" | tee -a "$OUT/skipped.txt"
      continue
    fi
    echo "$name|$udid" >> "$DEVICES"
    FIRST=1
  else
    FIRST=0
  fi
  xcrun simctl ui "$udid" appearance "$appearance"
  xcrun simctl ui "$udid" content_size "$size"
  xcrun simctl ui "$udid" increase_contrast "$contrast" || echo "increase_contrast not supported by this simctl"
  for tab in $tabs; do
    xcrun simctl terminate "$udid" "$BUNDLE_ID" >/dev/null 2>&1 || true
    xcrun simctl launch "$udid" "$BUNDLE_ID" -SGSeedDemo YES -SGTheme "$theme" -SGInitialTab "$tab" >/dev/null
    if [[ "$FIRST" == 1 ]]; then sleep 14; FIRST=0; else sleep 7; fi
    slug="$(echo "$name" | tr -cd '[:alnum:]')"
    file="${slug}-${appearance}-${theme}-${size}-contrast_${contrast}-${tab}.png"
    xcrun simctl io "$udid" screenshot "$OUT/$file" >/dev/null
    printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\n' "$file" "$name" "$appearance" "$theme" "$size" "$contrast" "$tab" >> "$OUT/manifest.tsv"
    echo "captured $file"
  done
done

while IFS='|' read -r _ udid; do xcrun simctl shutdown "$udid" || true; xcrun simctl delete "$udid" || true; done < "$DEVICES"
rm -f "$DEVICES"
captured=$(($(wc -l < "$OUT/manifest.tsv") - 1))
echo "$captured screenshots in $OUT"
not_run="$(sed -n 's/^SKIPPED: \(.*\) is not available.*/\1/p' "$OUT/skipped.txt" 2>/dev/null | sort -u | paste -sd, - || true)"
verdict=ADVISORY
if grep -qxF "SKIPPED: $PRIMARY_DEVICE is not available with $RUNTIME" "$OUT/skipped.txt" 2>/dev/null; then
  verdict="FAIL (primary device $PRIMARY_DEVICE did not run)"
elif [[ "$captured" -le 0 ]]; then
  verdict="FAIL (no screenshot captured)"
fi
line="Screenshot matrix: $verdict — $captured captured; NOT RUN: ${not_run:-none}. Review material, not a visual acceptance gate."
echo "$line"
if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then echo "- $line" >> "$GITHUB_STEP_SUMMARY"; fi
[[ "$verdict" == ADVISORY ]]
