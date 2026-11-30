#!/usr/bin/env python3
"""Turn one xcodebuild test run into a verdict CI can trust.

A green `xcodebuild test` is not proof that anything ran: a missing simulator,
an empty test plan or a filter that matches nothing all end with exit 0 or with
no result bundle at all. This script reads the facts (was the device there,
what did xcodebuild return, what does the result bundle say) and prints one of:

  PASS               tests ran (passed + failed > 0), none failed, exit 0
  FAIL               a test failed, or xcodebuild failed
  NO_TESTS_EXECUTED  the bundle is valid but zero tests ran
  INVALID_RESULT     no result bundle, or its summary is unreadable
  NOT_RUN            a prerequisite (simulator device type) was missing

Exit status: 0 only for PASS, or for NOT_RUN when the run is --requirement
optional (an extra screen width). A required run that did not run fails.

Usage (macOS CI, after xcodebuild):
  xcrun xcresulttool get test-results summary --path R.xcresult > summary.json
  test-verdict.py --requirement required --xcodebuild-status $? \\
                  --summary summary.json --label "UI flows (iPhone 16)" --out verdict.json
  test-verdict.py --requirement optional --not-run "device type 'iPhone 16e' missing" ...
  test-verdict.py --self-test      # Linux-safe negative controls (CI verify job)
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import tempfile
from pathlib import Path



def read_counts(summary: Path | None) -> dict | None:
    """The counts from `xcresulttool get test-results summary`, or None if unusable."""
    if summary is None or not summary.is_file() or summary.stat().st_size == 0:
        return None
    try:
        data = json.loads(summary.read_text())
    except (OSError, ValueError):
        return None
    if not isinstance(data, dict):
        return None
    counts = {}
    for key in ("passedTests", "failedTests", "skippedTests", "expectedFailures"):
        value = data.get(key, 0)
        if not isinstance(value, int) or value < 0:
            return None
        counts[key] = value
    if not any(key in data for key in ("passedTests", "failedTests", "totalTestCount")):
        return None  # not a test-results summary at all
    counts["totalTestCount"] = data.get("totalTestCount") if isinstance(data.get("totalTestCount"), int) else None
    counts["result"] = data.get("result")
    return counts


def decide(requirement: str, not_run: str | None, status: int | None, counts: dict | None) -> tuple[str, int, str]:
    if not_run:
        code = 0 if requirement == "optional" else 1
        return "NOT_RUN", code, not_run
    if counts is None:
        return "INVALID_RESULT", 1, "no readable result bundle summary"
    executed = counts["passedTests"] + counts["failedTests"] + counts["expectedFailures"]
    detail = (f"executed={executed} passed={counts['passedTests']} failed={counts['failedTests']} "
              f"skipped={counts['skippedTests']} xcodebuild_status={status}")
    if executed == 0:
        return "NO_TESTS_EXECUTED", 1, detail
    if counts["failedTests"] > 0 or (status or 0) != 0:
        return "FAIL", 1, detail
    return "PASS", 0, detail


def emit(label: str, verdict: str, code: int, detail: str, requirement: str, out: Path | None) -> None:
    line = f"{label}: {verdict} ({requirement}) — {detail}"
    print(line)
    if out:
        out.write_text(json.dumps({"label": label, "verdict": verdict, "requirement": requirement,
                                   "exit": code, "detail": detail}, ensure_ascii=False, indent=2) + "\n")
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a", encoding="utf-8") as handle:
            handle.write(f"- **{label}**: `{verdict}` ({requirement}) — {detail}\n")


def self_test() -> int:
    cases = [
        # (name, requirement, not_run, status, summary json or None, want verdict, want exit)
        ("missing mandatory device", "required", "device type missing", None, None, "NOT_RUN", 1),
        ("missing optional device", "optional", "device type missing", None, None, "NOT_RUN", 0),
        ("no result bundle", "required", None, 0, None, "INVALID_RESULT", 1),
        ("garbage summary", "required", None, 0, "not json", "INVALID_RESULT", 1),
        ("unrelated json", "required", None, 0, json.dumps({"title": "x"}), "INVALID_RESULT", 1),
        ("zero tests executed", "required", None, 0,
         json.dumps({"passedTests": 0, "failedTests": 0, "skippedTests": 0, "totalTestCount": 0}), "NO_TESTS_EXECUTED", 1),
        ("only skipped tests", "required", None, 0,
         json.dumps({"passedTests": 0, "failedTests": 0, "skippedTests": 5, "totalTestCount": 5}), "NO_TESTS_EXECUTED", 1),
        ("zero tests, optional", "optional", None, 0,
         json.dumps({"passedTests": 0, "failedTests": 0, "skippedTests": 0, "totalTestCount": 0}), "NO_TESTS_EXECUTED", 1),
        ("a failure", "required", None, 65,
         json.dumps({"passedTests": 10, "failedTests": 1, "skippedTests": 0, "totalTestCount": 11}), "FAIL", 1),
        ("xcodebuild failed without failed tests", "required", None, 65,
         json.dumps({"passedTests": 10, "failedTests": 0, "skippedTests": 0, "totalTestCount": 10}), "FAIL", 1),
        ("negative count", "required", None, 0,
         json.dumps({"passedTests": -1, "failedTests": 0}), "INVALID_RESULT", 1),
        ("genuine success", "required", None, 0,
         json.dumps({"result": "Passed", "passedTests": 13, "failedTests": 0, "skippedTests": 0, "totalTestCount": 13}), "PASS", 0),
        ("success with some skips", "optional", None, 0,
         json.dumps({"passedTests": 2, "failedTests": 0, "skippedTests": 11, "totalTestCount": 13}), "PASS", 0),
    ]
    failures = 0
    with tempfile.TemporaryDirectory() as tmp:
        for i, (name, requirement, not_run, status, text, want, want_code) in enumerate(cases):
            path = None
            if text is not None:
                path = Path(tmp) / f"s{i}.json"
                path.write_text(text)
            verdict, code, _ = decide(requirement, not_run, status, read_counts(path))
            if (verdict, code) != (want, want_code):
                failures += 1
                print(f"self-test FAILED: {name}: got {verdict}/{code}, want {want}/{want_code}", file=sys.stderr)
    if failures:
        return 1
    print(f"test-verdict self-test: ok ({len(cases)} cases)")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--self-test", action="store_true")
    parser.add_argument("--requirement", choices=("required", "optional"), default="required")
    parser.add_argument("--not-run", help="reason a prerequisite was missing (the tests never started)")
    parser.add_argument("--xcodebuild-status", type=int)
    parser.add_argument("--summary", type=Path, help="JSON from `xcresulttool get test-results summary`")
    parser.add_argument("--label", default="tests")
    parser.add_argument("--out", type=Path)
    args = parser.parse_args()
    if args.self_test:
        return self_test()
    verdict, code, detail = decide(args.requirement, args.not_run, args.xcodebuild_status, read_counts(args.summary))
    emit(args.label, verdict, code, detail, args.requirement, args.out)
    return code


if __name__ == "__main__":
    sys.exit(main())
