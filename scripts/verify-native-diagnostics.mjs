import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { writeFile, rm } from "node:fs/promises";
import { resolve } from "node:path";
import { nativeArguments } from "./native-compiler.mjs";

const packed = process.argv[2];
const cwd = resolve(packed ?? ".");
const fixture = resolve(
  cwd,
  packed
    ? "src/pages/qualification-invalid.astro"
    : "packages/astromache/src/qualification-invalid.astro",
);
const documentImport = packed ? "astromache/document" : "./Document.astro";
await writeFile(
  fixture,
  `---\nimport Document from "${documentImport}";\n---\n<Document title={42} description="Invalid native contract probe" canonical={new URL("https://example.test/")} language="en" />\n`,
  { flag: "wx" },
);
try {
  const result = spawnSync(process.execPath, nativeArguments(cwd), { cwd, encoding: "utf8" });
  assert.ifError(result.error);
  assert.equal(result.status, 2, "Native compiler must reject invalid Astro props");
  const diagnostics = result.stdout + result.stderr;
  assert.match(diagnostics, /qualification-invalid\.astro.*TS2322/);
  assert.match(diagnostics, /number.*string/);
  assert.equal(
    diagnostics.match(/error TS/g)?.length,
    1,
    "Only the deliberately invalid prop should fail",
  );
  console.log("Native TS7.1 rejects an invalid document contract prop (TS2322).");
} finally {
  await rm(fixture);
}
