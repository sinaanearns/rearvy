/** Print only the selected answer. Keep untrusted reply text out of HTML parsing. */
export function printChatReply(text: string) {
  const frame = document.createElement("iframe");
  frame.hidden = true;
  frame.title = "Rearvy PDF";
  document.body.append(frame);
  try {
    const view = frame.contentWindow;
    if (!view) throw new Error("Print frame unavailable");
    const doc = view.document;
    doc.title = "Rearvy";
    doc.body.style.cssText = "white-space:pre-wrap;overflow-wrap:anywhere;font:12pt/1.5 sans-serif";
    doc.body.textContent = text;
    view.addEventListener("afterprint", () => frame.remove(), { once: true });
    view.print();
    window.setTimeout(() => frame.remove(), 120000);
  } catch (error) {
    frame.remove();
    throw error;
  }
}
