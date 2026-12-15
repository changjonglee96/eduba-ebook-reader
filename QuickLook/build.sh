#!/bin/zsh
set -eu
cd "${0:A:h}"
app="$1"
parent=$(plutil -extract CFBundleIdentifier raw "$app/Contents/Info.plist")
version=$(plutil -extract CFBundleVersion raw "$app/Contents/Info.plist")
for kind in Preview Thumbnail; do
  name="Eduba$kind"
  plugin="$app/Contents/PlugIns/$name.appex"
  mkdir -p "$plugin/Contents/MacOS"
  python3 - "$plugin" "$name" "$parent" "$kind" "$version" <<'PY'
import sys,plistlib
plugin,name,parent,kind,version=sys.argv[1:]
attrs=dict(QLSupportedContentTypes=['org.idpf.epub-container'])
if kind=='Thumbnail': attrs['QLThumbnailMinimumDimension']=0
else: attrs['QLSupportsSearchableItems']=False
with open(plugin+'/Contents/Info.plist','wb') as f:
    plistlib.dump(dict(CFBundleIdentifier=parent+'.'+name,CFBundlePackageType='XPC!',CFBundleExecutable=name,
        CFBundleName=name,CFBundleDisplayName='Eduba EPUB '+kind,CFBundleSupportedPlatforms=['MacOSX'],
        CFBundleVersion=version,CFBundleShortVersionString=version,LSMinimumSystemVersion='14.0',
        NSExtension=dict(NSExtensionPointIdentifier='com.apple.quicklook.'+kind.lower(),
        NSExtensionAttributes=attrs,NSExtensionPrincipalClass=name+'.'+kind)),f)
PY
  swiftc -O -target "$(uname -m)-apple-macos14.0" -application-extension -parse-as-library \
    -module-name "$name" -import-objc-header Archive.h -larchive -Xlinker -e -Xlinker _NSExtensionMain \
    Book.swift "$kind.swift" -o "$plugin/Contents/MacOS/$name"
  codesign -fs - --entitlements Sandbox.plist "$plugin"
done
