import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { nativeArguments, nativeVersion } from "./native-compiler.mjs";

const native = process.argv[2] === "native";
assert.ok(
  native || process.argv[2] === "compatibility",
  "Specify native or compatibility compiler authority",
);
const cwd = resolve(process.argv[3] ?? ".");
const args = native
  ? nativeArguments(cwd)
  : [resolve(cwd, "node_modules/typescript/bin/tsc"), "--noEmit", "-p", "tsconfig.json"];
const version = execFileSync(process.execPath, [args[0], "--version"], {
  cwd,
  encoding: "utf8",
}).trim();
assert.equal(version, native ? nativeVersion : "Version 6.0.3");
console.log(`${native ? "Native mapper" : "Compatibility"} compiler: ${version}`);
execFileSync(process.execPath, args, { cwd, stdio: "inherit" });
