import { markdownURL } from "./metadata.mjs";

/** An explicit Markdown preference is required. Ties, wildcards and invalid syntax keep HTML. */
export function prefersMarkdown(accept = "") {
  let malformed = false;
  const entries = accept
    .toLowerCase()
    .split(",")
    .map((item) => {
      const [type, ...params] = item
        .trim()
        .split(";")
        .map((s) => s.trim());
      let q = 1;
      for (const param of params) {
        if (!param.startsWith("q=")) continue;
        if (!/^q=(?:0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/.test(param)) {
          malformed = true;
          return { type, q: 0 };
        }
        q = Number(param.slice(2));
      }
      return { type, q };
    });
  if (malformed) return false;
  const quality = (type) => {
    for (const range of [type, type.split("/")[0] + "/*", "*/*"]) {
      const matches = entries.filter((item) => item.type === range);
      if (matches.length) return Math.min(...matches.map((item) => item.q));
    }
    return 0;
  };
  return (
    entries.some((item) => item.type === "text/markdown") &&
    quality("text/markdown") > quality("text/html")
  );
}

function isAsset(response, url, mediaType) {
  return (
    response.status === 200 &&
    !response.redirected &&
    (!response.url || response.url === url.href) &&
    response.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase() === mediaType
  );
}

function discard(response) {
  response.body?.cancel().catch(() => {});
}

async function ownsAlternate(canonical, alternate, fetchAsset, signal, alternates) {
  if (alternates !== undefined) return alternates.get(canonical.href) === alternate.href;
  const url = new URL("/_meta/astromache-publication.json", canonical);
  const response = await fetchAsset(
    new Request(url, { headers: { accept: "application/json" }, redirect: "manual", signal }),
  );
  if (!isAsset(response, url, "application/json")) {
    discard(response);
    return false;
  }
  const receipt = await response.json();
  return (
    receipt?.schemaVersion === 1 &&
    Array.isArray(receipt.documents) &&
    receipt.documents.some(
      (entry) => entry?.canonical === canonical.href && entry.markdown === alternate.href,
    )
  );
}

/** Optional adapter helper, never installed by the static publishing integration.
 * Pass a static-asset fetcher, NOT a recursive fetch to the public Worker route.
 * Provider quota bypass must be configured outside this function.
 */
export async function negotiateMarkdown(request, fetchAsset, alternates) {
  const original = new URL(request.url);
  if (
    !["http:", "https:"].includes(original.protocol) ||
    !["GET", "HEAD"].includes(request.method) ||
    original.pathname.startsWith("/_markdown/") ||
    request.headers.has("authorization") ||
    request.headers.has("cookie")
  )
    return fetchAsset(request);
  let response;
  if (prefersMarkdown(request.headers.get("accept") ?? "")) {
    const canonical = new URL(original);
    canonical.search = "";
    canonical.hash = "";
    const alternate = markdownURL(canonical);
    const headers = new Headers(request.headers);
    // Probe the full representations. On fallback the original validators and range still apply.
    const conditions = ["if-none-match", "if-modified-since", "range", "if-range"];
    const conditional = conditions.some((name) => headers.has(name));
    for (const name of conditions) headers.delete(name);
    try {
      const page = await fetchAsset(new Request(request, { headers, redirect: "manual" }));
      if (conditional) discard(page);
      else response = page;
      if (
        isAsset(page, original, "text/html") &&
        (await ownsAlternate(canonical, alternate, fetchAsset, request.signal, alternates))
      ) {
        const target = new URL(original);
        target.pathname = alternate.pathname;
        const markdown = await fetchAsset(
          new Request(target, {
            method: request.method,
            headers,
            redirect: "manual",
            signal: request.signal,
          }),
        );
        if (isAsset(markdown, target, "text/markdown")) {
          if (response) discard(response);
          response = markdown;
        } else discard(markdown);
      }
    } catch {
      /* The public HTML page remains the baseline when negotiation is unavailable. */
    }
  }
  response ??= await fetchAsset(request);
  if (response.status === 0) return response;
  const headers = new Headers(response.headers);
  const vary = new Set(
    (headers.get("vary") ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  );
  if (!vary.has("*") && ![...vary].some((s) => s.toLowerCase() === "accept")) vary.add("Accept");
  headers.set("vary", [...vary].join(", "));
  // Host-specific variant caching is not presumed. Direct asset URLs remain cacheable.
  headers.set("cache-control", "private, no-store");
  return new Response(request.method === "HEAD" ? null : response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
