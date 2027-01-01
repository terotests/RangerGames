#!/bin/bash
# The landscape's build steps side by side in one PNG, like an artist's
# breakdown: each step is `rg shot` with --set step=N (the game reads
# rg.load("step")). Usage, from the repository root:
#   .claude/skills/landscape/strip.sh <game> <out.png> [steps...]    (default 1..9)
# Env: AT (seconds, 0.2), SIZE (WxH dp, the game's own), SCALE (0.667).
set -e
game=$1; out=$2; shift 2
steps=${*:-1 2 3 4 5 6 7 8 9}
tmp=$(mktemp -d)
for s in $steps; do
  target/release/rg shot games "$game" --at "${AT:-0.2}" --set step=$s --set still=true \
    ${SIZE:+--size $SIZE} --out "$tmp/s$s.png" >/dev/null
done
python3 - "$out" "${SCALE:-0.667}" $(for s in $steps; do echo "$tmp/s$s.png"; done) <<'PY'
import sys
from PIL import Image
out, k, files = sys.argv[1], float(sys.argv[2]), sys.argv[3:]
ims = [Image.open(f) for f in files]
w, h = ims[0].size
o = Image.new("RGB", (w * len(ims), h))
for i, im in enumerate(ims): o.paste(im, (w * i, 0))
o.resize((int(o.width * k), int(o.height * k))).save(out)
PY
rm -rf "$tmp"
echo "$out"
