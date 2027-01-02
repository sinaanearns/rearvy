import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";
import { Children, createElement, isValidElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import AiHomePage, { metadata as aiMetadata, REARVY_TAGLINE } from "./ai/page";
import { metadata as blogMetadata } from "./blog/page";
import { metadata as contactMetadata } from "./contact/page";
import ComingSoonPage from "./coming-soon/page";
import { metadata as developersMetadata } from "./developers/page";
import { metadata as downloadMetadata } from "./download/layout";
import GlimsHomePage, { metadata as glimsMetadata } from "./glims/page";
import { metadata as myaicrmMetadata } from "./myaicrm/page";
import {
  default as LabsPage,
  metadata as labsMetadata,
  REARVY_LABS_HEADING,
} from "./labs/page";
import HomePage, { metadata as homeMetadata } from "./page";
import { getHomepageStructuredData } from "@/lib/seo/homepage";
import { enterpriseIndustries } from "@/components/public/home/enterprise-industries";
import { metadata as privacyMetadata } from "./privacy-policy/page";
import { metadata as reportIssueMetadata } from "./report-issue/page";
import { metadata as termsMetadata } from "./terms/page";

const publicMetadata = [
  ["/", homeMetadata],
  ["/labs", labsMetadata],
  ["/ai", aiMetadata],
  ["/glims", glimsMetadata],
  ["/myaicrm", myaicrmMetadata],
  ["/developers", developersMetadata],
  ["/blog", blogMetadata],
  ["/contact", contactMetadata],
  ["/download", downloadMetadata],
  ["/privacy-policy", privacyMetadata],
  ["/report-issue", reportIssueMetadata],
  ["/terms", termsMetadata],
] as const;

test("public marketing pages expose explicit titles and descriptions", () => {
  for (const [pathname, metadata] of publicMetadata) {
    assert.equal(typeof metadata.title, "string", pathname);
    assert.match(String(metadata.title), /Rearvy/, pathname);
    assert.equal(typeof metadata.description, "string", pathname);
    assert.ok(String(metadata.description).length >= 40, pathname);
  }
});

test("the Glims homepage links visitors to early access", () => {
  const html = renderToStaticMarkup(createElement(GlimsHomePage));
  assert.equal(glimsMetadata.alternates?.canonical, "/glims");
  assert.match(html, /Share moments and communities on Glims/);
  assert.match(html, /href="\/coming-soon\?product=glims"/);
  assert.match(html, /Request early access/);
});

test("homepage metadata describes the product without free or ad-free claims", () => {
  for (const [pathname, metadata] of [
    ["/", homeMetadata],
    ["/labs", labsMetadata],
    ["/ai", aiMetadata],
  ] as const) {
    const combined = [
      metadata.title,
      metadata.description,
      ...(Array.isArray(metadata.keywords) ? metadata.keywords : []),
    ]
      .map(String)
      .join(" ");

    assert.doesNotMatch(combined, / free | no ads |ad-free/i, pathname);
    assert.match(combined, /enterprise/i, pathname);
    assert.doesNotMatch(
      combined,
      /100% free|free alternative|open[ -]?source|github|unlimited|forever|better than (any|every)|no limits/i,
      pathname,
    );
    assert.doesNotMatch(
      combined,
      /private AI work operating system|private workspace|sinaanearns/i,
      pathname,
    );
    assert.match(combined, /AI executive platform/i, pathname);
    assert.match(combined, /MCP integrations/i, pathname);
    assert.match(combined, /public and private data/i, pathname);
    assert.match(combined, /Rearvy Enterprise/i, pathname);
    assert.match(combined, /e-commerce/i, pathname);
  }
});

test("Rearvy Labs (/labs) and the Rearvy AI homepage (/) expose expected titles and taglines", () => {
  assert.equal(REARVY_LABS_HEADING, "Welcome to Rearvy Labs");
  assert.equal(labsMetadata.title, "Rearvy Rearvy Labs");
  assert.ok(String(labsMetadata.title).length <= 60);
  assert.equal(labsMetadata.openGraph?.title, labsMetadata.title);
  assert.equal(labsMetadata.twitter?.title, labsMetadata.title);
  assert.equal(labsMetadata.openGraph?.description, labsMetadata.description);
  assert.equal(labsMetadata.twitter?.description, labsMetadata.description);
  assert.ok(String(labsMetadata.description).length <= 160);
  assert.deepEqual(labsMetadata.robots, { index: true, follow: true });
  assert.equal(labsMetadata.alternates?.canonical, "/labs");

  assert.equal(REARVY_TAGLINE, "Your personal AI assistant");
  assert.match(String(aiMetadata.title), /^Rearvy AI \| AI Business Operating System/);
  assert.ok(String(aiMetadata.title).length <= 60);
  assert.equal(aiMetadata.openGraph?.title, aiMetadata.title);
  assert.equal(aiMetadata.twitter?.title, aiMetadata.title);
  assert.equal(aiMetadata.openGraph?.description, aiMetadata.description);
  assert.equal(aiMetadata.twitter?.description, aiMetadata.description);
  assert.ok(String(aiMetadata.description).length <= 160);
  assert.deepEqual(aiMetadata.robots, { index: true, follow: true });
  assert.equal(aiMetadata.alternates?.canonical, "/");
});

test("the AI homepage and /ai lead to Labs only through the brand logo", () => {
  assert.equal(HomePage, AiHomePage);
  assert.equal(homeMetadata.alternates?.canonical, "/");
  const html = renderToStaticMarkup(createElement(HomePage));
  assert.match(html, /Your personal AI assistant/);
  assert.doesNotMatch(html, /Welcome to Rearvy Labs/);
  assert.equal(html.split('href="/labs"').length - 1, 1);
  assert.match(html, /<a[^>]*aria-label="Rearvy Labs"[^>]*href="\/labs"[^>]*><img/);
});

test("Rearvy Labs homepage links to Rearvy AI, Glims, MyAICrm, Rearvy Auth, and only the Labs plan while /ai hosts the tier plans", () => {
  const homeHtml = renderToStaticMarkup(createElement(LabsPage));
  assert.match(homeHtml, /Welcome to Rearvy Labs/);
  for (const href of [
    "/ai",
    "/glims",
    "/myaicrm",
    "/developer",
    "/login",
    "/coming-soon?plan=rearvy-labs",
  ]) {
    assert.ok(homeHtml.includes(`href="${href}"`), `missing link ${href}`);
  }
  for (const excludedHref of [
    "/coming-soon?plan=individual",
    "/coming-soon?plan=business",
    "/coming-soon?plan=enterprise",
  ]) {
    assert.ok(!homeHtml.includes(`href="${excludedHref}"`), `unexpected tier link on /labs: ${excludedHref}`);
  }

  const aiHtml = renderToStaticMarkup(createElement(AiHomePage));
  assert.match(aiHtml, /Your personal AI assistant/);
  assert.ok(!aiHtml.includes('href="/coming-soon?plan=rearvy-labs"'), "Labs bundle belongs on /labs only");
  for (const href of [
    "/coming-soon?plan=individual",
    "/coming-soon?plan=business",
    "/coming-soon?plan=enterprise",
  ]) {
    assert.ok(aiHtml.includes(`href="${href}"`), `missing link on /ai: ${href}`);
  }
});

test("Rearvy Labs platform cards pair each product with its local logo and homepage link", () => {
  const html = renderToStaticMarkup(createElement(LabsPage));
  assert.match(html, /<ul aria-label="Rearvy Labs apps"/);
  assert.deepEqual(
    Array.from(html.matchAll(/<article aria-labelledby="home-platform-([^"]+)"/g), (match) => match[1]),
    ["rearvy-ai", "glims", "myaicrm", "stride", "rearvy-auth"],
  );
  const showcase = html.match(/<ul aria-label="Rearvy Labs apps"[^>]*>(.*?)<\/ul>/)?.[1];
  assert.ok(showcase);
  assert.equal(showcase.match(/<li\b/g)?.length, 5);
  assert.match(showcase, /(?:\/|%2F)images(?:\/|%2F)glims-coast\.webp/);
  assert.ok(existsSync(new URL("../../public/images/glims-coast.webp", import.meta.url)));
  assert.doesNotMatch(html, /aria-label="Browse Rearvy Labs apps"/);
  for (const { id, name, logo, href } of [
    { id: "rearvy-ai", name: "Rearvy AI", logo: "/rearvy-logo.png", href: "/ai" },
    { id: "glims", name: "Glims", logo: "/brands/glims.svg", href: "/glims" },
    { id: "myaicrm", name: "MyAICrm", logo: "/brands/myaicrm.svg", href: "/myaicrm" },
  ]) {
    const headingId = `home-platform-${id}`;
    assert.equal(html.split(`>${name}</h3>`).length - 1, 1, name);
    const card = html.match(new RegExp(`<article aria-labelledby="${headingId}"[^>]*>(.*?)</article>`))?.[1];
    assert.ok(card, `missing ${name} card`);
    assert.ok(card.includes(`id="${headingId}"`));
    const imageSrc = card.match(/<img\b[^>]*\bsrc="([^"]+)"/)?.[1];
    assert.ok(imageSrc, `missing ${name} logo`);
    const imageUrl = new URL(imageSrc, "http://localhost");
    assert.equal(imageUrl.searchParams.get("url") ?? imageUrl.pathname, logo);
    assert.ok(card.includes(`href="${href}"`));
    assert.ok(existsSync(new URL(`../../public${logo}`, import.meta.url)), `missing ${logo} asset`);
  }

  const authCard = html.match(/<article aria-labelledby="home-platform-rearvy-auth"[^>]*>(.*?)<\/article>/)?.[1];
  assert.ok(authCard, "missing Rearvy Authentication card");
  assert.match(authCard, />Rearvy Authentication<\/h3>/);
  assert.match(authCard, /href="\/developer"/);
  assert.match(authCard, /Open Developer Console/);
  assert.doesNotMatch(html, /Single Sign-In Across Rearvy Labs/);
});

