#!/bin/bash
# The connector for a GitHub release, and the Homebrew formula that installs it.
# Built from the committed files in an empty folder, like the extension.
set -eu
test -z "$(git status --porcelain)" || { echo "Commit or stash your changes first." >&2; exit 1; }
root=$PWD
version=$(sed -n 's/^let version = "\(.*\)"$/\1/p' mac/connector.swift)
name="oi-connector-$version-arm64.tar.gz"
# A released file never changes: the formula names its checksum.
test ! -e "$root/release/$name" || { echo "release/$name exists. Raise the version in mac/connector.swift, or delete the file if it was never released." >&2; exit 1; }
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
git archive HEAD | tar -x -C "$stage"
(cd "$stage" && bash scripts/connector.sh)
mkdir -p "$root/release" "$stage/package"
cp "$stage/release/oi" "$stage/LICENSE" "$stage/NOTICE" "$stage/package/"
tar -czf "$stage/$name" -C "$stage/package" oi LICENSE NOTICE
sum=$(shasum -a 256 "$stage/$name" | cut -d' ' -f1)
sed -e "s/@VERSION@/$version/g" -e "s/@SHA256@/$sum/" "$stage/scripts/oi.rb.in" > "$root/release/oi.rb"
mv "$stage/$name" "$root/release/$name"
echo "release/$name"
echo "release/oi.rb"
