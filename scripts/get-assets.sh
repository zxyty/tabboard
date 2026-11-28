#!/bin/sh
# Fetch the 3D scene's photo-scanned assets into out/assets/ (all CC0, from Poly Haven, https://polyhaven.com):
#   rogland_clear_night_2k.hdr          night-sky HDR panorama (sky, horizon and the scene's ambient light)
#   brown_mud_leaves_01_{diff,nor_gl,rough}_2k.jpg   field soil
#   dirt_{diff,nor_gl,rough}_2k.jpg                  bed soil
# Not kept in the repository. The page works without them (it falls back to drawn textures).
set -eu
HERE=$(cd "$(dirname "$0")/.." && pwd)
OUT=${ASSET_DIR:-$HERE/out/assets}
mkdir -p "$OUT"
cd "$OUT"
BASE=https://dl.polyhaven.org/file/ph-assets
get() { [ -s "$2" ] || curl -fsSL --retry 3 -A tabboard-get-assets -o "$2" "$1"; }
get "$BASE/HDRIs/hdr/2k/rogland_clear_night_2k.hdr" rogland_clear_night_2k.hdr
for t in brown_mud_leaves_01 dirt; do
  for m in diff nor_gl rough; do get "$BASE/Textures/jpg/2k/$t/${t}_${m}_2k.jpg" "${t}_${m}_2k.jpg"; done
done
ls -la "$OUT"
