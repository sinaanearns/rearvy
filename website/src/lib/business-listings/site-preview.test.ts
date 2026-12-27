import assert from "node:assert/strict";
import test from "node:test";

import { extractSitePreview } from "./site-preview";

test("Open Graph name and description are preferred", () => {
  const html = `<html><head>
    <title>Home | Cliping</title>
    <meta property="og:site_name" content="Cliping Studio">
    <meta name="description" content="Plain description">
    <meta content="Paste a YouTube link &amp; get vertical clips." property="og:description">
  </head></html>`;
  assert.deepEqual(extractSitePreview(html), {
    name: "Cliping Studio",
    description: "Paste a YouTube link & get vertical clips.",
  });
});

test("falls back to the title (without its tagline) and the meta description", () => {
  const html = `<head><title>Cliping — AI video clips</title><meta name="description" content="Short clips from long videos, automatically."></head>`;
  assert.deepEqual(extractSitePreview(html), {
    name: "Cliping",
    description: "Short clips from long videos, automatically.",
  });
});

test("a page without metadata prefills nothing", () => {
  assert.deepEqual(extractSitePreview("<html><body>hi</body></html>"), { name: null, description: null });
});
