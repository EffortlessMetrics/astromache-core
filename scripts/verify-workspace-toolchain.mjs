import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";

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

const astro = require("astro/package.json");
assert.equal(astro.version, "7.4.2");
assert.equal(astro.dependencies.vite, "^8.3.4");
const fromAstro = createRequire(require.resolve("astro/package.json"));
assert.equal(fromAstro("vite").version, "8.3.4");
console.log(
  "Verified Bun 1.4.3, released Astro 7.4.2, Vite 8.3.4 and the TypeScript 6 program API.",
);
