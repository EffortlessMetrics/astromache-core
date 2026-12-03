import assert from "node:assert/strict";
import { link, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, sep } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import staticOffline from "../packages/astromache/src/static-offline.mjs";

async function fixture(t, files) {
  const root = await mkdtemp(join(tmpdir(), "offline-ownership-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const [name, body] of Object.entries({
    "index.html": "home",
    "app.css": "body{}",
    ...files,
  })) {
    const path = join(root, name);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, body);
  }
  return root;
}
function build(root, options = {}) {
  return staticOffline({
    cachePrefix: "ownership-",
    globPatterns: ["**/*.css"],
    maxBytes: 10000,
    ...options,
  }).hooks["astro:build:done"]({ dir: pathToFileURL(root + sep) });
}
const read = (root, name) => readFile(join(root, name), "utf8");

for (const worker of ["sw.js", "site-worker.js"]) {
  test(`preserves an unpaired consumer worker at ${worker} before writing a 404 alias`, async (t) => {
    const root = await fixture(t, { [worker]: "application worker", "404.html": "root 404" });
    await assert.rejects(build(root, { workerFile: worker }), /workerFile collision/);
    assert.equal(await read(root, worker), "application worker");
    assert.equal(await read(root, "404.html"), "root 404");
    assert.deepEqual(
      (await readdir(root)).sort(),
      ["404.html", "app.css", "index.html", worker].sort(),
    );
  });
}

test("a distinct authored 404 alias fails before generating either artifact", async (t) => {
  const root = await fixture(t, { "404.html": "root 404", "404/index.html": "standalone page" });
  await assert.rejects(build(root), /collision.*404\/index\.html/);
  assert.equal(await read(root, "404/index.html"), "standalone page");
  assert.equal(await read(root, "404.html"), "root 404");
  await assert.rejects(read(root, "sw.js"), { code: "ENOENT" });
  await assert.rejects(read(root, "offline-receipt.json"), { code: "ENOENT" });
});

for (const excludedPages of [[], ["/404/"]]) {
  test(`an owned 404 refreshes with its source (exclusions ${JSON.stringify(excludedPages)})`, async (t) => {
    const root = await fixture(t, { "404.html": "old root" });
    const options = { excludedPages };
    await build(root, options);
    await writeFile(join(root, "404.html"), "new root");
    await assert.rejects(build(root, { ...options, maxBytes: 1 }), /budget/);
    assert.equal(await read(root, "404/index.html"), "old root");
    await build(root, options);
    assert.equal(await read(root, "404/index.html"), "new root");
    await writeFile(join(root, "404/index.html"), "newly authored alias");
    const worker = await read(root, "sw.js");
    const receipt = await read(root, "offline-receipt.json");
    await assert.rejects(build(root, options), /collision.*404\/index\.html/);
    assert.equal(await read(root, "404/index.html"), "newly authored alias");
    assert.equal(await read(root, "sw.js"), worker);
    assert.equal(await read(root, "offline-receipt.json"), receipt);
  });
}

test("caching or matching an existing 404 page does not grant overwrite permission", async (t) => {
  const root = await fixture(t, { "404/index.html": "existing page" });
  await build(root);
  await writeFile(join(root, "404.html"), "existing page");
  await build(root);
  await writeFile(join(root, "404.html"), "updated source");
  await assert.rejects(build(root), /collision.*404\/index\.html/);
  assert.equal(await read(root, "404/index.html"), "existing page");
});

test("detects a modified generated worker alongside its original receipt", async (t) => {
  const root = await fixture(t, { "404.html": "root 404" });
  await build(root);
  const changed = (await read(root, "sw.js")) + "\n// locally added logic";
  await writeFile(join(root, "sw.js"), changed);
  await writeFile(join(root, "404.html"), "new root");
  await assert.rejects(build(root), /receiptFile collision/);
  assert.equal(await read(root, "sw.js"), changed);
  assert.equal(await read(root, "404/index.html"), "root 404");
});

for (const kind of ["hardlinked file", "symlinked file", "symlinked directory"]) {
  test(
    `preserves a 404 ${kind} and its target`,
    { skip: kind.includes("symlink") && sep !== "/" },
    async (t) => {
      const root = await fixture(t, { "404.html": "root 404" });
      const external = await fixture(t, { "index.html": "keep" });
      if (kind === "symlinked directory") {
        await symlink(external, join(root, "404"), "dir");
      } else {
        await mkdir(join(root, "404"));
        const makeLink = kind === "hardlinked file" ? link : symlink;
        await makeLink(join(external, "index.html"), join(root, "404/index.html"));
      }
      await assert.rejects(build(root), /collision.*404\/index\.html/);
      assert.equal(await read(external, "index.html"), "keep");
      await assert.rejects(read(root, "sw.js"), { code: "ENOENT" });
    },
  );
}
