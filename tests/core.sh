#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p dist/reports
wasm=dist/sdk/current/web/terra_sdk.wasm
test -r "$wasm"
for driver in tests/js/*_test.js; do
  if [[ $driver == tests/js/terrain_navigation_test.js ]]; then continue; fi
  echo "Checking $driver"
  timeout 200s node "$driver" "$wasm"
done
timeout 180s node tests/js/capture_batch_surface.js "$wasm" dist/reports/geometry.json
timeout 180s node tests/js/terrain_navigation_test.js "$wasm" dist/reports/geometry.json