test("Stride has a branded homepage card and a product-specific preview", async () => {
  const home = renderToStaticMarkup(createElement(LabsPage));
  assert.equal(home.split(">Stride</h3>").length - 1, 1);
  const card = home.match(/<article aria-labelledby="home-platform-stride"[^>]*>(.*?)<\/article>/)?.[1];
  assert.ok(card);
  assert.match(card, />Stride<\/h3>/);
  assert.match(card, />S<\/span>/);
  assert.match(card, /href="\/coming-soon\?product=stride"/);

  const preview = renderToStaticMarkup(await ComingSoonPage({
    searchParams: Promise.resolve({ product: "stride" }),
  }));
  assert.match(preview, /Stride is coming soon/);
  assert.match(preview, /Daily quests tailored to your goals/);
  assert.match(preview, /Contact Rearvy/);
  assert.doesNotMatch(preview, /href="\/coming-soon\?product=stride"/);
});

test("homepage names the industries Rearvy works with today", () => {
  assert.deepEqual(
    enterpriseIndustries.map(({ name }) => name),
    [
      "Real estate",
      "Trading firms",
      "Manpower firms",
      "Local businesses",
      "Logistics & transport",
      "Healthcare & clinics",
      "Construction",
      "Hospitality",
      "E-commerce & retail",
      "Marketing agencies",
    ],
  );
});

test("homepage includes one JSON-LD script in the server component output", () => {
  const scripts = Children.toArray(HomePage().props.children).filter(
    (child) => isValidElement(child) && child.type === "script",
  );

  assert.equal(scripts.length, 1);
  const script = scripts[0];
  assert.ok(isValidElement<{
    type: string;
    dangerouslySetInnerHTML: { __html: string };
  }>(script));
  assert.equal(script.props.type, "application/ld+json");
  const payload = script.props.dangerouslySetInnerHTML.__html;
  assert.doesNotMatch(payload, /</);
  assert.deepEqual(JSON.parse(payload), getHomepageStructuredData());
});
