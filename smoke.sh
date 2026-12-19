#!/bin/zsh
set -eu
cd "${0:A:h}"
test_dir=$(mktemp -d)
source ./temporary-apps.sh
trap 'cleanup_test_apps "$test_dir"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
test_binary=$(prepare_test_binary "$test_dir")
python3 make_smoke.py smoke.js "$test_dir/smoke.js"
EDUBA_NATIVE_SMOKE="$test_dir/smoke.js" EDUBA_NATIVE_TEST_DATA="$test_dir/store" \
  "$test_binary"
EDUBA_NATIVE_SMOKE="$PWD/resume.js" EDUBA_NATIVE_TEST_DATA="$test_dir/store" \
  "$test_binary"
