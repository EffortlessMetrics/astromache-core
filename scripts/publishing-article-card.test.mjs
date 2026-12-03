import assert from "node:assert/strict";
import { test } from "node:test";
import { createArticleCardRenderer } from "../packages/astromache/src/publishing/article-card.mjs";

const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
// Geometry-only test double. Native rasterization and actual font bytes are
// consumer qualification obligations, not established by this stub.
const png = Buffer.alloc(24);
signature.copy(png);
png.write("IHDR", 12);
png.writeUInt32BE(1200, 16);
png.writeUInt32BE(630, 20);
const font = {
  charToGlyphIndex: (text) => (text === "☃" ? 0 : 1),
  getAdvanceWidth: (text, size) => text.length * size * 0.6,
  getPath: (text, _x, _y, size) => ({
    getBoundingBox: () => ({
      x1: -1,
      y1: -size * 0.75,
      x2: text.length * size * 0.6,
      y2: size * 0.2,
    }),
    toPathData: () => "M0 0L10 0L10 -10Z",
  }),
};
const fixture = () => ({
  brand: {
    background: "#ffffff",
    heading: "#223344",
    foreground: "#111111",
    domain: "example.org",
    logo: { mime: "image/png", bytes: signature },
  },
  layout: {
    left: 80,
    right: 60,
    top: 60,
    bottom: 60,
    logoSize: 130,
    titleGap: 40,
    maxTitleSize: 80,
    minTitleSize: 38,
    lineHeight: 1.2,
    domainSize: 40,
  },
  titleFont: font,
  domainFont: font,
  rasterize: () => png,
});

test("domain ink and logo share an anchor; title expands upward", () => {
  const render = createArticleCardRenderer(fixture());
  const short = render("Short").receipt;
  const long = render("A longer article title with several lines and no lost words").receipt;
  assert.ok(Math.abs(short.domain.bounds.top - short.logo.top) < 0.01);
  assert.deepEqual(short.domain, long.domain);
  assert.deepEqual(short.logo, long.logo);
  assert.ok(Math.abs(short.lines.at(-1).bounds.bottom - short.logo.top + 40) < 0.01);
  assert.ok(Math.abs(long.lines.at(-1).bounds.bottom - long.logo.top + 40) < 0.01);
  assert.equal(long.lines.map((line) => line.text).join(" "), long.title);
  assert.ok(long.lines.length > short.lines.length);
  assert.ok(long.lines[0].bounds.top < short.lines[0].bounds.top);
});

test("long titles shrink rather than truncate; all ink stays within the safe area", () => {
  const render = createArticleCardRenderer(fixture());
  const result = render("A remarkably long title ".repeat(10)).receipt;
  assert.ok(result.fontSize < 80);
  assert.equal(result.lines.map((line) => line.text).join(" "), result.title);
  for (const { bounds } of result.lines) {
    assert.ok(bounds.left >= 80 && bounds.right <= 1140 && bounds.top >= 60);
    assert.ok(bounds.bottom <= result.logo.top - 40);
  }
});

test("two-line titles balance rather than leave a short final orphan", () => {
  const render = createArticleCardRenderer(fixture());
  const result = render("Solving the Halting Problem").receipt;
  assert.equal(result.fontSize, 80);
  assert.deepEqual(
    result.lines.map((line) => line.text),
    ["Solving the", "Halting Problem"],
  );
});

function inkFixture() {
  const advances = { I: 16, " ": 16, g: 48, Á: 64 };
  const ink = { I: [-56, 0], g: [-40, 20], Á: [-72, 0] };
  const advance = (text, size) =>
    [...text].reduce((sum, character) => sum + advances[character], 0) * (size / 80);
  const options = fixture();
  options.titleFont = {
    charToGlyphIndex: () => 1,
    getAdvanceWidth: advance,
    getPath(text, _x, _y, size) {
      const extents = [...text].filter((character) => character !== " ").map((ch) => ink[ch]);
      return {
        getBoundingBox: () => ({
          x1: 0,
          x2: advance(text, size),
          y1: Math.min(...extents.map(([y1]) => y1)) * (size / 80),
          y2: Math.max(...extents.map(([, y2]) => y2)) * (size / 80),
        }),
        toPathData: () => "M0 0Z",
      };
    },
  };
  Object.assign(options.layout, {
    left: 80,
    right: 970,
    top: 20,
    bottom: 20,
    logoSize: 32,
    titleGap: 8,
    maxTitleSize: 80,
    minTitleSize: 80,
    lineHeight: 1,
    domainSize: 8,
  });
  return options;
}

