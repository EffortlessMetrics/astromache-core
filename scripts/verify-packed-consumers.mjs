import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { tmpdir } from "node:os";
import { packWorkspace } from "./pack-workspace.mjs";
import { verifyPackedPortfolioBrowser } from "./verify-packed-portfolio-browser.mjs";
import { verifyNavigationPrefetchBrowser } from "./verify-navigation-prefetch.mjs";
import { verifyProfileBrowser } from "./verify-profile-browser.mjs";
import { verifySearchBrowser } from "./verify-search-browser.mjs";

// Windows hosted tmpdir can use a DOS alias (RUNNER~1). Astro/Vite CSS module
// identities must use the same canonical path as the files they resolve.
const root = await realpath(
  await mkdtemp(
    join(
      process.env.ASTROMACHE_QUALIFICATION_ROOT ?? process.env.RUNNER_TEMP ?? tmpdir(),
      "astromache-qualification-",
    ),
  ),
);
await mkdir(root, { recursive: true });
const run = await mkdtemp(join(root, "packed-"));
packWorkspace(resolve("."), run);
const archive = (await readdir(run)).find((file) => file.endsWith(".tgz"));
assert.ok(archive);
const tarball = join(run, archive);
const entries = execFileSync("tar", ["-tzf", tarball], { encoding: "utf8" })
  .trim()
  .split(/\r?\n/)
  .filter((entry) => !entry.endsWith("/"));
