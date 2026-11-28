#!/usr/bin/env bash
# Run from app/ after `flutter create . --org com.locker --project-name locker_app --platforms=android`.
set -e

PKG_DIR=android/app/src/main/kotlin/com/locker/locker_app
MANIFEST=android/app/src/main/AndroidManifest.xml

if [ ! -f "$MANIFEST" ]; then
  echo "ERROR: $MANIFEST not found. Run flutter create first." >&2
  exit 1
fi

echo "[0/5] Removing default flutter create widget test (references MyApp)"
rm -f test/widget_test.dart

echo "[1/3] Copying Kotlin overlay into $PKG_DIR"
rm -f "$PKG_DIR/MainActivity.kt"
mkdir -p android/app/src/main/kotlin
cp -R native-overlay/kotlin/. android/app/src/main/kotlin/

echo "[2/3] Copying device_admin.xml into res/xml"
mkdir -p android/app/src/main/res/xml
cp native-overlay/res/xml/device_admin.xml android/app/src/main/res/xml/device_admin.xml

echo "[minSdk] Forcing minSdk 23 (flutter_secure_storage)"
if [ -f android/app/build.gradle.kts ]; then
  sed -i.bak 's/minSdk = flutter.minSdkVersion/minSdk = 23/' android/app/build.gradle.kts
  rm -f android/app/build.gradle.kts.bak
elif [ -f android/app/build.gradle ]; then
  sed -i.bak 's/minSdkVersion flutter.minSdkVersion/minSdkVersion 23/; s/minSdk flutter.minSdkVersion/minSdk 23/' android/app/build.gradle
  rm -f android/app/build.gradle.bak
fi

echo "[3/3] Injecting manifest permissions and receiver"
if grep -q "LockerAdminReceiver" "$MANIFEST"; then
  echo "  manifest already patched, skipping"
else
  python3 - "$MANIFEST" native-overlay/manifest-permissions.xml native-overlay/manifest-receiver.xml <<'PY'
import re, sys
manifest, perms, receiver = sys.argv[1:4]
text = open(manifest).read()
perms_txt = open(perms).read().rstrip("\n")
recv_txt = open(receiver).read().rstrip("\n")
text, n1 = re.subn(r"(<manifest\b[^>]*>)", lambda m: m.group(1) + "\n" + perms_txt, text, count=1)
text, n2 = re.subn(r"(</application>)", lambda m: recv_txt + "\n    " + m.group(1), text, count=1)
if n1 != 1 or n2 != 1:
    sys.exit("manifest injection failed (manifest tag: %d, application close: %d)" % (n1, n2))
open(manifest, "w").write(text)
PY
  echo "  manifest patched"
fi
echo "[cleartext] Allowing cleartext HTTP (debug testing build)"
if grep -q "usesCleartextTraffic" "$MANIFEST"; then
  echo "  cleartext already set, skipping"
else
  python3 - "$MANIFEST" <<'PY'
import re, sys
p = sys.argv[1]
t = open(p).read()
t, n = re.subn(r"<application\b", '<application android:usesCleartextTraffic="true"', t, count=1)
if n != 1:
    sys.exit("could not find <application> tag")
open(p, "w").write(t)
PY
  echo "  cleartext enabled"
fi
echo "Overlay applied."
