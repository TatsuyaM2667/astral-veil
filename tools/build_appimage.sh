#!/bin/sh
# Build the Tauri AppImage inside a glibc (Ubuntu 22.04) container.
# The host here is musl (Chimera Linux), where linuxdeploy cannot parse musl's ldd and a musl AppImage
# would only run on musl systems anyway. Output: src-tauri/target-glibc/release/bundle/appimage/
set -e
cd "$(dirname "$0")/.."
npm run build
podman build -t astral-veil-appimage -f tools/appimage.Containerfile tools
# dist/ is built on the host above, so skip beforeBuildCommand (bun) inside the container.
podman run --rm -v "$PWD":/work:Z \
  -e APPIMAGE_EXTRACT_AND_RUN=1 -e NO_STRIP=true \
  -e PATH=/opt/node-v22.12.0-linux-x64/bin:/root/.cargo/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
  -e CARGO_TARGET_DIR=/work/src-tauri/target-glibc \
  astral-veil-appimage tauri build --bundles appimage --config '{"build":{"beforeBuildCommand":""}}'
