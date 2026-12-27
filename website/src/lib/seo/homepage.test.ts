import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import {
  getHomepageStructuredData,
  HOMEPAGE_DESCRIPTION,
  HOMEPAGE_TITLE,
  HOMEPAGE_UPDATED_AT,
} from "./homepage";

const originalAppUrl = process.env.NEXT_PUBLIC_APP_URL;

afterEach(() => {
  if (originalAppUrl === undefined) {
    delete process.env.NEXT_PUBLIC_APP_URL;
  } else {
    process.env.NEXT_PUBLIC_APP_URL = originalAppUrl;
  }
});

test("homepage schema links the organization, website and page on the canonical host", () => {
  process.env.NEXT_PUBLIC_APP_URL = "https://rearvy.com";
  const schema = getHomepageStructuredData();
  const [organization, website, page] = schema["@graph"];

  assert.equal(schema["@context"], "https://schema.org");
  assert.deepEqual(schema["@graph"].map((entity) => entity["@type"]), [
    "Organization", "WebSite", "WebPage",
  ]);
  assert.equal(organization.name, "Rearvy");
  assert.equal(website.name, "Rearvy");
  assert.equal(organization.logo, "https://www.rearvy.com/rearvy-logo.png");
  assert.equal(page.name, HOMEPAGE_TITLE);
  assert.equal(page.dateModified, HOMEPAGE_UPDATED_AT);
  assert.equal(website.publisher["@id"], organization["@id"]);
  assert.equal(page.about["@id"], organization["@id"]);
  assert.equal(page.isPartOf["@id"], website["@id"]);

  for (const entity of schema["@graph"]) {
    assert.equal(entity.url, "https://www.rearvy.com");
    assert.equal(entity.description, HOMEPAGE_DESCRIPTION);
    assert.equal(new URL(entity["@id"]).origin, entity.url);
  }
});

test("homepage schema follows the configured preview origin without path or query leakage", () => {
  process.env.NEXT_PUBLIC_APP_URL = "https://rearvy-preview.vercel.app/path?secret=example";
  const schema = getHomepageStructuredData();

  for (const entity of schema["@graph"]) {
    assert.equal(entity.url, "https://rearvy-preview.vercel.app");
  }
  assert.doesNotMatch(JSON.stringify(schema), /\/path|secret=/);
});

test("homepage schema uses the production fallback for invalid configuration", () => {
  process.env.NEXT_PUBLIC_APP_URL = "not a URL";
  assert.equal(getHomepageStructuredData()["@graph"][1].url, "https://www.rearvy.com");
});
