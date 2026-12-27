import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import TermsOfServicePage, { metadata } from "./page";

test("terms sections have unique, labeled ids", () => {
  const markup = renderToStaticMarkup(createElement(TermsOfServicePage));
  const ids = [...markup.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
  assert.equal(new Set(ids).size, ids.length);
  for (const match of markup.matchAll(/href="#([^"]+)"/g)) assert.ok(ids.includes(match[1]), match[1]);
  for (const match of markup.matchAll(/<article[^>]+aria-labelledby="([^"]+)"/g)) assert.ok(ids.includes(match[1]), match[1]);
  for (const legacyId of ["use-of-service", "integrations-and-third-party-services", "billing-and-subscriptions", "proprietary-software", "acceptable-use", "limitation-of-liability", "changes-to-terms", "contact"]) assert.ok(ids.includes(legacyId), legacyId);
  assert.equal(metadata.alternates?.canonical, "/terms");
  assert.doesNotMatch(markup, /href="[^"]*payment%2Fcheckout/);
});
