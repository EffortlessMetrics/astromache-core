import assert from "node:assert/strict";
import { test } from "node:test";
import {
  publicationHead,
  markdownURL,
  jsonForHTML,
} from "../packages/astromache/src/publishing/metadata.mjs";
import {
  prefersMarkdown,
  negotiateMarkdown,
} from "../packages/astromache/src/publishing/negotiation.mjs";
const input = {
  title: "A <title>",
  description: "Exact words",
  canonical: new URL("https://example.test/notes/a/"),
};

test("metadata preserves authored values and adds no invented identity", () => {
  const m = publicationHead(input);
  assert.equal(m.title, input.title);
  assert.equal(m.description, input.description);
  assert.equal(m.type, "website");
  assert.equal(m.author, undefined);
  assert.equal(m.structured, undefined);
  assert.equal(m.alternate, undefined);
});
test("article metadata and alternate derive from the same canonical", () => {
  const m = publicationHead({
    ...input,
    markdown: true,
    type: "article",
    author: { name: "Editor" },
    published: "2026-01-01T00:00:00Z",
  });
  assert.equal(m.alternate, "https://example.test/_markdown/notes/a.md");
  assert.equal(m.structured.url, input.canonical.href);
  assert.equal(m.structured.author.name, "Editor");
});
for (const canonical of [
  "javascript:alert(1)",
  "https://u:p@example.test/",
  "https://example.test/a?q=1",
  "https://example.test/a?",
  "https://example.test/a#",
  "https://example.test/a?#",
  "/a",
]) {
  test(`reject unsafe canonical ${canonical}`, () => {
    assert.throws(() => publicationHead({ ...input, canonical }));
    assert.throws(() => markdownURL(canonical));
  });
}
test("escaped question and hash characters remain part of the canonical path", () =>
  assert.equal(
    markdownURL("https://example.test/a%3F%23").href,
    "https://example.test/_markdown/a%3F%23.md",
  ));
for (const field of ["title", "description"])
  for (const bad of [null, 3, "", " \n", "hello\u0000"]) {
    test(`reject ${field} ${JSON.stringify(bad)}`, () =>
      assert.throws(() => publicationHead({ ...input, [field]: bad })));
  }
