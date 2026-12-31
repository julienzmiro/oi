set -eu
tsc -p tsconfig.shared.json
if [ "${1:-}" = "--tools" ]; then
  tsc -p tsconfig.tests.json
  tsc -p tsconfig.experiments.json
fi
tsc -p tsconfig.extension.json
# Remove only outputs left by the old all-in-one compiler.
for name in endpoint server launcher mcp core delivery shares macLibrary providers test browser recovery-test workflow-check pricing-test sample benchmark channel channel-test terminal-lab picker badge; do
  rm -f "dist/$name.js"
done
# Sending no longer builds a ZIP.
for name in archive download; do
  rm -f "dist/$name.js"
done
rm -f dist/pricing.html
# The getting-started guide is now a tab of the review page.
rm -f dist/welcome.html dist/welcome.js
cp -R extension/* dist/
# The design system is the one source of the tokens, components and elements.
cp LICENSE NOTICE dist/
cp design/tokens.css design/components.css design/elements.js dist/
if test -d .local/models/Xenova/whisper-base.en; then
  bash scripts/model.sh
  # Package only the pinned files and drop the 8-bit Whisper weights that
  # earlier builds copied.
  for model in whisper-base.en all-MiniLM-L6-v2; do
    while read -r _ file; do
      mkdir -p "$(dirname "dist/models/Xenova/$model/$file")"
      cp ".local/models/Xenova/$model/$file" "dist/models/Xenova/$model/$file"
    done < "scripts/$model.sha256"
  done
  rm -f dist/models/Xenova/whisper-base.en/onnx/*_quantized.onnx
  cp node_modules/@huggingface/transformers/dist/{transformers.min.js,ort-wasm-simd-threaded.jsep.*} dist/
fi
