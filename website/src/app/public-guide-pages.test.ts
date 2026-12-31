import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import AiHomePage from "./ai/page";
import BlogPage from "./blog/page";
import ContactPage from "./contact/page";
import { VideoStudioPreview } from "@/components/public/download/video-studio-preview";
import LabsPage from "./labs/page";
import { GUIDE_UPDATED_AT } from "@/lib/rearvy-knowledge/product-docs";
import { BLOG_POSTS } from "@/lib/rearvy-labs/blog";
import { DeviceCards, EverywhereSection } from "@/components/public/download/everywhere-section";
import { PlatformDownloadButton } from "@/components/public/download/platform-download-button";
import { GET as getAndroidDownload } from "./download/android/route";

test("public reading pages keep one main heading and homepage navigation without JavaScript", () => {
  for (const Page of [BlogPage, ContactPage]) {
    const html = renderToStaticMarkup(createElement(Page));
    assert.equal((html.match(/<h1\b/g) ?? []).length, 1);
    assert.match(html, /rearvy-sky-hero/);
    assert.match(html, /aria-label="Primary"/);
    assert.match(html, /href="\/download"/);
    // The contact page opens a Gmail compose draft; the blog's "Contact us for a trial" opens the trial form.
    assert.match(html, /href="\/request-trial"|to=developer%40example\.com/);
    assert.doesNotMatch(html, /href="\/signup/);
    assert.match(html, /href="#page-content"/);
    assert.match(html, /id="page-content"/);
    assert.doesNotMatch(html, /Request Feature/);
  }
});

test("blog cards render every post without linking to the removed guide page", () => {
  const blog = renderToStaticMarkup(createElement(BlogPage));
  const articles = blog.match(/<article\b/g) ?? [];
  assert.ok(articles.length >= 6);
  assert.equal(articles.length, BLOG_POSTS.length);
  assert.match(blog, /Rearvy Blog/);
  assert.doesNotMatch(blog, /href="\/features/);
  assert.doesNotMatch(blog, /min read|manual labor is becoming obsolete/i);
});

test("contact opens an editable draft", () => {
  const contact = renderToStaticMarkup(createElement(ContactPage));
  assert.match(contact, /https:\/\/mail.google.com\/mail\//);
  assert.match(contact, /to=developer%40example\.com/);
});

test("repository llms guide points to the live source with current review and qualified capabilities", () => {
  const text = readFileSync(path.resolve(process.cwd(), "../llms.txt"), "utf8");
  assert.match(text, /Canonical source: https:\/\/www.rearvy.com\/llms.txt/);
  assert.ok(text.includes(`Last reviewed: ${GUIDE_UPDATED_AT}`));
  assert.match(text, /fair-use limits/);
  assert.match(text, /desktop app/);
  assert.doesNotMatch(text, /Vibe Business|always produce machine-parseable JSON|myrearvy@gmail.com/i);
});

test("the Labs homepage invites visitors to download and sign up", () => {
  const home = renderToStaticMarkup(createElement(LabsPage));
  const heroSection = home.match(/<section aria-labelledby="home-hero-heading"[^>]*>(.*?)<\/section>/)?.[1];
  assert.ok(heroSection, "home-hero-heading");
  assert.match(heroSection, /<a\b[^>]*href="\/download"[^>]*>Download Rearvy/);
  assert.doesNotMatch(heroSection, /Explore Rearvy AI/);
  for (const headingId of ["home-hero-heading", "home-final-heading"]) {
    const section = home.match(new RegExp(`<section aria-labelledby="${headingId}"[^>]*>(.*?)</section>`))?.[1];
    assert.ok(section, headingId);
    assert.match(section, /<a\b[^>]*href="\/signup"[^>]*>Sign up</);
  }
  assert.doesNotMatch(home, /to=developer%40example\.com/);
  assert.doesNotMatch(home, /enterprise only\. Contact/);
});

test("the Rearvy AI hero links to downloads and sign-up and the closing button links to contact", () => {
  const ai = renderToStaticMarkup(createElement(AiHomePage));
  const hero = ai.match(/<section aria-labelledby="ai-hero-heading"[^>]*>(.*?)<\/section>/)?.[1];
  assert.ok(hero, "ai-hero-heading");
  assert.match(hero, /<a\b[^>]*href="\/download"[^>]*>Download app/);
  assert.match(hero, /<a\b[^>]*href="\/signup"[^>]*>Sign up</);
  assert.doesNotMatch(hero, /Contact us for a trial|View plans/);

  const closing = ai.match(/<section aria-labelledby="ai-final-heading"[^>]*>(.*?)<\/section>/)?.[1];
  assert.ok(closing, "ai-final-heading");
  assert.match(closing, /<a\b[^>]*href="\/contact"[^>]*>Contact sales/);
});

test("Video Studio starts with a poster and defers loading the clip until it is visible", () => {
  const html = renderToStaticMarkup(createElement(VideoStudioPreview));
  assert.equal(html.match(/<video\b/g)?.length, 1);
  assert.match(html, /poster="\/media\/video-studio.webp"/);
  assert.doesNotMatch(html, /src=|autoplay|<button|carousel/i);
  assert.equal(readFileSync(path.resolve("public/media/video-studio.mp4")).toString("ascii", 4, 8), "ftyp");
});

test("the Windows download hero omits the desktop access note and links to macOS when available", () => {
  const windowsOnly = renderToStaticMarkup(createElement(PlatformDownloadButton, { macAvailable: false }));
  assert.match(windowsOnly, /Download for Windows/);
  assert.doesNotMatch(windowsOnly, /Enterprise access is set up|macOS is coming soon/);

  const bothInstallers = renderToStaticMarkup(createElement(PlatformDownloadButton, { macAvailable: true }));
  assert.match(bothInstallers, /Also available for <a\b[^>]*>macOS<\/a>/);
});

test("the download hero pairs Windows and Android and locks only the upcoming Apple mobile option", () => {
  const html = renderToStaticMarkup(createElement(PlatformDownloadButton, { macAvailable: false, showMobileOptions: true }));
  assert.match(html, /data-platform="windows"[^>]*><svg[^>]*aria-hidden="true"[^>]*>.*?<\/svg>Download for Windows<\/a><a href="\/download\/android"[^>]*>.*Download for Android<\/a>/);
  assert.equal(html.split('href="/download/android"').length - 1, 1);
  assert.match(html, /<span\b[^>]*cursor-default[^>]*>.*lucide-lock.*iPhone and iPad · Coming soon<\/span>/);
  assert.equal(html.match(/lucide-lock\b/g)?.length, 1);

  const response = getAndroidDownload();
  assert.equal(response.status, 307);
  assert.equal(response.headers.get("location"), "https://play.google.com/store/apps/details?id=com.rearvy.android");
});

test("the download everywhere section renders desktop, web, Android, and Browser Relay surface cards", () => {
  const html = renderToStaticMarkup(createElement(EverywhereSection, { macAvailable: false }));
  const section = html.match(/<section aria-labelledby="download-everywhere-heading"[^>]*>(.*?)<\/section>/)?.[1];
  assert.ok(section, "download-everywhere-heading");
  assert.equal((section.match(/<article\b/g) ?? []).length, 4);
  assert.deepEqual(
    Array.from(section.matchAll(/<h3[^>]*>(.*?)<\/h3>/g), (match) => match[1]),
    ["Rearvy for desktop", "Rearvy on the web", "Rearvy for Android", "Rearvy Browser Relay"],
  );
  assert.match(section, /href="\/download\/android"/);
  assert.match(section, /Get it on Google Play/);
  assert.match(section, /Prep me for my call with Maya/);
  assert.match(section, /Maya approved the designs/);
  assert.match(section, /Pause chat animation/);
  assert.match(section, /Pause cloud computer animation/);
  assert.match(section, /Sales dashboard/);
  assert.match(section, /Up 12% from the week before/);
  assert.doesNotMatch(section, /Approve supplier quote/);
  assert.match(section, /Pause Browser Relay animation/);
  assert.match(section, /14 unfulfilled orders ready for review/);
  assert.match(section, /Download extension/);
});

test("the AI homepage pairs only the animated desktop and Android download cards", () => {
  const html = renderToStaticMarkup(createElement(DeviceCards, { macAvailable: false }));
  assert.deepEqual(
    Array.from(html.matchAll(/<h3[^>]*>(.*?)<\/h3>/g), match => match[1]),
    ["Rearvy for desktop", "Rearvy for Android"],
  );
  assert.match(html, /Pause cloud computer animation/);
  assert.match(html, /Pause chat animation/);
  assert.match(html, /Download for Windows/);
  assert.match(html, /href="\/download\/android"/);
});
