#!/bin/bash
# Checks the published artifact, not the source: signature, the version inside the
# APK, the manifest version, and that the file GitHub serves is the file we built.
set -uo pipefail
cd "$(dirname "$0")/.."
fail(){ echo "RELEASE CHECK FAILED: $*"; exit 1; }

V=$(tr -d ' \n\r\t' < VERSION)
APK=${1:-dist/VidSave-$V.apk}
[ -f "$APK" ] || fail "no APK at $APK"
BT=${BT:-/tmp/sdk/build-tools/34.0.0}

IN=$(unzip -p "$APK" assets/VERSION 2>/dev/null | tr -d ' \n\r\t')
[ "$IN" = "$V" ] || fail "assets/VERSION says '$IN', VERSION says '$V'"

NAME=$("$BT/aapt2" dump badging "$APK" 2>/dev/null | sed -n "s/.*versionName='\([^']*\)'.*/\1/p" | head -1)
[ "$NAME" = "$V" ] || fail "the APK says versionName '$NAME', VERSION says '$V'"

CERT=$("$BT/apksigner" verify --print-certs "$APK" 2>/dev/null | sed -n 's/^Signer #1 certificate SHA-256 digest: //p' | head -1)
WANT=2c2caa0b543aeb75d759d09553e4b61fad16f43f0e5c9664b36c9f54bfb8ecd6
[ "$CERT" = "$WANT" ] || fail "signing key changed: $CERT"

"$BT/apksigner" verify -v "$APK" 2>/dev/null | grep -q "Verified using v2 scheme (APK Signature Scheme v2): true" \
  || fail "v2 signature missing"

URL="https://github.com/moffr77/vidsave/releases/download/v$V/$(basename "$APK")"
curl -sL --max-time 90 -o /tmp/rel.apk "$URL" || fail "could not download $URL"
A=$(sha256sum "$APK" | cut -d' ' -f1); B=$(sha256sum /tmp/rel.apk | cut -d' ' -f1)
[ "$A" = "$B" ] || fail "the published file differs: $A vs $B"

echo "RELEASE OK $V — version $NAME, key ${CERT:0:16}…, sha256 $A"
echo "$URL"
