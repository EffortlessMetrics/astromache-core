import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { writeFile, rm } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { nativeArguments } from "./native-compiler.mjs";

const packed = process.argv[2];
const cwd = resolve(packed ?? ".");
const source = resolve(cwd, packed ? "src" : "packages/astromache/src");

async function rejectNumericTitle(config, file, content) {
  await writeFile(file, content, { flag: "wx" });
  try {
    const result = spawnSync(process.execPath, nativeArguments(cwd, config), {
      cwd,
      encoding: "utf8",
    });
    assert.ifError(result.error);
    const diagnostics = result.stdout + result.stderr;
    assert.equal(result.status, 2, diagnostics);
    const failures = diagnostics.split(/\r?\n/).filter((line) => line.includes("error TS"));
    assert.equal(failures.length, 1, diagnostics);
    assert.ok(failures[0].includes(basename(file)), diagnostics);
    assert.match(failures[0], /TS2322:.*number.*string/);
    console.log(`${config} rejected the numeric title (TS2322).`);
  } finally {
    await rm(file);
  }
}

const metadata = packed ? "astromache/metadata" : "./metadata.js";
await rejectNumericTitle(
  packed ? "tsconfig.nodenext.json" : "tsconfig.json",
  resolve(source, "qualification-invalid.ts"),
  `import type { PublicationMetadata } from "${metadata}";\nexport const title: PublicationMetadata["title"] = 42;\n`,
);

const document = packed ? "astromache/document" : "./Document.astro";
await rejectNumericTitle(
  "tsconfig.native.json",
  resolve(source, packed ? "pages/qualification-invalid.astro" : "qualification-invalid.astro"),
  `---\nimport Document from "${document}";\n---\n<Document title={42} description="Invalid native contract probe" canonical={new URL("https://example.test/")} language="en" />\n`,
);
