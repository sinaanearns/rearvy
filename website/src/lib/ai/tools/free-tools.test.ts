import assert from "node:assert/strict";
import test from "node:test";

import { buildImageUrl } from "./image-generation";
import { analyzeSeo } from "./seo-audit";

const GOOD = `<html lang="en"><head><title>Handmade candles for every home</title>
<meta name="description" content="${"Hand-poured soy candles made in small batches, shipped free across the country. ".repeat(1)}">
<meta name="viewport" content="width=device-width"><link rel="canonical" href="https://shop.test/">
<meta property="og:title" content="x"><meta property="og:image" content="y"></head>
<body><h1>Candles</h1><a href="/about">About</a><img src="a.png" alt="A candle">
<p>${"word ".repeat(250)}</p></body></html>`;

test("a complete page scores high with no high-severity issue", () => {
  const report = analyzeSeo(GOOD, "https://shop.test/");
  assert.equal(report.issues.filter((i) => i.severity === "high").length, 0);
  assert.ok(report.score >= 90, String(report.score));
  assert.equal(report.links.internal, 1);
});

test("a bare page reports the missing basics", () => {
  const report = analyzeSeo("<html><body><img src=a.png></body></html>", "https://x.test/");
  const text = report.issues.map((i) => i.message).join(" ");
  assert.match(text, /no <title>/);
  assert.match(text, /meta description/);
  assert.match(text, /no <h1>/);
  assert.match(text, /alt text/);
  assert.ok(report.score < 50);
});

test("noindex and error status are flagged high", () => {
  const report = analyzeSeo('<meta name="robots" content="noindex">', "https://x.test/", 404);
  assert.equal(report.noindex, true);
  assert.ok(report.issues.filter((i) => i.severity === "high").length >= 2);
});

test("image links are encoded and sizes clamped", () => {
  const image = buildImageUrl({ prompt: "a red fox & a moon", width: 99999, height: 10 });
  assert.equal(image.width, 1536);
  assert.equal(image.height, 256);
  assert.ok(image.url.startsWith("https://image.pollinations.ai/prompt/a%20red%20fox%20%26%20a%20moon?"));
});
