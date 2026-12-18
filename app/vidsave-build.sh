#!/bin/bash
# فيديوهاتي (com.moffr77.vidsave) — APK build without Gradle:
# aapt2 + ecj + d8 + zipalign + apksigner.
# Every step is checked: a compile error can never produce an APK.
set -euo pipefail
BT=${BT:-/tmp/android-sdk/android-14}
PLAT=${PLAT:-/tmp/android-sdk/android-34-ext12/android.jar}
ECJ=${ECJ:-/tmp/android-sdk/ecj.jar}
PROJ=$(cd "$(dirname "$0")" && pwd)
OUT=$PROJ/out
KS=$PROJ/vidsave.keystore
KSPASS=${VIDSAVE_KS_PASS:?set VIDSAVE_KS_PASS}
VN=$(grep -o 'versionName="[^"]*"' "$PROJ/AndroidManifest.xml" | head -1 | cut -d'"' -f2)
CLASSES="MainActivity DownloadService Bridge Net Resolver"

cd "$PROJ"
rm -rf "$OUT" gen
mkdir -p "$OUT/gen" "$OUT/classes" "$OUT/dex"

echo "[1/7] aapt2 compile"
"$BT/aapt2" compile --dir res -o "$OUT/res.zip"

echo "[2/7] aapt2 link"
"$BT/aapt2" link \
  -o "$OUT/base.apk" \
  -I "$PLAT" \
  --manifest AndroidManifest.xml \
  -R "$OUT/res.zip" \
  --java "$OUT/gen" \
  --auto-add-overlay \
  --min-sdk-version 23 --target-sdk-version 34

echo "[3/7] compile (ecj)"
find src "$OUT/gen" -name '*.java' > "$OUT/sources.txt"
if ! java -jar "$ECJ" -source 8 -target 8 -encoding UTF-8 -nowarn \
    -classpath "$PLAT" -d "$OUT/classes" @"$OUT/sources.txt" > "$OUT/ecj.log" 2>&1; then
  tail -30 "$OUT/ecj.log"
  echo "!!! COMPILE FAILED — no APK produced"
  exit 1
fi
tail -3 "$OUT/ecj.log" || true

echo "[4/7] verify every class compiled"
for c in $CLASSES; do
  if [ ! -f "$OUT/classes/com/moffr77/vidsave/$c.class" ]; then
    echo "!!! MISSING CLASS $c"
    exit 1
  fi
done

echo "[5/7] d8"
(cd "$OUT/classes" && zip -q -r ../classes.jar .)
"$BT/d8" --lib "$PLAT" --min-api 23 --release --output "$OUT/dex" "$OUT/classes.jar"

echo "[6/7] verify the dex really holds them"
"$BT/dexdump" -f "$OUT/dex/classes.dex" > "$OUT/dex.txt"
for c in $CLASSES; do
  if ! grep -q "Lcom/moffr77/vidsave/$c;" "$OUT/dex.txt"; then
    echo "!!! CLASS $c MISSING FROM DEX"
    exit 1
  fi
done
echo "dex classes: $(grep -c 'Class descriptor' "$OUT/dex.txt")"

echo "[7/7] package + sign"
cp "$OUT/base.apk" "$OUT/unsigned.apk"
(cd "$OUT" && zip -q -j unsigned.apk dex/classes.dex)
# رقم النسخة وتوكن الكاش وقت البناء على نسخة من assets (المصدر مايتلوثش)
rm -rf "$OUT/assets" && cp -r assets "$OUT/assets"
TOKEN=$(cat assets/www/index.html assets/www/app.js 2>/dev/null | sha256sum | cut -c1-12)
sed -i "s|__APP_VERSION__|$VN|g; s|__BUILD_TOKEN__|$TOKEN|g" "$OUT/assets/www/index.html"
(cd "$OUT" && zip -q -r unsigned.apk assets)
"$BT/zipalign" -f -p 4 "$OUT/unsigned.apk" "$OUT/aligned.apk"

if [ ! -f "$KS" ]; then
  keytool -genkeypair -keystore "$KS" -alias vidsave -keyalg RSA -keysize 2048 \
    -validity 10000 -storepass "$KSPASS" -keypass "$KSPASS" \
    -dname "CN=VidSave, O=Moffr77, C=EG" >/dev/null 2>&1
fi
"$BT/apksigner" sign --ks "$KS" --ks-key-alias vidsave \
  --ks-pass "pass:$KSPASS" --key-pass "pass:$KSPASS" \
  --v1-signing-enabled true --v2-signing-enabled true --v3-signing-enabled true \
  --out "$PROJ/VidSave-$VN.apk" "$OUT/aligned.apk"

# final gate: the signed APK must carry the same classes
unzip -p "$PROJ/VidSave-$VN.apk" classes.dex > "$OUT/final.dex"
"$BT/dexdump" -f "$OUT/final.dex" > "$OUT/final.txt"
for c in $CLASSES; do
  if ! grep -q "Lcom/moffr77/vidsave/$c;" "$OUT/final.txt"; then
    echo "!!! SIGNED APK IS MISSING $c"
    exit 1
  fi
done

echo "--- done"
ls -la "$PROJ/VidSave-$VN.apk"
"$BT/apksigner" verify --print-certs "$PROJ/VidSave-$VN.apk" | head -3
