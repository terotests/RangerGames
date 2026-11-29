#!/usr/bin/env bash
# Puts the engine's source dependencies in .deps/ at the revisions this
# repository was built and tested with:
#
#   .deps/Ranger            the Ranger compiler (rgrc, the `ranger` prelude crate)
#                           and lib/evg (EVG, fetched by Ranger's own `npm run deps`)
#   .deps/ComponentEngine   CErXes, the TypeScript/JSX engine (cerxes/)
#   .deps/Ranger3D          the 3D core and the portable core (rg_core, rg_shader
#                           + shaders/, rg_gl, rg_three, rg3d); its own setup puts
#                           RangerThree in .deps/Ranger3D/.deps and links our Ranger
#
# Needs git and node. With RANGER_DIR / COMPONENTENGINE_DIR / RANGER3D_DIR /
# RANGERTHREE_DIR set to existing checkouts it links those instead of cloning
# (for working on several at once: an engine 3D change is made in Ranger3D,
# then R3D_REV below is bumped).
set -euo pipefail
cd "$(dirname "$0")/.."
RANGER_REV=e4e275e9d3d33da249572cca14774011a210c670
CE_REV=c4babe319248ac36ecb910aab9566337a2653051
R3D_REV=d48c97e04d88d8b4993c26f79be5620ce3a150c9
mkdir -p .deps

fetch() { # name url rev
  local dir=".deps/$1"
  if [[ -L "$dir" ]]; then return; fi
  if [[ ! -d "$dir/.git" ]]; then
    git clone --filter=blob:none --no-checkout "$2" "$dir"
  fi
  git -C "$dir" fetch --filter=blob:none origin "$3" 2>/dev/null || git -C "$dir" fetch origin
  git -C "$dir" checkout -q "$3"
}

if [[ -n "${RANGER_DIR:-}" ]]; then ln -sfn "$(cd "$RANGER_DIR" && pwd)" .deps/Ranger; else fetch Ranger https://github.com/terotests/Ranger.git "$RANGER_REV"; fi
if [[ -n "${RANGER3D_DIR:-}" ]]; then ln -sfn "$(cd "$RANGER3D_DIR" && pwd)" .deps/Ranger3D; else fetch Ranger3D https://github.com/terotests/Ranger3D.git "$R3D_REV"; fi
if [[ -n "${COMPONENTENGINE_DIR:-}" ]]; then ln -sfn "$(cd "$COMPONENTENGINE_DIR" && pwd)" .deps/ComponentEngine; else fetch ComponentEngine https://github.com/terotests/ComponentEngine.git "$CE_REV"; fi

# EVG (lib/evg) and the image codecs come with Ranger's deps step
if [[ ! -f .deps/Ranger/lib/evg/EVGElement.rgr ]]; then
  (cd .deps/Ranger && node scripts/deps.mjs)
fi
# Ranger3D's dependencies: our Ranger (one `ranger` crate), RangerThree at its pin
RANGER_DIR="$PWD/.deps/Ranger" bash .deps/Ranger3D/scripts/setup.sh >/dev/null
echo "ready: .deps/Ranger ($(git -C .deps/Ranger rev-parse --short HEAD)), .deps/ComponentEngine ($(git -C .deps/ComponentEngine rev-parse --short HEAD)), .deps/Ranger3D ($(git -C .deps/Ranger3D rev-parse --short HEAD))"
