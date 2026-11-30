#!/usr/bin/env python3
"""Refuse a Beta or Release build whose privacy or sign-in setup is inconsistent.

Runs as an Xcode build phase of the app target (after build provenance) and in
the Linux `verify` CI job. Debug builds are never refused: it only prints.

Rules for SG_BUILD_CHANNEL = Beta | Release:

1. Both privacy manifests (app, widget) exist, parse, and declare
   NSPrivacyTracking = false.
2. They declare the required-reason APIs the code actually uses. Today that is
   UserDefaults only (see docs/ios/PRIVACY.md):
     app     CA92.1 (UserDefaults.standard) + 1C8F.1 (App Group suite)
     widget  1C8F.1 (reads the App Group suite)
   If the code starts using another required-reason API, update the manifest
   and REQUIRED_REASONS below together.
3. When this build ships cloud sync (SG_SUPABASE_URL is set):
   a. SG_SIGN_IN_WITH_APPLE must be YES. The app always offers Kakao and
      Google; App Review Guideline 4.8 then expects Sign in with Apple.
   b. The app manifest must list collected data (NSPrivacyCollectedDataTypes
      is empty for the local-only app). Which types to declare is an owner and
      legal decision, so this gate only refuses the empty list.

Usage:
  check-release-privacy.py                      # build phase: reads the environment
  check-release-privacy.py --channel Release --app-manifest A --widget-manifest W \\
                           [--supabase-url URL] [--sign-in-with-apple YES]
  check-release-privacy.py --self-test
"""

from __future__ import annotations

import argparse
import os
import plistlib
import sys
import tempfile
from pathlib import Path

USER_DEFAULTS = "NSPrivacyAccessedAPICategoryUserDefaults"
REQUIRED_REASONS = {
    "app": {USER_DEFAULTS: {"CA92.1", "1C8F.1"}},
    "widget": {USER_DEFAULTS: {"1C8F.1"}},
}


def load(path: Path) -> dict:
    with path.open("rb") as handle:
        data = plistlib.load(handle)
    if not isinstance(data, dict):
        raise ValueError("not a dictionary")
    return data


def reasons(manifest: dict) -> dict[str, set[str]]:
    found: dict[str, set[str]] = {}
    for entry in manifest.get("NSPrivacyAccessedAPITypes", []) or []:
        if isinstance(entry, dict):
            api = entry.get("NSPrivacyAccessedAPIType")
            codes = entry.get("NSPrivacyAccessedAPITypeReasons") or []
            if isinstance(api, str):
                found.setdefault(api, set()).update(c for c in codes if isinstance(c, str))
    return found


def problems(channel: str, app: Path, widget: Path, supabase_url: str, sign_in_with_apple: str) -> list[str]:
    errors: list[str] = []
    manifests: dict[str, dict] = {}
    for name, path in (("app", app), ("widget", widget)):
        if not path.is_file():
            errors.append(f"{name} privacy manifest is missing: {path}")
            continue
        try:
            manifests[name] = load(path)
        except Exception as error:  # noqa: BLE001 - report any parse failure
            errors.append(f"{name} privacy manifest does not parse ({error}): {path}")
            continue
        if manifests[name].get("NSPrivacyTracking") is not False:
            errors.append(f"{name} privacy manifest must declare NSPrivacyTracking = false")
        declared = reasons(manifests[name])
        for api, wanted in REQUIRED_REASONS[name].items():
            missing = sorted(wanted - declared.get(api, set()))
            if missing:
                errors.append(f"{name} privacy manifest: {api} lacks reason(s) {', '.join(missing)}")
    if supabase_url.strip():
        if sign_in_with_apple.strip().upper() != "YES":
            errors.append("cloud sync is configured (SG_SUPABASE_URL) but SG_SIGN_IN_WITH_APPLE is not YES; "
                          "Kakao and Google are offered, so App Review Guideline 4.8 applies")
        app_manifest = manifests.get("app")
        if app_manifest is not None and not app_manifest.get("NSPrivacyCollectedDataTypes"):
            errors.append("cloud sync is configured (SG_SUPABASE_URL) but the app privacy manifest declares no "
                          "NSPrivacyCollectedDataTypes; declare what cloud sync collects (docs/ios/PRIVACY.md)")
    return errors


def run(channel: str, app: Path, widget: Path, supabase_url: str, sign_in_with_apple: str) -> int:
    errors = problems(channel, app, widget, supabase_url, sign_in_with_apple)
    if channel not in ("Beta", "Release"):
        for error in errors:
            print(f"warning: release privacy (not enforced for {channel or 'Debug'}): {error}")
        print(f"release privacy: {channel or 'Debug'} build, not enforced")
        return 0
    if errors:
        for error in errors:
            print(f"error: release privacy: {error}", file=sys.stderr)
        return 1
    cloud = "cloud configured" if supabase_url.strip() else "local-only"
    print(f"release privacy ok: {channel} · {cloud} · manifests declare the required reasons")
    return 0