test("an alternate word break fits the original size when balanced ink overlaps", () => {
  const render = createArticleCardRenderer(inkFixture());
  const { fontSize, lines } = render("I g Á").receipt;
  assert.equal(fontSize, 80);
  assert.deepEqual(lines, [
    { text: "I", bounds: { left: 80, top: 414, right: 96, bottom: 470 } },
    { text: "g Á", bounds: { left: 80, top: 478, right: 208, bottom: 570 } },
  ]);
});

test("a balanced layout at a smaller size keeps its existing break and geometry", () => {
  const options = inkFixture();
  options.layout.minTitleSize = 70;
  const { fontSize, lines } = createArticleCardRenderer(options)("I g Á").receipt;
  assert.equal(fontSize, 75);
  assert.deepEqual(lines, [
    { text: "I g Á", bounds: { left: 80, top: 483.75, right: 230, bottom: 570 } },
  ]);
});

test("an alternate final descent can bring the first line inside the top margin", () => {
  const options = inkFixture();
  options.layout.top = 418;
  const { lines } = createArticleCardRenderer(options)("Á g I").receipt;
  assert.deepEqual(lines, [
    { text: "Á g", bounds: { left: 80, top: 418, right: 208, bottom: 510 } },
    { text: "I", bounds: { left: 80, top: 514, right: 96, bottom: 570 } },
  ]);
});

test("an impossible long title exhausts width-fitting lines without enumerating partitions", () => {
  const options = inkFixture();
  const measure = options.titleFont.getAdvanceWidth;
  let measurements = 0;
  options.titleFont.getAdvanceWidth = (...args) => {
    measurements++;
    return measure(...args);
  };
  const render = createArticleCardRenderer(options);
  const words = 160;
  assert.throws(() => render(Array(words).fill("I").join(" ")), /cannot fit/);
  // Each pass measures at most five fitting I words and one overflow per boundary.
  assert.ok(measurements <= 1 + 2 * words * 6);
});

test("missing glyphs and impossible titles fail explicitly", () => {
  const render = createArticleCardRenderer(fixture());
  assert.throws(() => render("Snow ☃"), /Missing sharing-card glyph U\+2603/);
  assert.throws(() => render("W".repeat(500)), /cannot fit/);
  assert.throws(() => render(" "), /text is required/);
});

test("renderer uses embedded artwork and paths, not raw title markup or web fonts", () => {
  let svg;
  const render = createArticleCardRenderer({
    ...fixture(),
    rasterize: (input) => {
      svg = input;
      return png;
    },
  });
  render("Title <tag> & café");
  assert.match(svg, /data:image\/png;base64,/);
  assert.doesNotMatch(svg, /<tag>|<text|<style|@font-face/);
});

test("invalid raster dimensions fail the build", () => {
  const render = createArticleCardRenderer({ ...fixture(), rasterize: () => Buffer.alloc(24) });
  assert.throws(() => render("Short"), /1200x630 PNG/);
});

test("domain receipts do not share mutable bounds", () => {
  const render = createArticleCardRenderer(fixture());
  const first = render("Short").receipt;
  const left = first.domain.bounds.left;
  first.domain.bounds.left = 9999;
  assert.equal(render("Next").receipt.domain.bounds.left, left);
});

test("valid PNG header with incorrect dimensions is rejected", () => {
  const wrong = Buffer.from(png);
  wrong.writeUInt32BE(1199, 16);
  const render = createArticleCardRenderer({ ...fixture(), rasterize: () => wrong });
  assert.throws(() => render("Short"), /1200x630 PNG/);
});
