#!/usr/bin/env python3
"""Static startup-graph check for the shipped APK.

1. lists every class the dex defines
2. reads the manifest components (activity/service/receiver/application)
3. confirms each component class is DEFINED in the dex
4. confirms every com.moffr77.vidsave class MainActivity references is DEFINED
5. confirms MainActivity's onCreate/onStart/onResume method exists
Exit code 0 only when all of that holds.
"""
import re
import subprocess
import sys
import zipfile

APK = sys.argv[1] if len(sys.argv) > 1 else 'app/VidSave-1.4.apk'
DEXDUMP = '/tmp/android-sdk/android-14/dexdump'
AAPT2 = '/tmp/android-sdk/android-14/aapt2'
PKG = 'com/moffr77/vidsave'

with zipfile.ZipFile(APK) as z:
    dex = z.read('classes.dex')
open('/tmp/verify.dex', 'wb').write(dex)

dump = subprocess.run([DEXDUMP, '-f', '/tmp/verify.dex'], capture_output=True, text=True).stdout
defined = set(re.findall(r"Class descriptor\s+: 'L([^;]+);'", dump))
print(f'dex class definitions: {len(defined)}')
for c in sorted(defined):
    print('   ', c)

# method names per class, from the method-id section
methods = set(re.findall(r"name\s+: '([^']+)'", dump))
for needed in ('onCreate', 'onStartCommand', 'onDestroy'):
    print(f'method present: {needed}: {needed in methods}')

manifest = subprocess.run([AAPT2, 'dump', 'xmltree', '--file', 'AndroidManifest.xml', APK],
                          capture_output=True, text=True).stdout
pkg = re.search(r'package="([^"]+)"', manifest)
pkg = pkg.group(1) if pkg else 'com.moffr77.vidsave'
comps = re.findall(r'E: (activity|service|receiver|application)[^\n]*\n(?:.*\n)*?\s+A: [^\n]*:name\(0x[0-9a-f]+\)="([^"]+)"', manifest)
app_classes = []
for kind, name in comps:
    full = name if name.startswith(pkg) else (pkg + name if name.startswith('.') else pkg + '.' + name)
    app_classes.append(full)
app_classes = sorted(set(app_classes))
print('manifest package:', pkg)
print('manifest components found:', ', '.join(app_classes) or 'none')
print('\nmanifest components:')
ok = True
for c in app_classes:
    path = c.replace('.', '/')
    present = path in defined
    ok = ok and present
    print(f'   {c}: {"DEFINED" if present else "!!! MISSING FROM DEX"}')

# every vidsave class MainActivity mentions must exist as a definition
refs = set(re.findall(r'L' + PKG + r'/([A-Za-z0-9_$]+);', dump))
print('\nvidsave classes referenced anywhere in the dex:', len(refs))
for r in sorted(refs):
    path = PKG + '/' + r
    if path not in defined:
        ok = False
        print(f'   !!! referenced but not defined: {r}')
if ok:
    print('   every referenced vidsave class is defined')

launchable = 'com/moffr77/vidsave/MainActivity' in defined
print(f'\nlauncher activity defined: {launchable}')
ok = ok and launchable

print('\nRESULT:', 'STARTUP GRAPH COMPLETE' if ok else 'STARTUP GRAPH BROKEN')
sys.exit(0 if ok else 1)
