#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DEST="$ROOT/public/textures"
BASE="https://phet.solarsystemscope.com/textures/download"
mkdir -p "$DEST"

files=(
  2k_mercury.jpg
  2k_venus_surface.jpg
  2k_earth_daymap.jpg
  2k_mars.jpg
  2k_jupiter.jpg
  2k_saturn.jpg
  2k_uranus.jpg
  2k_neptune.jpg
  2k_moon.jpg
  2k_sun.jpg
)

for file in "${files[@]}"; do
  echo "Downloading $file"
  curl --fail --location --retry 2 "$BASE/$file" --output "$DEST/$file"
done

echo "Textures installed in $DEST"
echo "Solar System Scope (INOVE), based on NASA imagery/elevation data; CC BY 4.0."
