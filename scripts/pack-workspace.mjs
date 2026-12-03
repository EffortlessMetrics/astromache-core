import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { join, relative, sep } from "node:path";

export function packWorkspace(producer, destination) {
  const cwd = join(producer, "packages/astromache");
  const cache = join(producer, ".qualification");
  mkdirSync(cache, { recursive: true });
  const staging = mkdtempSync(join(cache, "pack-"));
  try {
    // Bun 1.4.3 on Windows cannot reliably write directly to a Unicode temp path
    // on another drive. Let Bun pack locally and Node copy the exact bytes.
    const target = relative(cwd, staging).split(sep).join("/");
    execFileSync("bun", ["pm", "pack", "--ignore-scripts", "--destination", target], {
      cwd,
      stdio: "pipe",
    });
    const archives = readdirSync(staging);
    assert.equal(archives.length, 1, "Expected one packed archive");
    const [archive] = archives;
    assert.ok(archive.endsWith(".tgz"), "Expected a tarball");
    copyFileSync(join(staging, archive), join(destination, archive));
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}
