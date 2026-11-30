#!/usr/bin/env bash
# Negative controls for ui-flows.sh that run anywhere (Linux CI included).
#
# Puts fake `xcrun` and `xcodebuild` first on PATH and drives the real
# ui-flows.sh through the cases that used to end green without running a test:
# a missing simulator, an empty run, a missing result bundle. A genuine pass
# must still pass.
#
#   apps/ios/scripts/ui-flows-selftest.sh [path/to/ui-flows.sh]
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="${1:-$HERE/ui-flows.sh}"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
mkdir -p "$WORK/bin"

cat > "$WORK/bin/xcrun" <<'STUB'
#!/usr/bin/env bash
# Fake xcrun: simctl answers from STUB_* variables, xcresulttool prints the
# summary that the fake xcodebuild left in the result bundle.
case "$1 $2" in
  "simctl list")
    if [[ "$3" == runtimes ]]; then
      echo '{"runtimes":[{"platform":"iOS","isAvailable":true,"version":"26.2","identifier":"com.apple.CoreSimulator.SimRuntime.iOS-26-2"}]}'
    else
      if [[ "${STUB_DEVICE_PRESENT:-1}" == 1 ]]; then
        echo '{"devicetypes":[{"name":"iPhone 16","identifier":"com.apple.CoreSimulator.SimDeviceType.iPhone-16"}]}'
      else
        echo '{"devicetypes":[{"name":"iPhone 15","identifier":"com.apple.CoreSimulator.SimDeviceType.iPhone-15"}]}'
      fi
    fi ;;
  "simctl create") echo "00000000-0000-0000-0000-000000000001" ;;
  "simctl "*) exit 0 ;;
  "xcresulttool get")
    path=""; while [[ $# -gt 0 ]]; do [[ "$1" == --path ]] && path="$2"; shift; done
    [[ -f "$path/stub-summary.json" ]] && cat "$path/stub-summary.json" || exit 1 ;;
  *) echo "fake xcrun: unexpected $*" >&2; exit 2 ;;
esac
STUB
cat > "$WORK/bin/xcodebuild" <<'STUB'
#!/usr/bin/env bash
# Fake xcodebuild test: optionally creates the result bundle with a summary.
bundle=""; while [[ $# -gt 0 ]]; do [[ "$1" == -resultBundlePath ]] && bundle="$2"; shift; done
if [[ "${STUB_BUNDLE:-1}" == 1 && -n "$bundle" ]]; then
  mkdir -p "$bundle"
  printf '%s' "${STUB_SUMMARY:-}" > "$bundle/stub-summary.json"
fi
exit "${STUB_STATUS:-0}"
STUB
chmod +x "$WORK/bin/xcrun" "$WORK/bin/xcodebuild"

failures=0
# expect <name> <want exit: 0|nonzero> <want verdict> <mode> <requirement> [VAR=value ...]
expect() {
  local name="$1" want_exit="$2" want_verdict="$3" mode="$4" req="$5"; shift 5
  local out="$WORK/out-$RANDOM" code verdict
  ( cd "$WORK" && env PATH="$WORK/bin:$PATH" DERIVED_DATA="$WORK/dd" "$@" \
      bash "$SCRIPT" "iPhone 16" "$out" "$mode" "$req" ) >"$WORK/log" 2>&1
  code=$?
  verdict="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["verdict"])' "$out/verdict.json" 2>/dev/null || echo NONE)"
  local got_exit=0; [[ $code -ne 0 ]] && got_exit=nonzero
  if [[ "$got_exit" != "$want_exit" || "$verdict" != "$want_verdict" ]]; then
    echo "ui-flows self-test FAILED: $name → exit $code ($got_exit), verdict $verdict; want $want_exit, $want_verdict" >&2
    sed 's/^/    /' "$WORK/log" >&2
    failures=$((failures + 1))
  else
    echo "ok: $name → $verdict (exit $code)"
  fi
}

PASSED='{"result":"Passed","passedTests":13,"failedTests":0,"skippedTests":0,"expectedFailures":0,"totalTestCount":13}'
EMPTY='{"result":"Passed","passedTests":0,"failedTests":0,"skippedTests":0,"expectedFailures":0,"totalTestCount":0}'
FAILED='{"result":"Failed","passedTests":12,"failedTests":1,"skippedTests":0,"expectedFailures":0,"totalTestCount":13}'

expect "mandatory device missing" nonzero NOT_RUN all required STUB_DEVICE_PRESENT=0
expect "optional width device missing" 0 NOT_RUN captures-only optional STUB_DEVICE_PRESENT=0
expect "zero tests executed" nonzero NO_TESTS_EXECUTED all required "STUB_SUMMARY=$EMPTY"
expect "zero tests on an optional width" nonzero NO_TESTS_EXECUTED captures-only optional "STUB_SUMMARY=$EMPTY"
expect "no result bundle" nonzero INVALID_RESULT all required STUB_BUNDLE=0
expect "unreadable summary" nonzero INVALID_RESULT all required "STUB_SUMMARY=garbage"
expect "a failing test" nonzero FAIL all required "STUB_SUMMARY=$FAILED" STUB_STATUS=65
expect "genuine pass" 0 PASS all required "STUB_SUMMARY=$PASSED"

if [[ $failures -gt 0 ]]; then
  echo "ui-flows self-test: $failures case(s) failed" >&2
  exit 1
fi
echo "ui-flows self-test: ok"