const expected = [
  "CHANGELOG.md",
  "STATIC-PUBLICATION.md",
  "ARTICLE-SHARING-CARDS.md",
  "LICENSE",
  "LICENSE-MIT",
  "LICENSE-APACHE",
  "README.md",
  "package.json",
  "fonts/OFL.txt",
  "fonts/provenance.json",
  "fonts/IBMPlexSans-Regular.woff2",
  "fonts/IBMPlexMono-Regular.woff2",
  "src/fonts.css",
  "src/Portfolio.astro",
  "src/PortfolioLightbox.astro",
  "src/Document.astro",
  "src/metadata.ts",
  "src/navigation.ts",
  "src/static-offline.mjs",
  "src/static-offline.d.ts",
  "src/Publication.astro",
  "src/Profile.astro",
  "src/Directory.astro",
  "src/LinkGroup.astro",
  "src/ContentSection.astro",
  "src/directory.ts",
  "src/profile.ts",
  "src/Header.astro",
  "src/Footer.astro",
  "src/Article.astro",
  "src/article-types.ts",
  "src/PostList.astro",
  "src/TaxonomySection.astro",
  "src/TagList.astro",
  "src/ReadingProgress.astro",
  "src/FocusMode.astro",
  "src/CopyLink.astro",
  "src/reading-time.ts",
  "src/publication.css",
  "src/search.css",
  "src/search/client.ts",
  "src/search/index-delivery.ts",
  "src/search/index-path.ts",
  "src/search/SearchTrigger.astro",
  "src/search/SearchPage.astro",
  "src/search/SearchRecovery.astro",
  "src/search/surface.ts",
  "src/PublicationHead.astro",
  "src/publishing/discovery.mjs",
  "src/publishing/index.d.ts",
  "src/publishing/index.mjs",
  "src/publishing/metadata.d.mts",
  "src/publishing/metadata.mjs",
  "src/publishing/negotiation.d.ts",
  "src/publishing/negotiation.mjs",
  "src/publishing/notification-ledger.mjs",
  "src/publishing/rendered.mjs",
  "src/publishing/article-card.mjs",
  "src/publishing/article-card.d.mts",
];
assert.deepEqual(
  entries.sort(),
  expected.map((entry) => "package/" + entry).sort(),
  "Packed files must match the reviewed allowlist",
);
const dir = join(run, "neutral");
await mkdir(dir);
await cp("consumers/neutral/src", join(dir, "src"), { recursive: true });
await cp("consumers/neutral/public", join(dir, "public"), { recursive: true });
const manifest = JSON.parse(await readFile("consumers/neutral/package.json", "utf8"));
manifest.dependencies["astromache"] = `file:${tarball}`;
const workspacePackage = JSON.parse(await readFile("package.json", "utf8"));
manifest.devDependencies = {
  "@astrojs/ts-content-mapper": workspacePackage.devDependencies["@astrojs/ts-content-mapper"],
  "@types/node": workspacePackage.devDependencies["@types/node"],
  tsrs: workspacePackage.devDependencies.tsrs,
  "typescript-native": workspacePackage.devDependencies["typescript-native"],
};
manifest.overrides = workspacePackage.overrides;
manifest.trustedDependencies = [];
await writeFile(join(dir, "package.json"), JSON.stringify(manifest, null, 2));
await cp("bunfig.toml", join(dir, "bunfig.toml"));
const nodeNext = JSON.parse(await readFile("tsconfig.json", "utf8"));
nodeNext.include = ["src/**/*.ts"];
await writeFile(join(dir, "tsconfig.nodenext.json"), JSON.stringify(nodeNext, null, 2));
await writeFile(
  join(dir, "src/qualification-metadata.ts"),
  'import type { PublicationMetadata } from "astromache/metadata";\nexport const title: PublicationMetadata["title"] = "Consumer";\n',
);
const native = JSON.parse(await readFile("tsconfig.native.json", "utf8"));
delete native.extends;
native.compilerOptions = {
  ...nodeNext.compilerOptions,
  ...native.compilerOptions,
};
native.include = ["src/**/*.astro", "src/**/*.ts"];
await writeFile(join(dir, "tsconfig.native.json"), JSON.stringify(native, null, 2));
execFileSync("bun", ["install", "--ignore-scripts"], { cwd: dir, stdio: "inherit" });
const lock = await readFile(join(dir, "bun.lock"));
await rm(join(dir, "node_modules"), { recursive: true });
execFileSync("bun", ["install", "--frozen-lockfile", "--ignore-scripts"], {
  cwd: dir,
  stdio: "inherit",
});
assert.deepEqual(await readFile(join(dir, "bun.lock")), lock);
const installed = await realpath(join(dir, "node_modules/astromache"));
const installedRelative = relative(await realpath(dir), installed);
assert.ok(
  installedRelative &&
    installedRelative !== ".." &&
    !installedRelative.startsWith(`..${sep}`) &&
    !isAbsolute(installedRelative),
  "Packed consumer must resolve an installed archive inside its own installation",
);
const checkoutRelative = relative(await realpath("."), await realpath(dir));
assert.ok(
  checkoutRelative === ".." ||
    checkoutRelative.startsWith(`..${sep}`) ||
    isAbsolute(checkoutRelative),
  "Packed consumer must be outside the repository",
);
for (const config of ["tsconfig.nodenext.json", "tsconfig.native.json"]) {
  execFileSync(process.execPath, ["scripts/check-compiler.mjs", config, dir], { stdio: "inherit" });
}
execFileSync(process.execPath, ["scripts/verify-native-diagnostics.mjs", dir], {
  stdio: "inherit",
});
execFileSync("bun", ["run", "build"], { cwd: dir, stdio: "inherit" });
const html = await readFile(join(dir, "dist/index.html"));
const workspace = await readFile("consumers/neutral/dist/index.html");
assert.deepEqual(html, workspace, "Packed and workspace outputs must match");
const searchIntegration = await readFile(join(dir, "dist/search-integration/index.html"), "utf8");
assert.match(searchIntegration, /aria-label="Search example content"/);
assert.match(searchIntegration, /\/search-index\/[a-f0-9]{64}\/search-index\.json/);
const gallery = await readFile(join(dir, "dist/portfolio/index.html"), "utf8");
// Styled Astro components hash their compilation paths into scope identifiers.
// Preserve every structure/style/script byte except consistently renaming those
// identifiers; their CSS-to-element associations must still match exactly.
const canonicalScopes = (value) => {
  const scopes = new Map();
  const normalized = value.replace(/data-astro-cid-[a-z0-9]+/g, (scope) => {
    if (!scopes.has(scope)) scopes.set(scope, `data-astro-cid-module${scopes.size}`);
    return scopes.get(scope);
  });
  assert.equal(scopes.size, 2, "Gallery and lightbox each retain a distinct CSS scope");
  return normalized;
};
assert.equal(
  canonicalScopes(gallery),
  canonicalScopes(await readFile("consumers/neutral/dist/portfolio/index.html", "utf8")),
  "Packed portfolio structure, styles and scripts must match after path-derived scope renaming",
);
assert.match(gallery, /data-portfolio-trigger="0"/);
assert.match(gallery, /portfolio-placeholder\.svg/);
assert.doesNotMatch(gallery, /Low Shot|Steven Zimmerman|effortlesssteven\.com|profile\.jpg/);
assert.equal(
  await readFile(join(dir, "dist/portfolio-placeholder.svg"), "utf8"),
  await readFile("consumers/neutral/public/portfolio-placeholder.svg", "utf8"),
);
const receipt = {
  packageSha256: createHash("sha256")
    .update(await readFile(tarball))
    .digest("hex"),
  htmlBytes: html.length,
  htmlSha256: createHash("sha256").update(html).digest("hex"),
  portfolioCanonicalSha256: createHash("sha256").update(canonicalScopes(gallery)).digest("hex"),
};
await verifyPackedPortfolioBrowser(dir);
await verifyProfileBrowser(dir);
await verifySearchBrowser(dir);
await verifyNavigationPrefetchBrowser(join(installed, "src/navigation.ts"));
// Runtime data can violate the statically typed props even in a packed consumer.
await writeFile(
  join(dir, "src/pages/malformed-metadata.astro"),
  `---
import Document from "astromache/document";
const title = JSON.parse('null');
---
<Document title={title} description="Consumer" canonical={new URL("https://example.test/")} language="en" />
`,
);
let malformedBuild;
try {
  execFileSync("bun", ["run", "build"], { cwd: dir, encoding: "utf8", stdio: "pipe" });
} catch (error) {
  malformedBuild = error;
}
assert.ok(malformedBuild, "Malformed runtime metadata must fail the consumer build");
assert.match(
  `${malformedBuild.stdout}\n${malformedBuild.stderr}`,
  /Publication metadata requires a title, description and language/,
  "Packed Document must report the metadata validation error",
);
await writeFile(join(run, "receipt.json"), JSON.stringify(receipt, null, 2));
console.log("Independent packed native consumer receipt", JSON.stringify(receipt));
const delivery = resolve(".qualification/delivery");
await mkdir(delivery, { recursive: true });
await cp(tarball, join(delivery, archive));
const deliveryReceipt = {
  sourceCommit: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
  archive,
  sha256: receipt.packageSha256,
  integrity: `sha512-${createHash("sha512")
    .update(await readFile(tarball))
    .digest("base64")}`,
  bytes: (await readFile(tarball)).length,
};
await writeFile(join(delivery, "receipt.json"), JSON.stringify(deliveryReceipt, null, 2) + "\n");
