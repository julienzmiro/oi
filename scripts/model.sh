#!/bin/bash
set -eu
install_model(){
  local name=$1 rev=$2 hashes=$3
  local folder=".local/models/Xenova/$name"
  mkdir -p "$folder/onnx"
  while read -r hash file; do
    if ! test -f "$folder/$file"; then
      curl -fsSL --retry 2 "https://huggingface.co/Xenova/$name/resolve/$rev/$file" -o "$folder/$file.part"
      echo "$hash  $folder/$file.part" | shasum -a 256 -c -
      mv "$folder/$file.part" "$folder/$file"
    fi
  done < "$hashes"
  (cd "$folder" && shasum -a 256 -c -) < "$hashes"
}
install_model whisper-base.en 95bf40a508535962c6483ead40270b2e32267508 scripts/whisper-base.en.sha256
install_model all-MiniLM-L6-v2 751bff37182d3f1213fa05d7196b954e230abad9 scripts/all-MiniLM-L6-v2.sha256
