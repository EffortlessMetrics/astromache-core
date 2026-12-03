import { fileURLToPath } from "node:url";
import { join, sep } from "node:path";
import { createHash } from "node:crypto";
import { readdir, lstat, stat, mkdir, readFile, writeFile, unlink } from "node:fs/promises";
import * as offline from "@effortlessmetrics/astro-offline/integration";

async function directoryNames(directory) {
  try {
    return await readdir(directory);
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
}

function collision(receiptFile) {
  return new Error(
    `astromache/static-offline receiptFile collision at "${receiptFile}"; existing output must be an unlinked receipt paired with its generated worker.`,
  );
}

function isGeneratedWorker(worker) {
  return (
    worker.startsWith("/*! @effortlessmetrics/astro-offline owner code - MIT alternative\n") &&
    worker.includes("\nOfflineRuntime.installWorker(")
  );
}

function sha256(contents) {
  return createHash("sha256").update(contents).digest("hex");
}

function isGeneratedReceipt(receipt, worker) {
  if (!isGeneratedWorker(worker)) return false;
  const diagnostics = worker.match(
    /^const REVISION=("[0-9a-f]{20}");const PREFIX=("(?:[^"\\\r\n]|\\.)*");const CACHE=PREFIX\+REVISION;const URLS=(\[[^\r\n]*\]);const DIGESTS=(\{[^\r\n]*\});$/m,
  );
  if (!diagnostics) return false;
  let parsed;
  try {
    parsed = diagnostics.slice(1).map((value) => JSON.parse(value));
  } catch {
    return false;
  }
  const [revision, prefix, urls, digests] = parsed;
  return (
    receipt !== null &&
    typeof receipt === "object" &&
    receipt.revision === revision &&
    /^[a-zA-Z0-9][a-zA-Z0-9_-]*-$/.test(prefix) &&
    Array.isArray(urls) &&
    urls.every((url) => typeof url === "string") &&
    new Set(urls).size === urls.length &&
    JSON.stringify(receipt.urls) === JSON.stringify(urls) &&
    JSON.stringify(Object.keys(digests)) === JSON.stringify(urls) &&
    Object.values(digests).every((digest) => /^[0-9a-f]{64}$/.test(digest)) &&
    receipt.resources === urls.length &&
    receipt.files === urls.length &&
    Number.isSafeInteger(receipt.bytes) &&
    receipt.bytes >= 0 &&
    Number.isSafeInteger(receipt.largestHtmlBytes) &&
    receipt.largestHtmlBytes >= 0 &&
    receipt.largestHtmlBytes <= receipt.bytes &&
    (!Object.hasOwn(receipt, "astromache") ||
      receipt.astromache?.workerSha256 === sha256(worker)) &&
    receipt.workbox === "7.4.1"
  );
}

function retainedArtifact(name) {
  return new Error(
    `astromache/static-offline receiptFile collision with retained generated output "${name}"; changing workerFile or receiptFile requires a clean output directory.`,
  );
}

async function retainedContents(root, name) {
  const path = join(root, name);
  try {
    const entry = await lstat(path);
    if (!entry.isFile() && !entry.isSymbolicLink()) return;
    if (entry.isSymbolicLink() && !(await stat(path)).isFile()) return;
    return await readFile(path, "utf8");
  } catch (error) {
    if (["ENOENT", "EISDIR", "EACCES", "EPERM", "ELOOP"].includes(error.code)) return;
    throw error;
  }
}

async function assertRetainedPair(root, names, receiptFile, workerFile, hasReceipt) {
  let previousWorker;
  for (const name of names.filter((name) => /\.js$/i.test(name))) {
    const worker = await retainedContents(root, name);
    if (worker === undefined) {
      if (name === workerFile) throw collision(receiptFile);
      continue;
    }
    if (!isGeneratedWorker(worker)) continue;
    if (name !== workerFile || !hasReceipt) throw retainedArtifact(name);
    previousWorker = worker;
  }
  if (!previousWorker) return;
  for (const name of names.filter((name) => /\.json$/i.test(name) && name !== receiptFile)) {
    const contents = await retainedContents(root, name);
    if (contents === undefined) continue;
    let receipt;
    try {
      receipt = JSON.parse(contents);
    } catch {
      continue;
    }
    if (isGeneratedReceipt(receipt, previousWorker)) throw retainedArtifact(name);
  }
}

