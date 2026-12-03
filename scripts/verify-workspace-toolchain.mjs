import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);
const [major, minor] = process.versions.node.split(".").map(Number);
assert.ok(major === 24 && minor >= 19, `Unsupported Node version: ${process.version}`);
assert.equal(execFileSync("bun", ["--version"], { encoding: "utf8" }).trim(), "1.4.3");

// An imported lock can leave Astro on the previous Vite core while vp already
// reports the new one. Check each consumer's actual Node module resolution.
for (const consumer of ["astro", "vite-plus"]) {
  const fromConsumer = createRequire(require.resolve(`${consumer}/package.json`));
  const vite = fromConsumer("vite/package.json");
  assert.equal(vite.name, "@voidzero-dev/vite-plus-core", consumer);
  assert.equal(vite.version, "1.3.0", consumer);
}

const fromAstroCheck = createRequire(require.resolve("@astrojs/check"));
const languageService = fromAstroCheck("typescript");
assert.equal(languageService.version, "6.0.3");
assert.equal(typeof languageService.createProgram, "function");

const astro = dirname(require.resolve("astro/package.json"));
for (const [file, digest] of [
  ["components/Picture.astro", "6449283ec992906962355d8db10d467c5fc1abd02a9445d9767ca6c0d5238a4c"],
  ["types/fonts.d.ts", "2b2398810294247a00131a56b6e98900981f1cea2f48d8e976ae59a77230db81"],
]) {
  assert.equal(
    createHash("sha256")
      .update(readFileSync(join(astro, file)))
      .digest("hex"),
    digest,
    file,
  );
}
console.log("Verified Bun 1.4.3, shared Vite core 1.3.0 and both patched Astro 7.3.5 files.");
