#!/bin/zsh
set -eu
cd "${0:A:h}"
version=3.0.3
name='Eduba Ebook Reader'
app="$PWD/$name.app"
output="$PWD/Eduba-Ebook-Reader-$version-$(uname -m).dmg"
[[ $(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$app/Contents/Info.plist") == "$version" ]]
[[ $(/usr/libexec/PlistBuddy -c 'Print :CFBundleDisplayName' "$app/Contents/Info.plist") == "$name" ]]
codesign --verify --deep --strict --verbose=2 "$app"
stage=$(mktemp -d)
mount="$stage/mount"
attached=0
cleanup() {
  if (( attached )); then hdiutil detach "$mount" -quiet || return; fi
  find "$stage" -depth -delete
}
trap cleanup EXIT
mkdir "$stage/install" "$mount"
ditto "$app" "$stage/install/$name.app"
ln -s /Applications "$stage/install/Applications"
hdiutil create -quiet -volname "$name" -srcfolder "$stage/install" -format UDZO "$stage/installer.dmg"
hdiutil verify -quiet "$stage/installer.dmg"
hdiutil attach -quiet -nobrowse -readonly -mountpoint "$mount" "$stage/installer.dmg"
attached=1
ditto "$mount/$name.app" "$stage/$name.app"
codesign --verify --deep --strict --verbose=2 "$stage/$name.app"
for kind in Preview Thumbnail; do
  plugin="$stage/$name.app/Contents/PlugIns/Eduba$kind.appex"
  codesign --verify --strict "$plugin"
  [[ $(plutil -extract NSExtension.NSExtensionAttributes.QLSupportedContentTypes.0 raw "$plugin/Contents/Info.plist") == org.idpf.epub-container ]]
  [[ $(plutil -extract CFBundleVersion raw "$plugin/Contents/Info.plist") == "$version" ]]
done
[[ -z $(find "$stage/$name.app" -type f \( -iname '*.sqlite' -o -iname '*.sqlite3' -o -iname '*.db' \) -print -quit) ]]
EDUBA_NATIVE_TEST_BINARY="$stage/$name.app/Contents/MacOS/EdubaNativeThemed" zsh smoke.sh
hdiutil detach "$mount" -quiet
attached=0
mv -f "$stage/installer.dmg" "$output"
shasum -a 256 "$output"
