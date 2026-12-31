import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { PRIVACY_CONTACT_EMAIL } from "@/lib/public-contact";
import sitemap from "../sitemap";
import PrivacyPolicyPage, { metadata } from "./page";
import { PRIVACY_POLICY_UPDATED_ON, privacyPolicySections } from "./policy";
import { PRIVACY_POLICIES, findPrivacyPolicy } from "./policies";
import { PrivacyPolicyDocument } from "./document";
import ProductPrivacyPage, { generateMetadata, generateStaticParams } from "./[product]/page";
import { publicFooterLinksFor, REARVY_PLATFORMS } from "@/lib/rearvy-labs/catalog";
import AiPage from "../ai/page";
import GlimsPage from "../glims/page";
import CrmPage from "../myaicrm/page";
import LabsPage from "../labs/page";
import ComingSoonPage from "../coming-soon/page";

test("privacy contents link to each section and retain the policy's existing controls anchors", () => {
  const html = renderToStaticMarkup(createElement(PrivacyPolicyDocument, { policy: findPrivacyPolicy("rearvy-ai")! }));
  const ids = privacyPolicySections.map(({ id }) => id);
  assert.equal(new Set(ids).size, ids.length);
  assert.match(html, /<nav aria-label="Privacy policy contents"/);
  for (const id of ids) {
    assert.ok(html.includes(`href="#${id}"`), id);
    assert.equal(html.split(` id="${id}"`).length - 1, 1, id);
  }

  for (const id of ["android-permissions", "your-choices-and-rights", "data-deletion-instructions", "contact"]) {
    assert.ok(ids.includes(id), id);
  }
  assert.match(html, /com\.rearvy\.android/);
  assert.ok(html.includes('href="/data-delete"'));
  assert.ok(html.includes(`href="mailto:${PRIVACY_CONTACT_EMAIL}?subject=Data+Deletion+Request"`));
});

test("the policy uses the same revision date on the page and in the sitemap", () => {
  const html = renderToStaticMarkup(createElement(PrivacyPolicyPage));
  const entry = sitemap().find(({ url }) => new URL(url).pathname === "/privacy-policy");
  assert.equal(metadata.alternates?.canonical, "/privacy-policy");
  assert.ok(html.includes(`<time dateTime="${PRIVACY_POLICY_UPDATED_ON}">`));
  assert.deepEqual(entry?.lastModified, new Date(PRIVACY_POLICY_UPDATED_ON));
});


test("every advertised app has a distinct, discoverable privacy notice", async () => {
  const paths = new Set(sitemap().map(({ url }) => new URL(url).pathname));
  for (const { id } of REARVY_PLATFORMS) assert.ok(findPrivacyPolicy(id), id);
  assert.equal(new Set(PRIVACY_POLICIES.map(({ href }) => href)).size, PRIVACY_POLICIES.length);
  assert.equal(new Set(PRIVACY_POLICIES.map(({ description }) => description)).size, PRIVACY_POLICIES.length);
  for (const policy of PRIVACY_POLICIES) {
    const Page = policy.slug === "website" ? createElement(PrivacyPolicyPage) : await ProductPrivacyPage({ params: Promise.resolve({ product: policy.slug }) });
    const html = renderToStaticMarkup(Page);
    assert.equal((html.match(/<h1\b/g) ?? []).length, 1);
    assert.ok(html.includes(`${policy.name} Privacy Policy`));
    const ids = policy.sections.map(({ id }) => id);
    assert.equal(new Set(ids).size, ids.length, policy.slug);
    for (const id of ids) {
      assert.ok(html.includes(`href="#${id}"`));
      assert.equal(html.split(` id="${id}"`).length - 1, 1);
    }
    for (const { href } of PRIVACY_POLICIES) assert.ok(html.includes(`href="${href}"`));
    assert.ok(paths.has(policy.href));
    if (policy.slug !== "website") {
      const meta = await generateMetadata({ params: Promise.resolve({ product: policy.slug }) });
      assert.equal(meta.alternates?.canonical, policy.href);
      assert.equal(meta.openGraph?.url, policy.href);
      assert.ok(generateStaticParams().some(({ product }) => product === policy.slug));
    }
  }
});

test("website notice excludes AI collection and app-specific notices explain their own data", () => {
  const content = (slug: string) => JSON.stringify(findPrivacyPolicy(slug)?.sections);
  assert.doesNotMatch(content("website"), /com\.rearvy\.android|Android microphone|Prompts, conversations/);
  assert.match(content("glims"), /photos, videos|messages/);
  assert.match(content("myaicrm"), /deal and pipeline/);
  assert.match(content("stride"), /upcoming product/);
  assert.match(content("rearvy-auth"), /session information/);
  assert.match(content("rearvy-labs"), /entitlement/);
});

test("product landing pages link to their own privacy policies", async () => {
  for (const [Page, slug] of [[AiPage, "rearvy-ai"], [GlimsPage, "glims"], [CrmPage, "myaicrm"], [LabsPage, "rearvy-labs"]] as const) {
    const html = renderToStaticMarkup(createElement(Page));
    assert.ok(html.includes(`href="/privacy-policy/${slug}"`), slug);
    assert.equal(publicFooterLinksFor(slug).find(({ label }) => label === "Privacy")?.href, `/privacy-policy/${slug}`);
  }
  const stride = renderToStaticMarkup(await ComingSoonPage({ searchParams: Promise.resolve({ product: "stride" }) }));
  assert.ok(stride.includes('href="/privacy-policy/stride"'));
});

test("unknown policy URLs return not-found instead of another product's notice", async () => {
  for (const product of ["unknown", "website", "toString", "__proto__"]) {
    const props = { params: Promise.resolve({ product }) };
    await assert.rejects(ProductPrivacyPage(props), /NEXT_HTTP_ERROR_FALLBACK;404/);
    await assert.rejects(generateMetadata(props), /NEXT_HTTP_ERROR_FALLBACK;404/);
  }
});
