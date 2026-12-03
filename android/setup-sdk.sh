#!/usr/bin/env bash
# One-time Android SDK setup (local, no system packages):
#   cmdline-tools + platform;android-34 + build-tools;34.0.0 under ~/android-sdk
set -euo pipefail

SDK="${ANDROID_HOME:-$HOME/android-sdk}"
ZIP=/tmp/cmdline-tools.zip
URL=https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip

mkdir -p "$SDK/cmdline-tools"

if [[ ! -x "$SDK/cmdline-tools/latest/bin/sdkmanager" ]]; then
  if [[ ! -f "$ZIP" ]]; then
    echo "downloading cmdline-tools..."
    curl -fSL -o "$ZIP" "$URL"
  fi
  echo "extracting..."
  unzip -q -o "$ZIP" -d "$SDK/cmdline-tools"
  # zip root is "cmdline-tools/" — nest it as cmdline-tools/latest/
  if [[ -d "$SDK/cmdline-tools/cmdline-tools" && ! -d "$SDK/cmdline-tools/latest" ]]; then
    mv "$SDK/cmdline-tools/cmdline-tools" "$SDK/cmdline-tools/latest"
  fi
fi

SDKMANAGER="$SDK/cmdline-tools/latest/bin/sdkmanager"
echo "accepting licenses..."
yes | "$SDKMANAGER" --sdk_root="$SDK" --licenses >/dev/null 2>&1 || true

echo "installing platform + build-tools (this takes a bit)..."
"$SDKMANAGER" --sdk_root="$SDK" "platforms;android-34" "build-tools;34.0.0" >/dev/null

echo "SDK ready at $SDK"
"$SDKMANAGER" --sdk_root="$SDK" --list_installed 2>/dev/null | grep -E "platforms|build-tools" || true
