#!/bin/bash
# Publish a new version: push source, create the release, upload the APK.
set -e
cd "$(dirname "$0")"
TOK=$(tr -d '\n' < .gh_token)
OWNER=moffr77
REPO=vidsave
VER=$(grep -o 'versionName="[^"]*"' app/AndroidManifest.xml | head -1 | cut -d'"' -f2)
APK=app/VidSave-$VER.apk
API=https://api.github.com

echo "version $VER, apk $(stat -c%s "$APK") bytes"

echo "[1/4] push source"
git add -A
git -c user.name=moffr77 -c user.email=moffr77@users.noreply.github.com commit -q -m "فيديوهاتي $VER" || echo "nothing to commit"
git push origin main 2>&1 | tail -2

echo "[2/4] create release"
VER="$VER" python3 -c "
import json,os,sys
print(json.dumps({'tag_name':'v'+os.environ['VER'],'name':'فيديوهاتي '+os.environ['VER'],'body':open('RELEASE_NOTES.md').read(),'draft':False,'prerelease':False}))" > /tmp/rel.json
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
URL="https://github.com/$OWNER/$REPO/releases/download/v$VER/$(basename "$APK")"
curl -sL --max-time 90 -o /tmp/verify.apk "$URL" && ls -la /tmp/verify.apk && sha256sum "$APK" /tmp/verify.apk
