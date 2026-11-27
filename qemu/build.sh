#!/bin/bash
# Build qemu-system-aarch64 for the browser from ktock/qemu-wasm. Needs Docker with BuildKit (docker-buildx).
# Output: out/qemu/qemu-system-aarch64{,.wasm,.worker.js}
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd); OUT=${OUT:-$HERE/../out}; mkdir -p "$OUT/qemu"
OUT=$(cd "$OUT" && pwd); SRC=$OUT/qemu-wasm; REV=0ef7b4e
if [ ! -d "$SRC" ]; then
  git clone https://github.com/ktock/qemu-wasm "$SRC"
  git -C "$SRC" checkout -q "$REV"
  git -C "$SRC" apply "$HERE/qemu-wasm.patch"
fi
DOCKER_BUILDKIT=1 docker build --progress=plain -t tabboard-qemu-build - < "$SRC/Dockerfile"
docker rm -f tabboard-qemu >/dev/null 2>&1 || true
# the source is mounted writable: meson fetches the dtc subproject into it
docker run --rm -d --name tabboard-qemu -v "$SRC":/qemu/ tabboard-qemu-build
trap 'docker stop -t 3 tabboard-qemu >/dev/null' EXIT
F="-O3 -g -Wno-error=unused-command-line-argument -matomics -mbulk-memory -DNDEBUG -DG_DISABLE_ASSERT -D_GNU_SOURCE -sASYNCIFY=1 -pthread -sPROXY_TO_PTHREAD=1 -sFORCE_FILESYSTEM -sALLOW_TABLE_GROWTH -sTOTAL_MEMORY=2300MB -sWASM_BIGINT -sMALLOC=mimalloc --js-library=/build/node_modules/xterm-pty/emscripten-pty.js -sEXPORT_ES6=1 -sASYNCIFY_IMPORTS=ffi_call_js"
docker exec tabboard-qemu emconfigure /qemu/configure --static --target-list=aarch64-softmmu --cpu=wasm32 --cross-prefix= \
  --without-default-features --enable-system --with-coroutine=fiber --enable-virtfs --extra-cflags="$F" --extra-cxxflags="$F" \
  --extra-ldflags="-sEXPORTED_RUNTIME_METHODS=getTempRet0,setTempRet0,addFunction,removeFunction,TTY,FS"
docker exec tabboard-qemu emmake make -j "$(nproc)" qemu-system-aarch64
for f in qemu-system-aarch64 qemu-system-aarch64.wasm qemu-system-aarch64.worker.js; do docker cp "tabboard-qemu:/build/$f" "$OUT/qemu/"; done
ls -l "$OUT/qemu"
