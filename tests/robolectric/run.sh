#!/bin/bash
# Runs the shipped MainActivity.onCreate on a JVM (Robolectric) against the real
# signed APK: the closest thing to "does it open" without a phone.
#   ./run.sh                 -> newest app/VidSave-*.apk
#   ./run.sh path/to/x.apk   -> that APK
set -euo pipefail
cd "$(dirname "$0")"
HERE=$(pwd)
ROOT=$(cd ../.. && pwd)
APK=${1:-$(ls -1 "$ROOT"/app/VidSave-*.apk | sort -V | tail -1)}
ANDROID_JAR=${ANDROID_JAR:-/tmp/android-sdk/android-34-ext12/android.jar}
CLASSES=${CLASSES:-$ROOT/out/classes}
[ -d "$CLASSES" ] || CLASSES=$ROOT/app/out/classes
JDK=$HERE/.tools/jdk-17
MVN=$HERE/.tools/maven/bin/mvn

test -f "$APK" || { echo "no APK at $APK"; exit 1; }
test -d "$CLASSES" || { echo "build the app first: (cd $ROOT/app && VIDSAVE_KS_PASS=... ./build.sh)"; exit 1; }
test -f "$ANDROID_JAR" || { echo "no android.jar at $ANDROID_JAR (set ANDROID_JAR)"; exit 1; }

if [ ! -x "$JDK/bin/java" ]; then
  echo "[1/4] fetching JDK 17"
  mkdir -p "$HERE/.tools"
  curl -sL -o "$HERE/.tools/jdk17.tar.gz" \
    https://download.java.net/java/GA/jdk17.0.2/dfd4a8d0985749f896bed50d7138ee7f/8/GPL/openjdk-17.0.2_linux-x64_bin.tar.gz
  tar xzf "$HERE/.tools/jdk17.tar.gz" -C "$HERE/.tools"
  mv "$HERE/.tools/jdk-17.0.2" "$JDK"
  rm -f "$HERE/.tools/jdk17.tar.gz"
fi
export JAVA_HOME=$JDK
export PATH=$JAVA_HOME/bin:$PATH

if [ ! -x "$MVN" ]; then
  echo "[2/4] fetching Maven"
  curl -sL -o "$HERE/.tools/maven.tar.gz" \
    https://archive.apache.org/dist/maven/maven-3/3.9.9/binaries/apache-maven-3.9.9-bin.tar.gz
  tar xzf "$HERE/.tools/maven.tar.gz" -C "$HERE/.tools"
  mv "$HERE/.tools/apache-maven-3.9.9" "$HERE/.tools/maven"
  rm -f "$HERE/.tools/maven.tar.gz"
fi

if [ ! -f "$HERE/.libs/junit-4.13.2.jar" ]; then
  echo "[3/4] fetching Robolectric"
  "$MVN" -q dependency:copy-dependencies -DoutputDirectory="$HERE/.libs"
  for a in "$HERE"/.libs/*.aar; do
    d=$(basename "$a" .aar)
    mkdir -p "$HERE/aar/$d"
    (cd "$HERE/aar/$d" && unzip -qo "$a" classes.jar && cp classes.jar "$HERE/.libs/$d-classes.jar")
  done
fi

echo "[4/4] running StartupTest against $(basename "$APK")"
rm -rf "$HERE/out" && mkdir -p "$HERE/out"
javac -nowarn -encoding UTF-8 -source 17 -target 17 \
  -cp "$ANDROID_JAR:$CLASSES:$HERE/.libs/*" -d "$HERE/out" "$HERE/src/com/moffr77/vidsave/StartupTest.java"
java -Xmx1200m -cp "$HERE/.libs/*:$HERE/out:$CLASSES:$ANDROID_JAR" \
  -Drobolectric.resourcesMode=binary \
  -Dandroid_resource_apk="$APK" \
  -Dvidsave.apk="$APK" \
  org.junit.runner.JUnitCore com.moffr77.vidsave.StartupTest
