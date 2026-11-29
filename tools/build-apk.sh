#!/usr/bin/env bash
# Builds Send Master APK with the plain Android SDK tools (no Gradle needed).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
if [ -z "${ANDROID_HOME:-}" ]; then
  if [ -d "/c/Android" ]; then SDK=/c/Android; else SDK=/f/Android/sdk; fi
else
  SDK="$ANDROID_HOME"
fi
BT="$SDK/build-tools/35.0.0"
JAR="$SDK/platforms/android-35/android.jar"
if [ -z "${JAVA_HOME:-}" ]; then
  if [ -d "/c/Program Files/Zulu/zulu-17" ]; then
    export JAVA_HOME="/c/Program Files/Zulu/zulu-17"
  else
    export JAVA_HOME=/f/Android/jdk17
  fi
fi
export PATH="$JAVA_HOME/bin:$PATH"
A="$ROOT/android"
OUT="$ROOT/build/apk"
rm -rf "$OUT"; mkdir -p "$OUT/res" "$OUT/gen" "$OUT/classes" "$OUT/dex"

echo "1/6 compile resources"
"$BT/aapt2.exe" compile --dir "$A/res" -o "$OUT/res/res.zip"
echo "2/6 link"
"$BT/aapt2.exe" link -o "$OUT/base.apk" -I "$JAR" --manifest "$A/AndroidManifest.xml" \
  -A "$A/assets" --java "$OUT/gen" --min-sdk-version 29 --target-sdk-version 35 \
  --version-code 2 --version-name 1.1 "$OUT/res/res.zip"
echo "3/6 javac"
javac --release 17 -nowarn -encoding UTF-8 -classpath "$JAR" -d "$OUT/classes" \
  $(find "$A/src" "$OUT/gen" -name "*.java")
echo "4/6 dex"
"$BT/d8.bat" --release --min-api 29 --lib "$JAR" --output "$OUT/dex" $(find "$OUT/classes" -name "*.class")
echo "5/6 package"
cp "$OUT/base.apk" "$OUT/unsigned.apk"
(cd "$OUT/dex" && "$JAVA_HOME/bin/jar.exe" uf "$OUT/unsigned.apk" classes.dex)
"$BT/zipalign.exe" -f -p 4 "$OUT/unsigned.apk" "$OUT/aligned.apk"
echo "6/6 sign"
KS="$ROOT/tools/sendmaster-debug.keystore"
[ -f "$KS" ] || keytool -genkeypair -keystore "$KS" -storepass sendmasterdebug -keypass sendmasterdebug -alias sks \
  -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Send Master" >/dev/null 2>&1
"$BT/apksigner.bat" sign --ks "$KS" --ks-pass pass:sendmasterdebug --key-pass pass:sendmasterdebug --ks-key-alias sks \
  --v1-signing-enabled true --v2-signing-enabled true --v3-signing-enabled true \
  --out "$ROOT/SendMaster.apk" "$OUT/aligned.apk"
"$BT/apksigner.bat" verify --verbose "$ROOT/SendMaster.apk" && echo "APK OK -> $ROOT/SendMaster.apk"
