#!/usr/bin/env bash
# Builds the web app and the server and lays them out the way the server
# expects to find itself: server/dist/app.js beside server/web-dist (see
# buildApp.ts) and server/node_modules with production dependencies only,
# installed on this Mac so sharp gets its macOS build.
set -euo pipefail

desktop="$(cd "$(dirname "$0")/.." && pwd)"
repo="$(cd "$desktop/.." && pwd)"
out="$desktop/staging/server"

echo "Building web and server…"
(cd "$repo" && npm run build --workspace apps/web && npm run build --workspace apps/server)

rm -rf "$desktop/staging"
mkdir -p "$out"
cp -R "$repo/apps/server/dist" "$out/dist"
cp -R "$repo/apps/web/dist" "$out/web-dist"

# The same trick as the Dockerfile's prod-deps stage: the workspace root's
# lockfile, but only the server's production dependencies.
deps="$desktop/staging/deps"
mkdir -p "$deps/apps/server"
cp "$repo/package.json" "$repo/package-lock.json" "$deps/"
cp "$repo/apps/server/package.json" "$deps/apps/server/"
(cd "$deps" && ONNXRUNTIME_NODE_INSTALL_CUDA=skip npm ci --omit=dev --workspace apps/server --include-workspace-root=false --no-audit --no-fund)
mv "$deps/node_modules" "$out/node_modules"
# Visual search's onnxruntime carries a binary for six platforms (~200 MB);
# the app only ever runs on Apple Silicon.
ort="$out/node_modules/onnxruntime-node/bin/napi-v3"
if [[ -d "$ort" ]]; then
  find "$ort" -mindepth 2 -maxdepth 2 -type d ! -path "$ort/darwin/arm64" -exec rm -rf {} +
fi
# npm links the workspace into node_modules/@media-server/server -> ../../apps/server,
# which dangles once $deps is gone and makes signing fail. Nothing imports it.
rm -rf "$out/node_modules/@media-server"
cp "$repo/apps/server/package.json" "$out/package.json"
rm -rf "$deps"
echo "Server staged in $out"
