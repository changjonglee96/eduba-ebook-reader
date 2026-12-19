# Source from the native build directory. Only unregister owned test copies.
unregister_test_app() {
  [[ -d "$1" ]] || return 0
  local lsregister=/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister
  "$lsregister" -u "$1" >/dev/null 2>&1 || true
}

cleanup_test_apps() {
  local app
  while IFS= read -r -d '' app; do
    unregister_test_app "$app"
  done < <(find "$1" -type d -name '*.app' -prune -print0)
  find "$1" -depth -delete
}

prepare_test_binary() {
  local stage="$1"
  local app="$stage/Eduba Ebook Reader.app"
  if [[ -n ${EDUBA_NATIVE_TEST_BINARY:-} ]]; then
    ditto "${EDUBA_NATIVE_TEST_BINARY:h:h:h}" "$app" || return
  else
    ditto -x -k "$PWD/Eduba-build.zip" "$stage" || return
  fi
  print -r -- "$app/Contents/MacOS/EdubaNativeThemed"
}
