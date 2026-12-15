#!/bin/zsh
set -eu
cd "${0:A:h}"
test_dir=$(mktemp -d)
trap 'find "$test_dir" -depth -delete' EXIT
python3 make_smoke.py smoke.js "$test_dir/smoke.js"
EDUBA_NATIVE_SMOKE="$test_dir/smoke.js" EDUBA_NATIVE_TEST_DATA="$test_dir/store" \
  "${EDUBA_NATIVE_TEST_BINARY:-Eduba Ebook Reader.app/Contents/MacOS/EdubaNativeThemed}"
EDUBA_NATIVE_SMOKE="$PWD/resume.js" EDUBA_NATIVE_TEST_DATA="$test_dir/store" \
  "${EDUBA_NATIVE_TEST_BINARY:-Eduba Ebook Reader.app/Contents/MacOS/EdubaNativeThemed}"
