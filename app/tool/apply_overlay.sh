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
cp -R native-overlay/res/mipmap-* android/app/src/main/res/

echo "[minSdk] Forcing minSdk 23 (flutter_secure_storage)"
if [ -f android/app/build.gradle.kts ]; then
  sed -i.bak 's/minSdk = flutter.minSdkVersion/minSdk = 23/' android/app/build.gradle.kts
  rm -f android/app/build.gradle.kts.bak
elif [ -f android/app/build.gradle ]; then
  sed -i.bak 's/minSdkVersion flutter.minSdkVersion/minSdkVersion 23/; s/minSdk flutter.minSdkVersion/minSdk 23/' android/app/build.gradle
  rm -f android/app/build.gradle.bak
fi

echo "[compileSdk] Forcing compileSdk 37 (permission_handler_android)"
if [ -f android/app/build.gradle.kts ]; then
  sed -i.bak 's/compileSdk = flutter.compileSdkVersion/compileSdk = 37/' android/app/build.gradle.kts
  rm -f android/app/build.gradle.kts.bak
elif [ -f android/app/build.gradle ]; then
  sed -i.bak 's/compileSdkVersion flutter.compileSdkVersion/compileSdkVersion 37/; s/compileSdk flutter.compileSdkVersion/compileSdk 37/' android/app/build.gradle
  rm -f android/app/build.gradle.bak
fi

echo "[3/3] Injecting manifest permissions and receiver"
# Permissions are merged one by one, so permissions added to the overlay later
# also reach an android/ folder that was patched by an earlier run.
python3 - "$MANIFEST" native-overlay/manifest-permissions.xml <<'PY'
import re, sys
manifest, perms = sys.argv[1:3]
text = open(manifest).read()
missing = [l for l in open(perms).read().splitlines()
           if (m := re.search(r'android:name="([^"]+)"', l)) and f'android:name="{m.group(1)}"' not in text]
if missing:
    text, n = re.subn(r"(<manifest\b[^>]*>)", lambda m: m.group(1) + "\n" + "\n".join(missing), text, count=1)
    if n != 1:
        sys.exit("manifest injection failed: no <manifest> tag")
    open(manifest, "w").write(text)
print("  permissions added: %d" % len(missing))
PY
if grep -q "LockerAdminReceiver" "$MANIFEST"; then
  echo "  receiver already present, skipping"
else
  python3 - "$MANIFEST" native-overlay/manifest-receiver.xml <<'PY'
import re, sys
manifest, receiver = sys.argv[1:3]
text = open(manifest).read()
recv_txt = open(receiver).read().rstrip("\n")
text, n = re.subn(r"(</application>)", lambda m: recv_txt + "\n    " + m.group(1), text, count=1)
if n != 1:
    sys.exit("manifest injection failed: no </application>")
open(manifest, "w").write(text)
PY
  echo "  receiver added"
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
echo "[release] Turning off code shrinking (R8 fails on the device-admin code)"
if [ -f android/app/build.gradle.kts ] && ! grep -q isMinifyEnabled android/app/build.gradle.kts; then
  python3 - android/app/build.gradle.kts <<'PY'
import re, sys
p = sys.argv[1]
t, n = re.subn(r'( *)signingConfig = signingConfigs.getByName\("debug"\)\n',
               lambda m: m.group(0) + m.group(1) + "isMinifyEnabled = false\n" + m.group(1) + "isShrinkResources = false\n",
               open(p).read(), count=1)
if n != 1:
    sys.exit("could not find the release signingConfig")
open(p, "w").write(t)
PY
fi
echo "[tracker] Adding the Safety Tracker flavor"
mkdir -p android/app/src/tracker
cp -R native-overlay/tracker/. android/app/src/tracker/
if ! grep -q 'create("tracker")' android/app/build.gradle.kts; then
  python3 - android/app/build.gradle.kts native-overlay/flavors.gradle.kts <<'PY'
import sys
p, f = sys.argv[1:3]
t = open(p).read()
if t.count("    buildTypes {") != 1:
    sys.exit("could not find buildTypes in build.gradle.kts")
open(p, "w").write(t.replace("    buildTypes {", open(f).read() + "\n    buildTypes {"))
PY
fi
echo "Overlay applied."
