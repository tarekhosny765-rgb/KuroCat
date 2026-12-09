#!/bin/bash
set -e
cd /home/claude/work/android/web
/home/claude/work/harness/node_modules/.bin/esbuild pet.ts --bundle --minify --format=iife --target=chrome90 --loader:.mp3=dataurl --outfile=out/pet.js --log-level=warning
python3 - <<'PY'
import json
s=json.load(open('/home/claude/work/v3/baby-croc.json',encoding='utf-8'))['sprite2d']
spec='window.SPEC='+json.dumps(s,separators=(',',':'))+';'
open('out/spec.js','w').write(spec)
v=int(s['life']['version'])
open('out/version.txt','w').write(str(v))
open('out/folder.txt','w').write(s['life'].get('updateFolder',''))
# the same pet as one file, for the Drive folder (auto-update): mazen-android-<v>.js
pet=open('out/pet.js',encoding='utf-8').read()
import os
os.makedirs('../updates',exist_ok=True)
open(f'../updates/mazen-android-{v}.js','w',encoding='utf-8').write(f'/*mazen-update:{v}*/\n'+spec+'\n'+pet+'\n/*mazen-end*/\n')
PY
cp out/spec.js out/pet.js out/version.txt out/folder.txt ../proj/app/src/main/assets/
cd ../proj
export ANDROID_HOME=/opt/android-sdk BABY_KS_PASS=$(cat ../ks_pass.txt)
gradle assembleRelease --no-daemon -q --max-workers=2 2>&1 | grep -v "JAVA_TOOL_OPTIONS\|_JAVA_OPTIONS" || true
ls -la app/build/outputs/apk/release/app-release.apk
