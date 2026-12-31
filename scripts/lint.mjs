import fs from "node:fs";
import ts from "typescript";
for (const target of ["shared", "extension"]) {
  const { files } = JSON.parse(
    fs.readFileSync("tsconfig." + target + ".json", "utf8"),
  );
  for (const file of files) {
    for (const { fileName: name } of ts.preProcessFile(
      fs.readFileSync(file, "utf8"),
      true,
      true,
    ).importedFiles) {
      if (
        !name.startsWith("./") ||
        !name.endsWith(".js") ||
        !files.includes("src/" + name.slice(2, -3) + ".ts")
      )
        throw Error(file + " imports outside " + target + ": " + name);
    }
  }
}
