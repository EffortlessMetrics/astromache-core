import assert from "node:assert/strict";
import { test } from "node:test";
import {
  readDocument,
  renderedPublication,
  publicationText,
} from "../packages/astromache/src/publishing/rendered.mjs";
function document(body) {
  return readDocument(
    `<!doctype html><html><head><title>Article</title><meta name="description" content="Description"><link rel="canonical" href="https://example.test/article/"><meta property="og:type" content="article"><meta property="og:title" content="Article"><meta property="og:description" content="Description"><meta property="og:url" content="https://example.test/article/"><link rel="alternate" type="text/markdown" href="https://example.test/_markdown/article.md"></head><body><h1>Article</h1><article data-article-body>${body}</article></body></html>`,
  );
}
test("Astro/Shiki code language on pre survives real conversion", () => {
  const md = renderedPublication(
    document(
      '<pre class="astro-code github-dark" data-language="js"><code><span class="line"><span>if (a &lt; b) run();</span></span></code></pre>',
    ),
  ).markdown;
  assert.match(md, /```js\nif \(a < b\) run\(\);/);
  assert.throws(
    () =>
      renderedPublication(
        document('<pre data-language="js"><code class="language-rust">code</code></pre>'),
      ),
    /Conflicting code/,
  );
});
test("complex tables do not silently lose row/column relationships", () => {
  assert.throws(
    () =>
      renderedPublication(
        document(
          '<table><tr><th colspan="2">Combined</th></tr><tr><td>A</td><td>B</td></tr></table>',
        ),
      ),
    /Spanning table/,
  );
});
test("search preserves words split by inline markup and separates blocks", () => {
  assert.equal(
    publicationText(document("<p>inter<em>nal</em> and <code>code</code>.</p><p>Next</p>")),
    "internal and code. Next",
  );
});

test("link names preserve visible copy and informative image alternatives", () => {
  const page = document(
    '<p><a href="/text/" aria-label="Other">Visible <em>title</em></a></p>' +
      '<p><a href="/image/" aria-label="Other"><img src="/figure.png" alt="Figure"/></a></p>' +
      '<p><a href="/icon/" aria-label="Icon label"><span aria-hidden="true">Hidden</span></a></p>',
  );
  const { markdown } = renderedPublication(page);
  assert.match(markdown, /\[Visible \*title\*\]\(https:\/\/example\.test\/text\/\)/);
  assert.match(markdown, /\[!\[Figure\]/);
  assert.match(markdown, /\[Icon label\]\(https:\/\/example\.test\/icon\/\)/);
  assert.doesNotMatch(markdown, /Other|Hidden/);
  assert.equal(publicationText(page), "Visible title Figure Icon label");
});

test("an empty href names and links to the current document, while an absent href is a placeholder", () => {
  const page = document(
    '<p><a aria-label="This article" href=""><span aria-hidden="true">Icon</span></a></p>' +
      '<p><a aria-label="Inactive"><span aria-hidden="true">Icon</span></a></p>',
  );
  const { markdown, links } = renderedPublication(page);
  assert.ok(markdown.includes("[This article](https://example.test/article/)"));
  assert.doesNotMatch(markdown, /Inactive|Icon/);
  assert.deepEqual(links, ["https://example.test/article/"]);
  assert.equal(publicationText(page), "This article");
});

test("main-body publication exports the page without duplicating its heading", () => {
  const page = document("<p>Home contents</p>");
  page.bodyMode = "main";
  const body = page.tree.children
    .find((node) => node.tagName === "html")
    .children.find((node) => node.tagName === "body");
  body.children = [{ type: "element", tagName: "main", properties: {}, children: body.children }];
  const md = renderedPublication(page).markdown;
  assert.equal(md.match(/^# Article$/gm)?.length, 1);
  assert.match(md, /Home contents/);
});
test("hidden title descendants are not copied into Markdown", () => {
  const page = document("<p>Content</p>");
  const body = page.tree.children
    .find((node) => node.tagName === "html")
    .children.find((node) => node.tagName === "body");
  body.children
    .find((node) => node.tagName === "h1")
    .children.push({
      type: "element",
      tagName: "span",
      properties: { hidden: true },
      children: [{ type: "text", value: "SECRET" }],
    });
  assert.doesNotMatch(renderedPublication(page).markdown, /SECRET/);
});
