// Draws the toolbar icons from the logo tiles in design/logo. Run it after a
// tile changes and commit the pictures: node scripts/icons.mjs
import sharp from "sharp";

// The toolbar shows 16 to 48 px. Chrome's extension pages also show 128.
for (const [tile, name, sizes] of [
  ["oi-icon-tile", "oi", [16, 32, 48, 128]],
  ["oi-icon-tile-recording", "oi-recording", [16, 32, 48]],
])
  for (const size of sizes)
    await sharp("design/logo/" + tile + ".svg", { density: (72 * size) / 16 })
      .resize(size, size)
      .png({ compressionLevel: 9 })
      .toFile("extension/icons/" + name + "-" + size + ".png");
