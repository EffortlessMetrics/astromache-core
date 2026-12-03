import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { nativeArguments, nativeVersion } from "./native-compiler.mjs";

const config = process.argv[2];
assert.ok(["tsconfig.json", "tsconfig.nodenext.json", "tsconfig.native.json"].includes(config));
const cwd = resolve(process.argv[3] ?? ".");
const args = nativeArguments(cwd, config);
const version = execFileSync(process.execPath, [args[0], "--version"], {
  cwd,
  encoding: "utf8",
}).trim();
assert.equal(version, nativeVersion);
console.log(`${config} compiler: ${version}`);
execFileSync(process.execPath, args, { cwd, stdio: "inherit" });
