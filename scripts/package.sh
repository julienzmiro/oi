#!/bin/bash
# The ZIP to upload to the Chrome Web Store. It is built from the committed
# files in an empty folder, so nothing left in dist/ can end up in it.
set -eu
test -z "$(git status --porcelain)" || { echo "Commit or stash your changes first." >&2; exit 1; }
test -d .local/models/Xenova/whisper-base.en || { echo "Run npm run model first." >&2; exit 1; }
root=$PWD
version=$(node -p 'JSON.parse(require("node:fs").readFileSync("extension/manifest.json", "utf8")).version')
zip="$root/release/oi-extension-$version.zip"
# The store refuses a version it already has.
test ! -e "$zip" || { echo "$zip exists. Raise the version in extension/manifest.json, or delete the ZIP if it was never uploaded." >&2; exit 1; }
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
git archive HEAD | tar -x -C "$stage"
ln -s "$root/node_modules" "$stage/node_modules"
mkdir -p "$stage/.local" "$root/release"
cp -R .local/models "$stage/.local/models"
cd "$stage"
mkdir -p dist
bash scripts/build.sh
cd dist
zip -qrX "$stage/oi.zip" .
mv "$stage/oi.zip" "$zip"
echo "$zip"