test("dates, image requirements and JSON embedding", () => {
  assert.throws(() => publicationHead({ ...input, published: "not-a-date" }));
  assert.throws(() => publicationHead({ ...input, published: 0 }));
  assert.throws(() => publicationHead({ ...input, published: "2025-02-29" }));
  assert.throws(() =>
    publicationHead({ ...input, published: "2026-01-02", modified: "2026-01-01" }),
  );
  assert.throws(() =>
    publicationHead({
      ...input,
      image: { url: "https://example.test/image.png", alt: "test", width: -1 },
    }),
  );
  assert.equal(JSON.parse(jsonForHTML({ x: "</script>\u2028" })).x, "</script>\u2028");
  assert.ok(!jsonForHTML({ x: "</script>" }).includes("<"));
  assert.equal(
    markdownURL("https://example.test/").href,
    "https://example.test/_markdown/index.md",
  );
});
test("publication timestamps stay at the same instant across timezones", () => {
  const previous = process.env.TZ;
  try {
    for (const TZ of ["UTC", "Pacific/Honolulu", "Asia/Tokyo"]) {
      process.env.TZ = TZ;
      for (const [published, expected] of [
        ["2026-10-02", "2026-10-02T00:00:00.000Z"],
        ["2026-10-02T00:30:00", "2026-10-02T00:30:00.000Z"],
        ["2026-10-02t00:30", "2026-10-02T00:30:00.000Z"],
        ["2026-10-02T00:30:00+09:00", "2026-10-01T15:30:00.000Z"],
        [new Date("2026-10-02T00:30:00-02:00"), "2026-10-02T02:30:00.000Z"],
      ]) {
        const head = publicationHead({
          ...input,
          published,
          modified: published,
          type: "article",
          author: { name: "Editor" },
        });
        assert.equal(head.published, expected);
        assert.equal(head.structured.dateModified, expected);
      }
    }
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
});
for (const [header, expected] of [
  ["", false],
  ["*/*", false],
  ["text/html", false],
  ["text/markdown", true],
  ["text/markdown, text/html", false],
  ["text/markdown;q=0, */*;q=1", false],
  ["text/markdown;q=1,text/html;q=.5", false],
  ["text/markdown;q=0.8,text/html;q=0.2", true],
  ["text/markdown;q=0.5,text/*;q=0.8", false],
  ["text/markdown;q=2", false],
  ["text/markdown;q=NaN", false],
  ["text/markdown;q=0.001,text/html;q=0", true],
])
  test(`Accept ${header}`, () => assert.equal(prefersMarkdown(header), expected));

const canonical = "https://example.test/a/";
const alternate = markdownURL(canonical).href;
const receiptPath = "/_meta/astromache-publication.json";
const documents = [{ canonical, markdown: alternate }];
const index = new Map([[canonical, alternate]]);

test("missing/error/wrong-type Markdown returns honest HTML, not fake Markdown", async () => {
  for (const mode of ["throw", "missing", "html"]) {
    let calls = 0;
    const response = await negotiateMarkdown(
      new Request("https://example.test/a/", { headers: { accept: "text/markdown" } }),
      async (request) => {
        calls++;
        if (new URL(request.url).pathname === receiptPath)
          return Response.json({ schemaVersion: 1, documents });
        if (new URL(request.url).pathname.startsWith("/_markdown/")) {
          if (mode === "throw") throw new Error("unavailable");
          return new Response("not markdown", {
            status: mode === "missing" ? 404 : 200,
            headers: { "content-type": "text/html" },
          });
        }
        return new Response("original HTML", {
          headers: { "content-type": "text/html", vary: "Accept-Encoding" },
        });
      },
    );
    assert.equal(calls, 3);
    assert.equal(await response.text(), "original HTML");
    assert.equal(response.headers.get("content-type"), "text/html");
    assert.equal(response.headers.get("vary"), "Accept-Encoding, Accept");
    assert.equal(response.headers.get("cache-control"), "private, no-store");
  }
});
test("Markdown strips incompatible validators and HEAD has no body", async () => {
  const request = new Request("https://example.test/a/", {
    method: "HEAD",
    headers: { accept: "text/markdown", "if-none-match": "html-etag", range: "bytes=1-2" },
  });
  const calls = [];
  const response = await negotiateMarkdown(
    request,
    async (next) => {
      calls.push(next);
      const type = next.url === canonical ? "text/html" : "text/markdown";
      return new Response(null, { headers: { "content-type": type } });
    },
    index,
  );
  assert.deepEqual(
    calls.map((next) => next.url),
    [canonical, alternate],
  );
  for (const next of calls) {
    assert.equal(next.method, "HEAD");
    assert.equal(next.headers.has("if-none-match"), false);
    assert.equal(next.headers.has("range"), false);
  }
  assert.equal(response.body, null);
  assert.equal(response.headers.get("content-type"), "text/markdown");
});
test("authentication and non-read requests never take a fail-open alternate path", async () => {
  for (const options of [
    { method: "POST" },
    { headers: { authorization: "Bearer test" } },
    { headers: { cookie: "session=test" } },
  ]) {
    const headers = { accept: "text/markdown", ...options.headers };
    const response = await negotiateMarkdown(
      new Request("https://example.test/a", { ...options, headers }),
      async (request) => {
        assert.equal(new URL(request.url).pathname, "/a");
        return new Response("baseline");
      },
    );
    assert.equal(await response.text(), "baseline");
  }
});

test("HTML requests carry the same variant boundary as negotiated Markdown", async () => {
  let count = 0;
  const response = await negotiateMarkdown(
    new Request("https://example.test/a/", { headers: { accept: "text/html" } }),
    async (request) => {
      count++;
      assert.equal(new URL(request.url).pathname, "/a/");
      return new Response("HTML", {
        headers: { "content-type": "text/html", "cache-control": "public, max-age=3600" },
      });
    },
  );
  assert.equal(count, 1);
  assert.equal(response.headers.get("vary"), "Accept");
  assert.equal(response.headers.get("cache-control"), "private, no-store");
});

test("negotiation preserves the request origin for double-slash paths", async () => {
  for (const path of ["//other.host/a", "///other.host/a"]) {
    const requests = [];
    const owner = "https://example.test" + path;
    const response = await negotiateMarkdown(
      new Request("https://example.test" + path + "?lang=en", {
        headers: { accept: "text/markdown", "x-fixture": "preserved" },
      }),
      async (request) => {
        requests.push(request);
        if (new URL(request.url).pathname === path)
          return new Response("HTML", { headers: { "content-type": "text/html" } });
        return new Response("Markdown", { headers: { "content-type": "text/markdown" } });
      },
      new Map([[owner, markdownURL(owner).href]]),
    );
    assert.equal(requests.length, 2);
    const target = new URL(requests[1].url);
    assert.equal(target.origin, "https://example.test");
    assert.equal(target.pathname, "/_markdown" + path + ".md");
    assert.equal(target.search, "?lang=en");
    assert.equal(requests[1].headers.get("x-fixture"), "preserved");
    assert.equal(await response.text(), "Markdown");
  }
});

test("only the exact owner of a shared Markdown filename negotiates", async () => {
  const home = "https://example.test/";
  const homeMarkdown = markdownURL(home).href;
  for (const [path, status, location, expected] of [
    ["/", 200, undefined, "home Markdown"],
    ["/index/", 404, undefined, "original HTML"],
    ["/index", 308, "/", "original HTML"],
    ["/index/", 200, undefined, "original HTML"],
  ]) {
    const fetched = [];
    const response = await negotiateMarkdown(
      new Request(new URL(path + "?lang=en", home), { headers: { accept: "text/markdown" } }),
      async (request) => {
        const url = new URL(request.url);
        fetched.push(url.pathname);
        if (url.pathname === receiptPath)
          return Response.json({
            schemaVersion: 1,
            documents: [{ canonical: home, markdown: homeMarkdown }],
          });
        if (url.pathname === new URL(homeMarkdown).pathname)
          return new Response("home Markdown", { headers: { "content-type": "text/markdown" } });
        const headers = new Headers({ "content-type": "text/html" });
        if (location) headers.set("location", location);
        return new Response("original HTML", { status, headers });
      },
    );
    assert.equal(response.status, status);
    assert.equal(response.headers.get("location"), location ?? null);
    assert.equal(await response.text(), expected);
    assert.equal(fetched.includes("/_markdown/index.md"), path === "/");
    if (status !== 200) assert.deepEqual(fetched, [path]);
  }
});

test("unavailable, redirected, and foreign publication data preserves the page", async () => {
  const foreign = "https://other.test/_markdown/a.md";
  for (const [receipt, markdown] of [
    [() => Response.error()],
    [() => Response.redirect("https://other.test" + receiptPath)],
    [() => new Response("invalid", { headers: { "content-type": "application/json" } })],
    [() => Response.json({ schemaVersion: 2, documents })],
    [() => Response.json({ schemaVersion: 1, documents: [{ canonical, markdown: foreign }] })],
    [
      () =>
        Response.json({
          schemaVersion: 1,
          documents: [{ canonical: "https://other.test/a/", markdown: alternate }],
        }),
    ],
    [() => Response.json({ schemaVersion: 1, documents }), () => Response.redirect(foreign)],
    [
      () => Response.json({ schemaVersion: 1, documents }),
      () => new Response("partial", { status: 206, headers: { "content-type": "text/markdown" } }),
    ],
    [
      () => Response.json({ schemaVersion: 1, documents }),
      () =>
        Object.defineProperty(
          new Response("foreign Markdown", { headers: { "content-type": "text/markdown" } }),
          "url",
          { value: foreign },
        ),
    ],
  ]) {
    const fetched = [];
    const response = await negotiateMarkdown(
      new Request(canonical, { headers: { accept: "text/markdown" } }),
      async (request) => {
        fetched.push(request.url);
        if (new URL(request.url).pathname === receiptPath) return receipt();
        if (request.url === alternate) return markdown?.();
        return new Response("original HTML", { headers: { "content-type": "text/html" } });
      },
    );
    assert.equal(await response.text(), "original HTML");
    assert.equal(fetched.includes(alternate), !!markdown);
    assert.ok(fetched.every((url) => new URL(url).origin === "https://example.test"));
  }
});

test("HTML fallback keeps the client's original conditional and range semantics", async () => {
  for (const [name, value, status] of [
    ["if-none-match", '"html"', 304],
    ["range", "bytes=0-9", 206],
  ]) {
    const calls = [];
    const request = new Request(canonical, { headers: { accept: "text/markdown", [name]: value } });
    const response = await negotiateMarkdown(
      request,
      async (next) => {
        calls.push(next);
        if (next.url === alternate) return new Response(null, { status: 404 });
        return new Response(null, {
          status: next.headers.has(name) ? status : 200,
          headers: { "content-type": "text/html", etag: '"html"' },
        });
      },
      index,
    );
    assert.equal(response.status, status);
    assert.equal(response.headers.get("etag"), '"html"');
    assert.deepEqual(
      calls.map((next) => next.url),
      [canonical, alternate, canonical],
    );
    assert.equal(calls[2].headers.get(name), value);
  }
});

test("an original fetch error stays a fetch error", async () => {
  const response = await negotiateMarkdown(
    new Request(canonical, { headers: { accept: "text/markdown" } }),
    async () => Response.error(),
    index,
  );
  assert.equal(response.type, "error");
  assert.equal(response.status, 0);
});
