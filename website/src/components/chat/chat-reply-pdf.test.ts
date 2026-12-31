import assert from "node:assert/strict";
import test from "node:test";
import { act, createElement } from "react";
import { PDFDocument } from "pdf-lib";
import { withDom } from "@/app/dictation-overlay/notch/notch-test-support";
import { createReplyPdf } from "@/lib/chat/reply-pdf";
import { ChatReplyPdf } from "./chat-reply-pdf";
import { shouldPreviewReplyPdf } from "@/lib/chat/reply-pdf-intent";
import { replyRequest } from "@/lib/chat/message-dedupe";

const longReply = "# Coastal ecology\n\n" + "## Observations\n\nChanges in tides affect the coastal habitat.\n\n".repeat(12);

test("ordinary replies never mount the PDF viewer or its controls", async () => {
  await withDom(async ({ render, document }) => {
    for (const requestText of ["", "Hi", "What can you do?", "Summarize this PDF", "What is a PDF?",
      "How do I create a PDF?", "Create a PDF viewer", "Give me project ideas", "Review my essay",
      "Write an essay, no PDF", "Prepare a project report in DOCX", "Write a report in plain text",
      "Don't generate a PDF", "Write an essay outline", "Make a project website"]) {
      await render(createElement(ChatReplyPdf, { requestText, text: longReply }));
      assert.equal(document.querySelector("section, button, a"), null, requestText);
    }
  });
});

test("only explicit exports accept short replies, while finished documents can qualify automatically", () => {
  for (const request of ["@Maya: /pdf Launch brief", "Make a PDF", "Give me this as a PDF", "PDF please"]) {
    assert.ok(shouldPreviewReplyPdf(request, "A short brief."), request);
  }
  for (const request of ["Write a 500-word essay on ecology", "Prepare a project report", "Create a school project on tides", "Draft a research paper"]) {
    assert.ok(shouldPreviewReplyPdf(request, longReply), request);
    assert.equal(shouldPreviewReplyPdf(request, "What topic should I use?"), false);
  }
});

test("a PDF request belongs only to the assistant reply immediately following it", () => {
  const messages = [
    { id: "1", role: "user", parts: [{ type: "text", text: "/pdf Test" }] },
    { id: "2", role: "assistant", parts: [] },
    { id: "3", role: "user", parts: [{ type: "text", text: "Thanks!" }] },
    { id: "4", role: "assistant", parts: [] },
  ] satisfies Parameters<typeof replyRequest>[0];
  assert.equal(replyRequest(messages, 0), "");
  assert.equal(replyRequest(messages, 1), "/pdf Test");
  assert.equal(replyRequest(messages, 3), "Thanks!");
});

test("PDF pagination preserves paragraphs, markup and long unbroken text", async () => {
  const token = "W".repeat(380);
  const input = ["<script>Hello</script>", "", token, ...Array.from({ length: 100 }, (_, i) => String(i))];
  const { pages, blob, height, margin } = await createReplyPdf(input.join("\r\n"));
  assert.equal(blob.type, "application/pdf");
  assert.equal((await PDFDocument.load(await blob.arrayBuffer())).getPageCount(), pages.length);
  assert.ok(pages.length > 1);
  assert.equal(pages.flat().map(row => row.text).join(""), input.join(""));
  assert.ok(pages.flat().every(row => row.baseline < height - margin));
});

test("preview downloads the reply locally and releases it on close", async () => {
  await withDom(async ({ render, document }) => {
    const text = Array.from({ length: 65 }, (_, i) => "Line " + i).join("\n");
    await render(createElement(ChatReplyPdf, { requestText: "Export this as a PDF", text }));
    assert.ok(document.querySelector('section[aria-label="PDF preview"]'));
    for (let i = 0; i < 60 && !document.querySelector("a"); i++) {
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
    }
    const link = document.querySelector("a")!;
    assert.equal(link.getAttribute("download"), "Rearvy-reply.pdf");
    const url = link.getAttribute("href")!;
    assert.match(url, /^blob:/);
    assert.equal((await PDFDocument.load(await (await fetch(url)).arrayBuffer())).getPageCount(), 2);
    assert.match(document.querySelector("svg[role=img]")!.textContent, /Line 0/);
    const click = async (label: string) => {
      const button = Array.from(document.querySelectorAll("button")).find(
        item => item.getAttribute("aria-label") === label
      );
      assert.ok(button);
      await act(async () => { button.click(); });
    };
    await click("Next page");
    assert.match(document.querySelector("svg[role=img]")!.textContent, /Line 64/);
    await click("Close PDF preview");
    assert.equal(document.querySelector("a"), null);
    await assert.rejects(fetch(url));
    assert.match(document.querySelector("button")!.textContent ?? "", /Preview PDF/);
  });
});

test("formal documents index sections after pagination and carry supplied marks into question headers", async () => {
  const result = await createReplyPdf(["# Field methods", "> Workbook", "**Course:** Ecology", "## Set A",
    "### First question | 10 marks", ...Array(75).fill("Observation and measurement."),
    "### Second question", "#### Field notes", "Record the weather."].join("\n"));
  assert.equal(result.filename, "Field methods.pdf");
  assert.equal((await PDFDocument.load(await result.blob.arrayBuffer())).getPageCount(), result.pages.length);
  const cover = result.pages[0].map(row => row.text);
  const last = result.pages.length;
  assert.ok(cover.includes("Page " + last));
  assert.ok(result.pages[1].some(row => row.text === "10 marks" && row.style === "italic"));
  assert.ok(result.pages[last - 1].some(row => row.text === "Page " + last + " of " + last));
  assert.ok(result.pages[last - 1].some(row => row.text === "Field notes" && row.style === "bold"));
});

test("the in-chat document preview and its download share the cover, page count and question layout", async () => {
  await withDom(async ({render, document}) => {
    await render(createElement(ChatReplyPdf, {requestText: "/pdf Stock control", text: "# Stock control\n> Workbook\n## Set A\n### Q1. Count stock | 10 marks\nCount each shelf."}));
    for (let i = 0; i < 60 && !document.querySelector("a[download]"); i++) {
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
    }
    const link = document.querySelector("a[download]")!;
    assert.equal(link.getAttribute("download"), "Stock control.pdf");
    const pdf = await PDFDocument.load(await (await fetch(link.getAttribute("href")!)).arrayBuffer());
    assert.equal(pdf.getPageCount(), 2);
    assert.equal(pdf.getTitle(), "Stock control");
    assert.match(document.querySelector("svg[role=img]")!.textContent, /Page 2/);
    await act(async () => { Array.from(document.querySelectorAll("button")).find(button => button.getAttribute("aria-label") === "Next page")!.click(); });
    const page = document.querySelector('svg[aria-label="PDF page 2 of 2"]')!;
    assert.match(page.textContent, /Count each shelf/);
    assert.match(page.textContent, /10 marks/);
    assert.match(page.textContent, /Page 2 of 2/);
  });
});