async function assertReceiptDestination(root, receiptFile, workerFile) {
  const names = await directoryNames(root);
  const matches = names.filter((name) => name.toLowerCase() === receiptFile.toLowerCase());
  const workers = names.filter((name) => name.toLowerCase() === workerFile.toLowerCase());
  if (workers.length > 0) {
    if (workers.length !== 1 || workers[0] !== workerFile) throw collision(receiptFile);
    try {
      const workerStat = await lstat(join(root, workerFile));
      if (!workerStat.isFile() || workerStat.nlink !== 1) throw collision(receiptFile);
    } catch {
      throw collision(receiptFile);
    }
  }
  await assertRetainedPair(root, names, receiptFile, workerFile, matches.length > 0);
  if (matches.length === 0) {
    if (workers.length) {
      throw new Error(
        `astromache/static-offline workerFile collision at "${workerFile}"; this worker has no matching generated receipt.`,
      );
    }
    return;
  }
  if (matches.length !== 1 || matches[0] !== receiptFile) throw collision(receiptFile);
  if (workers.length !== 1 || workers[0] !== workerFile) throw collision(receiptFile);
  try {
    const receiptPath = join(root, receiptFile);
    const workerPath = join(root, workerFile);
    const receiptStat = await lstat(receiptPath);
    if (!receiptStat.isFile() || receiptStat.nlink !== 1) throw collision(receiptFile);
    const receipt = JSON.parse(await readFile(receiptPath, "utf8"));
    if (!isGeneratedReceipt(receipt, await readFile(workerPath, "utf8")))
      throw collision(receiptFile);
    return receipt;
  } catch {
    throw collision(receiptFile);
  }
}

