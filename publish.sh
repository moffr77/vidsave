#!/bin/bash
# Publish فيديوهاتي to GitHub: create the repo, push the source, publish the APK as a release asset.
# Needs a token with repo contents write in .gh_token (never committed).
set -e
cd "$(dirname "$0")"
TOK=$(tr -d '\n' < .gh_token)
REPO=vidsave
OWNER=moffr77
VER=$(grep -o 'versionName="[^"]*"' app/AndroidManifest.xml | head -1 | cut -d'"' -f2)
APK=app/VidSave-$VER.apk
API=https://api.github.com

echo "[1/5] create repo (or reuse)"
curl -s -X POST "$API/user/repos" \
  -H "Authorization: Bearer $TOK" \
  -H "Accept: application/vnd.github+json" \
  -d "{\"name\":\"$REPO\",\"description\":\"فيديوهاتي — تنزيل فيديوهات من تيك توك وإكس وفيسبوك ولينكات مباشرة على استوديو الموبايل. VidSave — Arabic Android video downloader, free, no account.\",\"private\":false,\"has_issues\":true}" \
  | head -c 300; echo

echo "[2/5] push source"
git remote remove origin 2>/dev/null || true
git remote add origin "https://x-access-token:$TOK@github.com/$OWNER/$REPO.git"
git branch -M main
git push -u origin main 2>&1 | tail -3

echo "[3/5] create release v$VER"
BODY=$(cat RELEASE_NOTES.md)
python3 - "$BODY" > /tmp/rel.json <<'PY'
import json,sys
print(json.dumps({"tag_name":"v" + __import__("os").environ.get("VER","1.0"),"name":"فيديوهاتي ١٫٠","body":sys.argv[1],"draft":False,"prerelease":False}))
PY
REL=$(curl -s -X POST "$API/repos/$OWNER/$REPO/releases" -H "Authorization: Bearer $TOK" -H "Accept: application/vnd.github+json" -d @/tmp/rel.json)
echo "$REL" | head -c 200; echo
REL_ID=$(echo "$REL" | python3 -c "import sys,json;print(json.load(sys.stdin).get('id',''))")
test -n "$REL_ID"

echo "[4/5] upload $APK ($(stat -c%s "$APK") bytes)"
curl -s -X POST "https://uploads.github.com/repos/$OWNER/$REPO/releases/$REL_ID/assets?name=$(basename "$APK")" \
  -H "Authorization: Bearer $TOK" \
  -H "Content-Type: application/vnd.android.package-archive" \
  --data-binary @"$APK" | head -c 400; echo

echo "[5/5] verify the public download link"
URL="https://github.com/$OWNER/$REPO/releases/download/v$VER/$(basename "$APK")"
echo "$URL"
curl -sI -L --max-time 60 "$URL" | grep -iE '^(HTTP|content-length|content-type)' | head -6
