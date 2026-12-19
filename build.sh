#!/bin/zsh
set -eu
cd "${0:A:h}"
destination=${EDUBA_NATIVE_DESTINATION:-}
stage=$(mktemp -d)
trap 'find "$stage" -depth -delete' EXIT
bundle="$stage/Eduba Ebook Reader.app"
mkdir -p "$bundle/Contents/MacOS" "$bundle/Contents/Resources"
cp Info.plist "$bundle/Contents/Info.plist"
native_version=${EDUBA_NATIVE_VERSION:-3.0.4}
if ! [[ "$native_version" =~ '^[0-9]+\.[0-9]+\.[0-9]+$' ]]; then
  print -u2 'EDUBA_NATIVE_VERSION must be a stable three-part version'; exit 1
fi
/usr/libexec/PlistBuddy -c "Add :CFBundleShortVersionString string $native_version" "$bundle/Contents/Info.plist"
/usr/libexec/PlistBuddy -c "Add :CFBundleVersion string $native_version" "$bundle/Contents/Info.plist"
if (( ${native_version%%.*} >= 3 )); then
  /usr/libexec/PlistBuddy -c "Set :CFBundleIdentifier local.eduba.ebookreader" "$bundle/Contents/Info.plist"
  /usr/libexec/PlistBuddy -c "Set :CFBundleName Eduba Ebook Reader" "$bundle/Contents/Info.plist"
  /usr/libexec/PlistBuddy -c "Add :CFBundleDisplayName string Eduba Ebook Reader" "$bundle/Contents/Info.plist"
fi
cp SelectedBookshelfIcon.icns "$bundle/Contents/Resources/App.icns"
cp Bridge.js PrintPagination.js "$bundle/Contents/Resources/"
upstream="$PWD/./shared"
ditto "$upstream/src" "$stage/src"
cp "$upstream/"{package.json,vite.config.ts,index.html,print.html,tsconfig.json} "$stage/"
node -e 'const fs=require("node:fs"); const p=process.argv[1]; const data=JSON.parse(fs.readFileSync(p,"utf8")); data.version=process.argv[2]; fs.writeFileSync(p,JSON.stringify(data));' "$stage/package.json" "$native_version"
ln -s "$upstream/node_modules" "$stage/node_modules"
cp native-selection.ts native-next-spread.ts native-reader-controls.tsx "$stage/src/renderer/"
cp native-epub-layout.mjs "$stage/"
sips -s format png -Z 144 SelectedBookshelfIcon.icns --out "$stage/src/renderer/native-brand.png" >/dev/null
python3 build-renderer.py "$stage"
(cd "$stage" && ./node_modules/.bin/tsc --noEmit --noUnusedLocals --noUnusedParameters)
(cd "$stage" && ./node_modules/.bin/vite build)
ditto "$stage/dist" "$bundle/Contents/Resources/Renderer"
/bin/zsh runtime/bundle.sh "$bundle" "$stage"
npm ci --prefix runtime --no-audit --no-fund --ignore-scripts
node build-host.mjs "$bundle/Contents/Resources/Host.cjs"
./shared/node_modules/.bin/esbuild ./shared/src/renderer/print.ts --bundle \
  --platform=browser --format=iife --outfile="$bundle/Contents/Resources/PrintRenderer.js"
swiftc -O -target "$(uname -m)-apple-macos14.0" Native.swift NativeUpdates.swift -o "$bundle/Contents/MacOS/EdubaNativeThemed"
/bin/zsh QuickLook/build.sh "$bundle"
codesign -fs - "$bundle"
codesign --verify --deep --strict "$bundle"
if [[ -z "$destination" ]]; then
  # Archive the build so Finder cannot discover a second installed app.
  ditto -c -k --keepParent "$bundle" "$stage/Eduba-build.zip"
  mv -f "$stage/Eduba-build.zip" "$PWD/Eduba-build.zip"
  exit
fi
# Replace only the generated preview, after the staged app passes verification.
previous="$stage/Previous.app"
if [[ -e "$destination" ]]; then mv "$destination" "$previous"; fi
if ! mv "$bundle" "$destination"; then
  if [[ -e "$previous" ]]; then mv "$previous" "$destination"; fi
  exit 1
fi