def self_test() -> int:
    def manifest(path: Path, api_reasons: dict[str, list[str]], collected: list | None = None, tracking=False) -> Path:
        plistlib.dump({
            "NSPrivacyTracking": tracking,
            "NSPrivacyTrackingDomains": [],
            "NSPrivacyCollectedDataTypes": collected or [],
            "NSPrivacyAccessedAPITypes": [
                {"NSPrivacyAccessedAPIType": api, "NSPrivacyAccessedAPITypeReasons": codes}
                for api, codes in api_reasons.items()
            ],
        }, path.open("wb"))
        return path

    failures = 0
    with tempfile.TemporaryDirectory() as tmp:
        d = Path(tmp)
        good_app = manifest(d / "app.xcprivacy", {USER_DEFAULTS: ["CA92.1", "1C8F.1"]})
        good_widget = manifest(d / "widget.xcprivacy", {USER_DEFAULTS: ["1C8F.1"]})
        app_without_group = manifest(d / "app-old.xcprivacy", {USER_DEFAULTS: ["CA92.1"]})
        empty_widget = manifest(d / "widget-old.xcprivacy", {})
        tracking_app = manifest(d / "app-track.xcprivacy", {USER_DEFAULTS: ["CA92.1", "1C8F.1"]}, tracking=True)
        collected_app = manifest(d / "app-cloud.xcprivacy", {USER_DEFAULTS: ["CA92.1", "1C8F.1"]},
                                 collected=[{"NSPrivacyCollectedDataType": "NSPrivacyCollectedDataTypeEmailAddress"}])
        broken = d / "broken.xcprivacy"
        broken.write_text("<plist><dict><key>x</key></dict>")
        missing = d / "missing.xcprivacy"
        url = "https://example.supabase.co"
        cases = [
            # (name, channel, app, widget, supabase_url, siwa, want exit)
            ("Debug never refused", "Debug", app_without_group, empty_widget, url, "NO", 0),
            ("Release, correct manifests, local-only", "Release", good_app, good_widget, "", "NO", 0),
            ("Release, app lacks 1C8F.1 (main before 02A-07)", "Release", app_without_group, good_widget, "", "NO", 1),
            ("Release, widget declares nothing (main before 02A-07)", "Release", good_app, empty_widget, "", "NO", 1),
            ("Beta, widget declares nothing", "Beta", good_app, empty_widget, "", "NO", 1),
            ("Release, tracking true", "Release", tracking_app, good_widget, "", "NO", 1),
            ("Release, manifest missing", "Release", good_app, missing, "", "NO", 1),
            ("Release, manifest unparsable", "Release", broken, good_widget, "", "NO", 1),
            ("Release, cloud without Sign in with Apple", "Release", collected_app, good_widget, url, "NO", 1),
            ("Release, cloud with SIWA but no collected data", "Release", good_app, good_widget, url, "YES", 1),
            ("Release, cloud with SIWA and collected data", "Release", collected_app, good_widget, url, "YES", 0),
        ]
        for name, channel, app, widget, supabase, siwa, want in cases:
            got = 0 if not problems(channel, app, widget, supabase, siwa) or channel not in ("Beta", "Release") else 1
            if got != want:
                failures += 1
                print(f"self-test FAILED: {name}: exit {got}, want {want}", file=sys.stderr)
    if failures:
        return 1
    print(f"check-release-privacy self-test: ok ({len(cases)} cases)")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    root = Path(os.environ.get("SRCROOT", Path(__file__).resolve().parent.parent))
    parser.add_argument("--self-test", action="store_true")
    parser.add_argument("--channel", default=os.environ.get("SG_BUILD_CHANNEL", ""))
    parser.add_argument("--app-manifest", type=Path, default=root / "SuperGongik" / "PrivacyInfo.xcprivacy")
    parser.add_argument("--widget-manifest", type=Path, default=root / "SuperGongikWidgets" / "PrivacyInfo.xcprivacy")
    parser.add_argument("--supabase-url", default=os.environ.get("SG_SUPABASE_URL", ""))
    parser.add_argument("--sign-in-with-apple", default=os.environ.get("SG_SIGN_IN_WITH_APPLE", "NO"))
    args = parser.parse_args()
    if args.self_test:
        return self_test()
    return run(args.channel, args.app_manifest, args.widget_manifest, args.supabase_url, args.sign_in_with_apple)


if __name__ == "__main__":
    sys.exit(main())
