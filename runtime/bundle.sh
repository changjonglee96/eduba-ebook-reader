#!/bin/zsh
set -eu
destination=$1
stage=$2
version=22.23.0
case "$(uname -m)" in
  arm64) architecture=arm64; digest=e0f383a215dd3093de6d2c74f87056dc2306a2e09ad494cbffdba28f89046f56 ;;
  x86_64) architecture=x64; digest=dc2ccab261fd70c347e4cc52085d8d226f471ccba1fc2a7252283949b31ca9f9 ;;
  *) print -u2 'Unsupported architecture'; exit 1 ;;
esac
archive="node-v${version}-darwin-${architecture}.tar.gz"
cache="${EDUBA_NODE_CACHE:-$stage}/$archive"
if [[ ! -f "$cache" ]]; then
  curl --proto '=https' --fail --silent --show-error --location "https://nodejs.org/dist/v$version/$archive" -o "$stage/$archive"
  cache="$stage/$archive"
fi
printf '%s  %s\n' "$digest" "$cache" | shasum -a 256 -c
tar -xzf "$cache" -C "$stage" "${archive%.tar.gz}/bin/node" "${archive%.tar.gz}/LICENSE"
install -m 755 "$stage/${archive%.tar.gz}/bin/node" "$destination/Contents/MacOS/EdubaNode"
cp "$stage/${archive%.tar.gz}/LICENSE" "$destination/Contents/Resources/Node-LICENSE"
codesign -fs - "$destination/Contents/MacOS/EdubaNode"