async function entryAt(path) {
  try {
    return await lstat(path);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

async function prepare404Alias(root, retained) {
  const source = join(root, "404.html");
  const sourceEntry = await entryAt(source);
  const claimedDigest = retained?.astromache?.alias404Sha256;
  if (!sourceEntry && !claimedDigest) return {};
  if (sourceEntry && !sourceEntry.isFile())
    throw new Error("astromache/static-offline requires a regular 404.html");
  const directory = join(root, "404");
  const alias = join(directory, "index.html");
  const directoryEntry = await entryAt(directory);
  const conflict = () =>
    new Error(
      'astromache/static-offline collision at "404/index.html"; the alias must be absent, identical, or an unchanged generated copy.',
    );
  const entry = directoryEntry?.isDirectory() ? await entryAt(alias) : undefined;
  if (
    (directoryEntry && !directoryEntry.isDirectory()) ||
    (entry && (!entry.isFile() || entry.nlink !== 1))
  ) {
    if (!sourceEntry) return {};
    throw conflict();
  }

  const previous = entry && (await readFile(alias));
  const digest =
    claimedDigest && previous && sha256(previous) === claimedDigest ? claimedDigest : undefined;
  if (!sourceEntry) return { digest };

  const sourceBytes = await readFile(source);
  // A matching application page can be used as-is, without claiming it on later builds.
  if (previous?.equals(sourceBytes)) return { digest };
  if (previous && !digest) throw conflict();

  if (!directoryEntry) await mkdir(directory);
  await writeFile(alias, sourceBytes, { flag: entry ? "w" : "wx" });
  return {
    digest: sha256(sourceBytes),
    rollback: () => (previous ? writeFile(alias, previous) : unlink(alias)),
  };
}

function resolvePageUrl(path, urls) {
  // An exact public URL wins when another literal filename contains its escapes.
  if (urls.has(path) || typeof path !== "string") return path;
  const encoded = path.split("/").map(encodeURIComponent).join("/");
  return urls.has(encoded) ? encoded : path;
}

async function collectPages(root, excludedPages, fallbackPath) {
  const files = await readdir(root, { recursive: true });
  // Include the 404 alias in the plan before preparing any generated output.
  const alias = join("404", "index.html");
  if (files.includes("404.html") && !files.includes(alias)) files.push(alias);
  const urls = new Map();
  for (const file of files.sort()) {
    if (file !== "index.html" && !file.endsWith(`${sep}index.html`)) continue;
    const segments = file.split(sep).slice(0, -1);
    if (segments.some((name) => name.includes("\\"))) {
      throw new Error(
        "astromache/static-offline cannot create canonical page URLs for directory names containing a literal backslash; rename the directory before building.",
      );
    }
    const url = offline.directoryPageUrl
      ? offline.directoryPageUrl(segments)
      : "/" + [...segments.map(encodeURIComponent), ""].join("/");
    urls.set(url, segments);
  }
  const excluded = new Set(excludedPages.map((path) => resolvePageUrl(path, urls)));
  const fallback = canonicalFallback(fallbackPath, urls);
  const pages = [];
  for (const [url, segments] of urls) {
    if (excluded.has(url)) continue;
    if (offline.directoryPageUrl) {
      pages.push(segments);
      continue;
    }
    const raw = "/" + [...segments, ""].join("/");
    // Earlier peers pass string paths through the browser URL parser, which
    // already escapes spaces and Unicode. Keep those working older builds.
    if (new URL("https://offline.invalid" + raw).pathname !== url) {
      throw new Error(
        `astromache/static-offline requires @effortlessmetrics/astro-offline >=0.1.6 for encoded directory URL "${url}".`,
      );
    }
    pages.push(raw);
  }
  return { pages, navigationFallback: excluded.has(fallback) ? fallbackPath : fallback };
}

function canonicalFallback(path, pages) {
  if (!path) return path;
  // Resolve only an actual generated directory page, never an arbitrary URL.
  const directory = path.endsWith("/index.html")
    ? path.slice(0, -"index.html".length)
    : path.replace(/\/?$/, "/");
  const canonical = resolvePageUrl(directory, pages);
  return pages.has(canonical) ? canonical : path;
}
/** Canonical static directory pages; site-owned redirects must be excluded. */
export default function staticOffline({ excludedPages = [], ...options }) {
  const receiptFile = options.receiptFile ?? "offline-receipt.json";
  const workerFile = options.workerFile ?? "sw.js";
  if (
    !/^[a-zA-Z0-9][a-zA-Z0-9._-]*\.json$/.test(receiptFile) ||
    receiptFile.length > 255 ||
    /^(con|prn|aux|nul|com[1-9]|lpt[1-9])\./i.test(receiptFile)
  ) {
    throw new Error(
      "astromache/static-offline receiptFile must be a portable root .json filename of at most 255 ASCII bytes using letters, digits, dots, underscores or hyphens, starting with a letter or digit; paths, glob characters and reserved device names are unsupported.",
    );
  }
  return {
    name: "astromache-static-offline",
    hooks: {
      "astro:config:done": async ({ config }) => {
        if (config.base !== "/") {
          throw new Error(
            'astromache/static-offline requires base: "/"; subpath deployments are not supported by the canonical directory preset.',
          );
        }
        if (config.build.format !== "directory") {
          throw new Error(
            'astromache/static-offline requires build.format: "directory"; file output cannot supply canonical directory cache URLs.',
          );
        }
        if (config.publicDir) {
          const names = await directoryNames(fileURLToPath(config.publicDir));
          for (const [option, file] of Object.entries({ receiptFile, workerFile })) {
            const asset = names.find((name) => name.toLowerCase() === file.toLowerCase());
            if (asset) {
              throw new Error(
                `astromache/static-offline ${option} collision with public asset "${asset}".`,
              );
            }
          }
        }
      },
      "astro:build:done": async ({ dir }) => {
        const root = fileURLToPath(dir);
        const retained = await assertReceiptDestination(root, receiptFile, workerFile);
        const { pages, navigationFallback } = await collectPages(
          root,
          excludedPages,
          options.worker?.navigationFallback,
        );
        const alias = await prepare404Alias(root, retained);
        try {
          const receipt = await offline.generateOfflineWorker(root, {
            ...options,
            pages,
            globIgnores: [...(options.globIgnores ?? []), "**/*.html", receiptFile],
            worker: {
              ...options.worker,
              navigationFallback,
            },
            receiptFile: undefined,
          });
          receipt.astromache = {
            workerSha256: sha256(await readFile(join(root, workerFile))),
            alias404Sha256: alias.digest,
          };
          await writeFile(join(root, receiptFile), JSON.stringify(receipt, null, 2), {
            flag: retained ? "w" : "wx",
          });
        } catch (error) {
          await alias.rollback?.();
          throw error;
        }
      },
    },
  };
}
