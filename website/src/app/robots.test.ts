import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import robots from "./robots";

const originalAppUrl = process.env.NEXT_PUBLIC_APP_URL;

afterEach(() => {
  if (originalAppUrl === undefined) {
    delete process.env.NEXT_PUBLIC_APP_URL;
  } else {
    process.env.NEXT_PUBLIC_APP_URL = originalAppUrl;
  }
});

test("crawlers can read public pages and knowledge while private APIs remain excluded", () => {
  process.env.NEXT_PUBLIC_APP_URL = "https://rearvy.com";
  const config = robots();

  assert.deepEqual(config.rules, {
    userAgent: "*",
    allow: ["/", "/api/public/"],
    disallow: ["/api/"],
  });
  assert.equal(config.sitemap, "https://www.rearvy.com/sitemap.xml");
});
