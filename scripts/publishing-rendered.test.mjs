import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm, stat, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import {
  readDocument,
  renderedPublication,
  publicationText,
  hasNoindexDirective,
} from "../packages/astromache/src/publishing/rendered.mjs";
import staticPublication, {
  buildPublication,
  auditPublication,
} from "../packages/astromache/src/publishing/index.mjs";
const origin = "https://example.test";
const page = (body = "<p>Published &amp; precise.</p>", extra = "", alternate = true) =>
  `<!doctype html><html><head><title>Article</title><meta name="description" content="Description"><link rel="canonical" href="${origin}/article/"><meta property="og:type" content="article"><meta property="og:title" content="Article"><meta property="og:description" content="Description"><meta property="og:url" content="${origin}/article/">${alternate ? `<link rel="alternate" type="text/markdown" href="${origin}/_markdown/article.md">` : ""}${extra}</head><body><nav>CHROME</nav><h1>Article</h1><p data-publication-source>Original source.</p><article data-article-body>${body}</article></body></html>`;
const render = (body, extra) => renderedPublication(readDocument(page(body, extra))).markdown;

test("real HTML parser/converter preserves text, GFM tables, code, images and absolute links", () => {
  const md = render(
    '<h2 id="section">Section</h2><p>Exact <em>words</em> &amp; <strong>weight</strong>. <a href="../other/">Other</a></p><img src="/image.png" alt="A figure"><pre><code class="language-js">if (a &lt; b) {\n  run();\n}</code></pre><table><thead><tr><th>Key</th><th>Value</th></tr></thead><tbody><tr><td>A</td><td>B</td></tr></tbody></table>',
  );
  assert.match(md, /## Section/);
  assert.match(md, /Exact \*words\* & \*\*weight\*\*/);
  assert.match(md, /https:\/\/example\.test\/other\//);
  assert.match(md, /!\[A figure\]\(https:\/\/example\.test\/image.png\)/);
  assert.match(md, /```js\nif \(a < b\)/);
  assert.match(md, /\| Key\s*\| Value/);
  assert.match(md, /Original source/);
  assert.doesNotMatch(md, /CHROME/);
});
for (const hidden of [
  "hidden",
  'aria-hidden="true"',
  'style="display:none"',
  'style="display:none;color:red"',
  'style="color:red;display:none"',
  'style="DISPLAY: NONE !important;color:red"',
  'style="visibility:hidden;color:red"',
  'style="color:red;visibility:hidden!important"',
  "data-publication-exclude",
]) {
  test(`exclude ${hidden}, comments, scripts and template source`, () => {
    const html = page(
      `<p>Visible</p><aside ${hidden}>SECRET</aside><!-- SECRET --><script>SECRET</script><template>SECRET</template>`,
    );
    const document = readDocument(html);
    assert.doesNotMatch(renderedPublication(document).markdown, /SECRET/);
    assert.doesNotMatch(publicationText(document), /SECRET/);
    assert.throws(
      () =>
        renderedPublication(
          readDocument(
            html.replace("<article data-article-body>", `<article data-article-body ${hidden}>`),
          ),
        ),
      /visible publication body/,
    );
  });
}
test("hidden ancestor source is excluded, not unwrapped", () => {
  const html = page().replace(
    "<p data-publication-source>Original source.</p>",
    "<div hidden><p data-publication-source>SECRET</p></div>",
  );
  assert.doesNotMatch(renderedPublication(readDocument(html)).markdown, /SECRET/);
});
test("unsupported rich media requires an explicit textual representation", () => {
  assert.throws(() => render("<canvas>not a complete representation</canvas>"), /alternative/);
  assert.match(
    render('<canvas data-publication-text="Measured result">ignored</canvas>'),
    /Measured result/,
  );
  assert.match(
    render('<iframe src="https://video.example/watch" title="Talk recording"></iframe>'),
    /\[Talk recording\]/,
  );
  assert.throws(
    () => render('<iframe src="https://video.example/watch"></iframe>'),
    /accessible title/,
  );
});
test("metadata contradictions and dangerous links reject conversion", () => {
  assert.throws(() => render('<a href="javascript:alert(1)">bad</a>'), /protocol/);
  assert.throws(() => render('<img src="/image.png">'), /alt text/);
  assert.throws(() => render(undefined, '<meta name="robots" content="noindex">'), /noindex/);
  assert.throws(
    () => render(undefined, '<link rel="canonical" href="https://example.test/other/">'),
    /canonical/,
  );
  assert.throws(() => render(undefined, '<base href="https://other.test/">'), /base/);
});
async function fixture(fn) {
  const root = await mkdtemp(join(tmpdir(), "publishing-test-"));
  try {
    await mkdir(join(root, "article"));
    await writeFile(join(root, "article/index.html"), page());
    await writeFile(
      join(root, "sitemap.xml"),
      `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${origin}/article/</loc></url></urlset>`,
    );
    await writeFile(
      join(root, "rss.xml"),
      `<rss version="2.0"><channel><item><link>${origin}/article/</link></item></channel></rss>`,
    );
    await writeFile(
      join(root, "search-index.json"),
      JSON.stringify({
        version: "old",
        data: [{ title: "Article", url: "/article/", text: "SOURCE COMMENT SECRET" }],
      }),
    );
    await fn(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
const options = {
  origin,
  sitemap: "sitemap.xml",
  feed: "rss.xml",
  searchIndex: "search-index.json",
  renderedSearch: true,
};
async function outputSnapshot(root) {
  const paths = (await readdir(root, { recursive: true })).sort();
  return Promise.all(
    paths.map(async (path) => {
      const target = join(root, path);
      return [path, (await stat(target)).isDirectory() ? null : await readFile(target)];
    }),
  );
}
test("real output reconciliation writes Markdown/search without touching HTML", () =>
  fixture(async (root) => {
    const before = await readFile(join(root, "article/index.html"));
    const report = await buildPublication(root, options);
    assert.deepEqual(await readFile(join(root, "article/index.html")), before);
    assert.equal(report.documents.length, 1);
    const md = await readFile(join(root, "_markdown/article.md"), "utf8");
    assert.match(md, /Published & precise/);
    assert.equal(report.documents[0].sha256, createHash("sha256").update(md).digest("hex"));
    const search = await readFile(join(root, "search-index.json"), "utf8");
    assert.doesNotMatch(search, /SECRET/);
    assert.match(search, /Published & precise/);
    assert.notEqual(JSON.parse(search).version, "old");
    await assert.rejects(auditPublication(root, options), /collision|Stale/);
  }));
for (const occupied of [
  "_meta/astromache-publication.json",
  "_meta/discovery.json",
  "_markdown/article.md",
]) {
  test(`directory at ${occupied} rejects before changing any publication output`, () =>
    fixture(async (root) => {
      const discovery = { expectedRoutes: ["/article/"] };
      await writeFile(
        join(root, "robots.txt"),
        `User-agent: *\nAllow: /\nSitemap: ${origin}/sitemap.xml\n`,
      );
      await auditPublication(root, { ...options, discovery });
      await mkdir(join(root, occupied), { recursive: true });
      const before = await outputSnapshot(root);
      for (const run of [auditPublication, buildPublication]) {
        await assert.rejects(run(root, { ...options, discovery }), /output collision/i);
        assert.deepEqual(await outputSnapshot(root), before);
      }
    }));
}
test("Markdown file and parent directory collisions reject before either file is written", () =>
  fixture(async (root) => {
    await mkdir(join(root, "article.md/chapter"), { recursive: true });
    await writeFile(
      join(root, "article.md/chapter/index.html"),
      page()
        .replaceAll(origin + "/article/", origin + "/article.md/chapter/")
        .replace(origin + "/_markdown/article.md", origin + "/_markdown/article.md/chapter.md"),
    );
    const before = await outputSnapshot(root);
    await assert.rejects(buildPublication(root, options), /output collision/i);
    assert.deepEqual(await outputSnapshot(root), before);
  }));
for (const [name, change, error] of [
  [
    "sitemap",
    async (root) =>
      writeFile(
        join(root, "sitemap.xml"),
        `<urlset><url><loc>${origin}/missing/</loc></url></urlset>`,
      ),
    /Sitemap URL/,
  ],
  [
    "RSS",
    async (root) =>
      writeFile(
        join(root, "rss.xml"),
        `<rss><channel><item><link>${origin}/missing/</link></item></channel></rss>`,
      ),
    /RSS URL/,
  ],
  [
    "search",
    async (root) => writeFile(join(root, "search-index.json"), '[{"url":"/missing/"}]'),
    /Search URL/,
  ],
  [
    "asset",
    async (root) =>
      writeFile(join(root, "article/index.html"), page('<img src="/missing.png" alt="Missing">')),
    /Missing publication asset/,
  ],
  [
    "orphan body",
    async (root) => writeFile(join(root, "article/index.html"), page(undefined, "", false)),
    /no Markdown alternate/,
  ],
])
  test(`reject ${name} before generating files`, () =>
    fixture(async (root) => {
      await change(root);
      await assert.rejects(buildPublication(root, options), error);
      await assert.rejects(readFile(join(root, "_markdown/article.md")), { code: "ENOENT" });
    }));
test("disabling Markdown permits HTML-only rich content and produces no alternates", () =>
  fixture(async (root) => {
    await writeFile(
      join(root, "article/index.html"),
      page("<canvas>Canvas fallback</canvas>", "", false),
    );
    const report = await buildPublication(root, { ...options, markdown: false });
    assert.equal(report.documents.length, 0);
    await assert.rejects(readFile(join(root, "_markdown/article.md")), { code: "ENOENT" });
  }));
test("configured XML outputs validate their formats even when they contain no articles", () =>
  fixture(async (root) => {
    for (const [option, xml, message] of [
      ["sitemap", "<rss/>", /sitemap root/i],
      ["sitemap", '<urlset xmlns="urn:other"/>', /sitemap root/i],
      ["sitemap", "<urlset><sitemap/></urlset>", /sitemap entry/i],
      ["feed", "<urlset/>", /RSS root/i],
      ["feed", "<rss/>", /channel/i],
      ["feed", "<rss><wrapper><channel/></wrapper></rss>", /channel/i],
      ["feed", '<rss><channel xmlns="urn:other"/></rss>', /channel/i],
      ["feed", "<rss><channel/><channel/></rss>", /channel/i],
    ]) {
      await writeFile(join(root, "surface.xml"), xml);
      await assert.rejects(auditPublication(root, { origin, [option]: "surface.xml" }), message);
    }
    await writeFile(join(root, "rss.xml"), "<rss><channel/></rss>");
    await writeFile(join(root, "sitemap.xml"), "<urlset/>");
    await auditPublication(root, options);
    const ns = "http://www.sitemaps.org/schemas/sitemap/0.9";
    await writeFile(
      join(root, "sitemap.xml"),
      `<s:sitemapindex xmlns:s="${ns}"><s:sitemap><s:loc>${origin}/child.xml</s:loc></s:sitemap></s:sitemapindex>`,
    );
    await writeFile(join(root, "child.xml"), `<s:urlset xmlns:s="${ns}"/>`);
    await auditPublication(root, options);
    await writeFile(join(root, "child.xml"), "<rss><channel/></rss>");
    await assert.rejects(auditPublication(root, options), /sitemap root/i);
  }));
test("the origin, rendered canonical and discovery URLs reject query and fragment delimiters", () =>
  fixture(async (root) => {
    for (const suffix of ["?", "#", "?page=1", "#fragment"]) {
      const url = origin + "/article/" + suffix;
      const invalidOrigin = { origin: origin + "/" + suffix };
      assert.throws(() => staticPublication(invalidOrigin), /Publication origin/);
      await assert.rejects(auditPublication(root, invalidOrigin), /Publication origin/);
      assert.throws(
        () => readDocument(page(undefined, "", false).replace(origin + "/article/", url)),
        /Canonical cannot have a query or fragment/,
      );
      await writeFile(
        join(root, "rss.xml"),
        `<rss><channel><item><link>${url}</link></item></channel></rss>`,
      );
      await assert.rejects(
        auditPublication(root, { origin, feed: "rss.xml" }),
        /RSS URL cannot have a query or fragment/,
      );
      await writeFile(
        join(root, "index.xml"),
        `<sitemapindex><sitemap><loc>${origin}/sitemap.xml${suffix}</loc></sitemap></sitemapindex>`,
      );
      await assert.rejects(
        auditPublication(root, { origin, sitemap: "index.xml" }),
        /Sitemap index URL cannot have a query or fragment/,
      );
    }
  }));
test("symlinked output refuses escape", () =>
  fixture(async (root) => {
    await symlink(tmpdir(), join(root, "_markdown"), "dir");
    await assert.rejects(buildPublication(root, options), /symlink/i);
  }));
test("integration rejects hashing before publication and nonstatic mounting", () => {
  const hook = staticPublication({ origin }).hooks["astro:config:done"];
  const config = {
    output: "static",
    base: "/",
    site: origin,
    integrations: [
      { name: "astromache-static-publication" },
      { name: "astromache-static-offline" },
    ],
  };
  hook({ config });
  assert.throws(
    () => hook({ config: { ...config, integrations: [...config.integrations].reverse() } }),
    /before offline/,
  );
  assert.throws(() => hook({ config: { ...config, output: "server" } }), /static output/);
});

test("body links and fragments are checked against actual output", () =>
  fixture(async (root) => {
    await writeFile(
      join(root, "article/index.html"),
      page(
        '<h2 id="part">Part</h2><a href="#part">Good</a><a href="https://elsewhere.example/">External</a>',
      ),
    );
    await auditPublication(root, options);
    await writeFile(join(root, "article/index.html"), page('<a href="#missing">Bad fragment</a>'));
    await assert.rejects(auditPublication(root, options), /Missing publication fragment/);
    await writeFile(
      join(root, "article/index.html"),
      page('<a href="/unpublished/">Bad route</a>'),
    );
    await assert.rejects(auditPublication(root, options), /Missing publication link target/);
  }));

test("non-publication HTML does not require publication fields", () =>
  fixture(async (root) => {
    await writeFile(
      join(root, "verification.html"),
      "<html><head></head><body>Verification</body></html>",
    );
    await writeFile(
      join(root, "embed.html"),
      '<html><head><title>One</title><title>Two</title><meta name="description" content="One"><meta name="description" content="Two"></head><body>Embed</body></html>',
    );
    const report = await buildPublication(root, options);
    assert.equal(report.documents.length, 1);
    assert.equal(
      await readFile(join(root, "verification.html"), "utf8"),
      "<html><head></head><body>Verification</body></html>",
    );
  }));

test("an alternate without a canonical still rejects non-publication HTML", () =>
  fixture(async (root) => {
    await writeFile(
      join(root, "verification.html"),
      '<html><head><link rel="alternate" type="text/markdown" href="' +
        origin +
        '/_markdown/verification.md"></head><body>Verification</body></html>',
    );
    await assert.rejects(auditPublication(root, options), /alternate has no canonical/);
  }));
test("a visible publication body without a canonical identifies its source", () =>
  fixture(async (root) => {
    for (const marker of ["data-publication-body", "data-article-body"]) {
      await writeFile(join(root, "orphan.html"), `<article ${marker}>Published</article>`);
      await assert.rejects(
        auditPublication(root, { origin }),
        /body has no canonical: orphan\.html/i,
      );
      await writeFile(
        join(root, "orphan.html"),
        `<aside hidden><article ${marker}>Hidden</article></aside>`,
      );
      await auditPublication(root, { origin });
    }
  }));

test("noindex redirect aliases preserve the indexable target canonical", () =>
  fixture(async (root) => {
    await mkdir(join(root, "old"));
    const redirect =
      '<html><head><title>Redirect</title><meta name="robots" content="noindex"><meta http-equiv="refresh" content="0;url=/article/"><link rel="canonical" href="' +
      origin +
      '/article/"></head><body><a href="/article/">Redirect</a></body></html>';
    await writeFile(join(root, "old/index.html"), redirect);
    const report = await buildPublication(root, options);
    assert.equal(report.documents.length, 1);
    assert.equal(report.html.length, 2);
    assert.equal(await readFile(join(root, "old/index.html"), "utf8"), redirect);
  }));

test("noindex-only canonicals are not discovery targets or Markdown publications", () =>
  fixture(async (root) => {
    await writeFile(
      join(root, "article/index.html"),
      page(undefined, '<meta name="robots" content="noindex">', false),
    );
    await assert.rejects(auditPublication(root, options), /noindex/);
    await writeFile(
      join(root, "article/index.html"),
      page(undefined, '<meta name="robots" content="noindex">'),
    );
    await assert.rejects(auditPublication(root, { origin }), /noindex/);
  }));

test("an indexable alias cannot advertise a noindex canonical destination", () =>
  fixture(async (root) => {
    await writeFile(
      join(root, "article/index.html"),
      page(undefined, '<meta name="robots" content="noindex">', false),
    );
    await mkdir(join(root, "alias"));
    await writeFile(join(root, "alias/index.html"), page(undefined, "", false));
    await assert.rejects(auditPublication(root, { ...options, markdown: false }), /noindex/);
  }));

test("canonical identity must belong to the actual served target", () =>
  fixture(async (root) => {
    await mkdir(join(root, "alias"));
    await writeFile(join(root, "alias/index.html"), page(undefined, "", false));
    for (const target of [
      '<html><head><meta name="robots" content="noindex"></head><body>Hidden target</body></html>',
      page(undefined, "", false).replace(
        'href="' + origin + '/article/"',
        'href="' + origin + '/alias/"',
      ),
    ]) {
      await writeFile(join(root, "article/index.html"), target);
      await assert.rejects(
        auditPublication(root, { ...options, markdown: false }),
        /Canonical target/,
      );
    }
  }));

for (const robots of ["robots", "ROBOTS", "RoBoTs"]) {
  test(`HTML metadata names preserve noindex semantics: ${robots}`, () =>
    fixture(async (root) => {
      await writeFile(
        join(root, "article/index.html"),
        page(undefined, `<meta name="${robots}" content="NOINDEX">`),
      );
      await assert.rejects(auditPublication(root, { origin }), /noindex/);
    }));
}
test("robots none excludes the page from every configured publication surface", () =>
  fixture(async (root) => {
    const directive = '<meta name="robots" content="NoNe, noarchive">';
    await writeFile(join(root, "article/index.html"), page(undefined, directive));
    await assert.rejects(buildPublication(root, options), /noindex/);
    await assert.rejects(readFile(join(root, "_markdown/article.md")), { code: "ENOENT" });
    await writeFile(join(root, "article/index.html"), page(undefined, directive, false));
    for (const surface of ["sitemap", "feed", "searchIndex"]) {
      await assert.rejects(
        auditPublication(root, { origin, [surface]: options[surface] }),
        /noindex/,
      );
    }
    assert.equal(readDocument(directive).noindex, true);
    assert.equal(readDocument('<meta name="robots" content="nonetheless">').noindex, false);
    assert.equal(hasNoindexDirective('<meta property="robots" content="none">'), false);
  }));
for (const [canonical, alternate, type] of [
  ["canonical", "alternate", "text/markdown"],
  ["CANONICAL", "ALTERNATE", "TEXT/MARKDOWN"],
  ["CaNoNiCaL", "AlTeRnAtE", "TeXt/MaRkDoWn"],
]) {
  test(`HTML link keywords retain publication identity: ${canonical}/${alternate}/${type}`, () =>
    fixture(async (root) => {
      await writeFile(
        join(root, "article/index.html"),
        page()
          .replace('rel="canonical"', `rel="${canonical}"`)
          .replace('rel="alternate"', `rel="${alternate}"`)
          .replace('type="text/markdown"', `type="${type}"`),
      );
      const result = await auditPublication(root, { origin });
      assert.equal(result.generated.length, 1);
      assert.equal(result.generated[0].canonical, origin + "/article/");
    }));
}
test("mixed-case duplicate canonical and robots declarations still reject", () => {
  assert.throws(
    () => readDocument(page(undefined, `<link rel="CANONICAL" href="${origin}/article/">`)),
    /canonical/,
  );
  assert.throws(
    () =>
      readDocument(
        page(
          undefined,
          '<meta name="robots" content="noindex"><meta name="ROBOTS" content="index">',
        ),
      ),
    /robots/,
  );
});
test("noindex aliases still require an emitted same-origin target", () =>
  fixture(async (root) => {
    await mkdir(join(root, "old"));
    await writeFile(
      join(root, "old/index.html"),
      `<html><head><title>Redirect</title><meta name="robots" content="noindex"><link rel="canonical" href="${origin}/missing/"></head><body>Redirect</body></html>`,
    );
    await assert.rejects(auditPublication(root, { origin }), /Canonical URL has no static target/);
  }));

for (const [name, media] of [
  ["iframe src", (src) => `<iframe src="${src}" title="Recording"></iframe>`],
  ["video src", (src) => `<video src="${src}" title="Recording"></video>`],
  ["audio src", (src) => `<audio src="${src}" title="Recording"></audio>`],
  ["video source", (src) => `<video title="Recording"><source src="${src}"></video>`],
  ["audio source", (src) => `<audio title="Recording"><source src="${src}"></audio>`],
]) {
  test(`embedded ${name} links use the ordinary target and fragment checks`, () =>
    fixture(async (root) => {
      await writeFile(join(root, "article/index.html"), page(media("/recording.mp4")));
      await assert.rejects(buildPublication(root, { origin }), /Missing publication link target/);
      await assert.rejects(readFile(join(root, "_markdown/article.md")), { code: "ENOENT" });
      await writeFile(join(root, "recording.mp4"), "Fixture media bytes");
      await auditPublication(root, { origin });
      await writeFile(join(root, "article/index.html"), page(media("#missing")));
      await assert.rejects(auditPublication(root, { origin }), /Missing publication fragment/);
      await writeFile(
        join(root, "article/index.html"),
        page('<h2 id="part">Part</h2>' + media("#part")),
      );
      await auditPublication(root, { origin });
      await writeFile(
        join(root, "article/index.html"),
        page(media("https://media.example/recording.mp4")),
      );
      await auditPublication(root, { origin });
    }));
}

for (const [name, link] of [
  ["anchor", (fragment) => `<a href="/embed.html#${fragment}">Standalone player</a>`],
  [
    "iframe",
    (fragment) => `<iframe src="/embed.html#${fragment}" title="Standalone player"></iframe>`,
  ],
]) {
  test(`${name} non-publication HTML fragments remain valid`, () =>
    fixture(async (root) => {
      const embedded =
        '<html><head></head><body><div id="player">Player</div><a name="legacy">Legacy</a></body></html>';
      await writeFile(join(root, "embed.html"), embedded);
      for (const fragment of ["player", "%70layer", "legacy", "top", "%54oP"]) {
        await writeFile(join(root, "article/index.html"), page(link(fragment)));
        const report = await auditPublication(root, { origin });
        assert.equal(report.generated.length, 1);
        assert.equal(report.html.length, 1, "standalone HTML does not become a publication");
      }
      await writeFile(join(root, "article/index.html"), page(link("missing")));
      await assert.rejects(buildPublication(root, { origin }), /Missing publication fragment/);
      await assert.rejects(readFile(join(root, "_markdown/article.md")), { code: "ENOENT" });
      assert.equal(await readFile(join(root, "embed.html"), "utf8"), embedded);
      await writeFile(join(root, "article/index.html"), page(link("player")));
      await buildPublication(root, { origin });
      assert.match(
        await readFile(join(root, "_markdown/article.md"), "utf8"),
        /embed\.html#player/,
      );
    }));
}
