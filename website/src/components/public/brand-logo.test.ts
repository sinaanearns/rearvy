import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BrandLogo, brandLogoFiles, type BrandName } from "./brand-logo";

test("every displayed brand has a local SVG with no executable or remote content", () => {
  for (const [name, file] of Object.entries(brandLogoFiles)) {
    const svg = readFileSync(new URL(`../../../public/brands/${file}.svg`, import.meta.url), "utf8");
    assert.match(svg, /<svg\b/, name);
    assert.doesNotMatch(svg, /<script\b|<foreignObject\b|\bon\w+=|(?:href|src)=["'](?:https?:|javascript:)/i, name);
    const markup = renderToStaticMarkup(createElement(BrandLogo, { name: name as BrandName }));
    assert.match(markup, new RegExp(`src="/brands/${file}\\.svg"`));
    assert.match(markup, /alt=""/);
    assert.match(markup, /aria-hidden="true"/);
  }
});
