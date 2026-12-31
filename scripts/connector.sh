set -eu
test "$(uname -sm)" = "Darwin arm64" || { echo "Requires Apple Silicon macOS" >&2; exit 1; }
mkdir -p release
stage=$(mktemp -d release/.connector.XXXXXX)
trap 'rm -rf "$stage"' EXIT
cp mac/connector.swift "$stage/main.swift"
node scripts/provider-models.mjs > "$stage/models.swift"
# Without a target the program only runs on the macOS it was built on or later.
swiftc -O -target arm64-apple-macos13.0 -module-cache-path "${SWIFT_MODULE_CACHE_PATH:-$stage/cache}" "$stage/main.swift" mac/live.swift mac/mcp.swift mac/delivery.swift mac/credentials.swift mac/provider.swift mac/transport.swift "$stage/models.swift" -o "$stage/oi"
codesign --force --sign - "$stage/oi"
codesign --verify --strict "$stage/oi"
"$stage/oi" --help
mv -f "$stage/oi" release/oi
