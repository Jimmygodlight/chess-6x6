#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
xcodebuild -version
# Pick a combination already supported by this Xcode installation. Never
# install over an existing simulator, which might contain saved games.
pair=$(xcrun simctl list devices available --json | python3 -c '
import json, re, sys
options = []
for runtime, devices in json.load(sys.stdin)["devices"].items():
    version = re.search(r"[.]iOS-([0-9-]+)$", runtime)
    if not version:
        continue
    for device in devices:
        model = device.get("deviceTypeIdentifier", "")
        if ".iPhone-" in model:
            options.append((tuple(map(int, version[1].split("-"))), model, runtime))
if not options:
    sys.exit("Install an iOS Simulator runtime with an available iPhone.")
_, model, runtime = max(options)
print(model, runtime)
')
read -r model runtime <<< "$pair"
udid=$(xcrun simctl create "Rankshift smoke $$" "$model" "$runtime")
trap 'xcrun simctl delete "$udid" || true' EXIT
xcrun simctl boot "$udid"
build=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/rankshift.XXXXXXXX")
xcodebuild -project ios/Rankshift.xcodeproj -scheme Rankshift \
  -configuration Debug -destination "platform=iOS Simulator,id=$udid" \
  -derivedDataPath "$build" CODE_SIGNING_ALLOWED=NO \
  'SWIFT_ACTIVE_COMPILATION_CONDITIONS=$(inherited) RANKSHIFT_SIMULATOR_CHECK' build
app="$build/Build/Products/Debug-iphonesimulator/Rankshift.app"
bundle=$(plutil -extract CFBundleIdentifier raw -o - "$app/Info.plist")
xcrun simctl bootstatus "$udid"
xcrun simctl install "$udid" "$app"
xcrun simctl launch "$udid" "$bundle" --rankshift-smoke
data=$(xcrun simctl get_app_container "$udid" "$bundle" data)
result="$data/Library/Caches/rankshift-smoke.txt"
for ((second=0; second<60; second++)); do
  if [[ -f "$result" ]]; then
    grep -qx 'passed' "$result" || { echo "Bundled game check failed" >&2; exit 1; }
    echo "Native app loaded the offline board, opened the privacy policy, moved a pawn, undid it and imported a Chess960 replay."
    exit 0
  fi
  sleep 1
done
echo "Native app did not complete the offline board check within 60 seconds." >&2
exit 1
