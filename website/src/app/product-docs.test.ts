import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import HomePage from "./page";
import robots from "./robots";
import { FEATURE_GUIDES, PRODUCT_UPDATES } from "@/lib/rearvy-knowledge/product-docs";

test("feature actions point to existing application routes", () => {
  const appDirectory = path.dirname(fileURLToPath(import.meta.url));
  for (const { href } of FEATURE_GUIDES) {
    assert.ok(href.startsWith("/") && !href.startsWith("//"));
    const pathname = new URL(href, "https://www.rearvy.com").pathname;
    assert.ok(
      ["", "(dashboard)", "(auth)"].some((group) =>
        existsSync(path.join(appDirectory, group, pathname, "page.tsx")),
      ),
      `missing action route ${href}`,
    );
  }
});

test("homepage header no longer links to the removed guide and updates pages", () => {
  const html = renderToStaticMarkup(createElement(HomePage));
  const header = html.match(/<header\b[^>]*>(.*?)<\/header>/)?.[1];
  assert.ok(header);
  assert.doesNotMatch(header, /href="\/features"/);
  assert.doesNotMatch(header, /href="\/updates"/);
});

test("documentation and public knowledge stay crawlable while private API routes stay disallowed", () => {
  const { rules } = robots();
  assert.ok(rules && !Array.isArray(rules));
  assert.deepEqual(rules.allow, ["/", "/api/public/"]);
  assert.deepEqual(rules.disallow, ["/api/"]);
});

test("update dates are valid and entries stay in newest-first order with unique permalinks", () => {
  assert.ok(PRODUCT_UPDATES.length > 0);
  assert.equal(new Set(PRODUCT_UPDATES.map((update) => update.id)).size, PRODUCT_UPDATES.length);
  for (const [index, update] of PRODUCT_UPDATES.entries()) {
    assert.match(update.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(new Date(update.date).toISOString().slice(0, 10), update.date);
    if (index > 0) assert.ok(PRODUCT_UPDATES[index - 1].date >= update.date);
  }
});
