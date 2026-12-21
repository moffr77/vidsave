#!/bin/bash
# Publish dist/VidSave-<VERSION>.apk. Fails loudly: a rejected push or a failed
# upload must never look like a successful publish.
set -euo pipefail
cd "$(dirname "$0")"
TOK=$(tr -d '\n' < .gh_token)
OWNER=moffr77
REPO=vidsave
V=$(tr -d ' \n\r\t' < VERSION)
APK=dist/VidSave-$V.apk
API=https://api.github.com

test -f "$APK" || { echo "no APK at $APK"; exit 1; }
echo "version $V, apk $(stat -c%s "$APK") bytes, sha $(sha256sum "$APK" | cut -d' ' -f1)"

echo "[1/4] push source"
git add -A
git -c user.name=moffr77 -c user.email=moffr77@users.noreply.github.com commit -q -m "فيديوهاتي $V" || echo "nothing to commit"
if ! git push origin HEAD:main > /tmp/push.log 2>&1; then
  tail -5 /tmp/push.log
  echo "!!! PUSH REJECTED — nothing was published"
  exit 1
fi
tail -2 /tmp/push.log

echo "[2/4] create release"
V="$V" python3 -c "
import json,os
print(json.dumps({'tag_name':'v'+os.environ['V'],'name':'فيديوهاتي '+os.environ['V'],'body':open('RELEASE_NOTES.md',encoding='utf-8').read(),'draft':False,'prerelease':False}))" > /tmp/rel.json
REL=$(curl -s -X POST "$API/repos/$OWNER/$REPO/releases" -H "Authorization: Bearer $TOK" -H "Accept: application/vnd.github+json" -d @/tmp/rel.json)
REL_ID=$(echo "$REL" | python3 -c "import sys,json;d=json.load(sys.stdin);print(d.get('id',''))")
echo "release id: $REL_ID"
test -n "$REL_ID"

echo "[3/4] upload $APK"
curl -s -X POST "https://uploads.github.com/repos/$OWNER/$REPO/releases/$REL_ID/assets?name=$(basename "$APK")" \
  -H "Authorization: Bearer $TOK" \
  -H "Content-Type: application/vnd.android.package-archive" \
  --data-binary @"$APK" | python3 -c "import sys,json;d=json.load(sys.stdin);print('asset', d.get('name'), d.get('size'), d.get('browser_download_url'))"

echo "[4/4] verify download"
URL="https://github.com/$OWNER/$REPO/releases/download/v$V/$(basename "$APK")"
curl -sL --max-time 90 -o /tmp/verify.apk "$URL"
A=$(sha256sum "$APK" | cut -d' ' -f1)
B=$(sha256sum /tmp/verify.apk | cut -d' ' -f1)
echo "local  $A"; echo "remote $B"
test "$A" = "$B" || { echo "!!! THE DOWNLOADED FILE DIFFERS"; exit 1; }
echo "OK $URL"
