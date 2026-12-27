import { PARTNER_FRAME_SANDBOX } from "./contracts";
import { noStore } from "./http";
import type { PartnerApp } from "./registry";
import { newSecret } from "./store";

function html(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

export function workspaceDocument(
  app: PartnerApp, launch: { ticket: string; launchId: string }, surface: "desktop" | "web",
) {
  const nonce = newSecret();
  const origin = new URL(app.embedUrl).origin;
  return new Response(`<!doctype html><html lang="en"><meta charset="utf-8">
<title>${html(app.name)} | Rearvy</title>
<style nonce="${nonce}">body{margin:0;font:16px system-ui;background:#151515;color:#fff}header{padding:12px}iframe{width:100%;height:calc(100dvh - 48px);border:0}button{margin-left:12px}</style>
<header><strong>${html(app.name)}</strong> <span id="status">Opening workspace…</span>${surface === "desktop" ? '<button type="button" id="close">Close</button>' : ""}</header>
<iframe title="${html(app.name)}" name="rearvy-partner-content" id="workspace" referrerpolicy="origin" sandbox="${PARTNER_FRAME_SANDBOX}"></iframe>
<form hidden action="${html(app.embedUrl)}" method="post" target="rearvy-partner-content" id="launch">
<input type="hidden" name="ticket" value="${html(launch.ticket)}">
<input type="hidden" name="launchId" value="${html(launch.launchId)}"></form>
<script nonce="${nonce}">
const frame = document.getElementById("workspace");
const status = document.getElementById("status");
const timeout = setTimeout(() => {
  frame.remove();
  status.textContent = "The workspace did not start. Close it and try again from Apps.";
}, 20000);
window.addEventListener("message", (event) => {
  if (event.origin !== ${JSON.stringify(origin)} || event.source !== frame.contentWindow ||
      event.data?.launchId !== ${JSON.stringify(launch.launchId)}) return;
  if (event.data.type === "rearvy:partner-ready") { clearTimeout(timeout); status.textContent = ""; }
  if (event.data.type === "rearvy:partner-error") {
    clearTimeout(timeout);
    frame.remove();
    if (event.data.reason === "account") {
      status.textContent = "Contact your app administrator to verify your matching email and workspace access.";
    } else if (event.data.reason === "session") {
      status.textContent = "The app could not keep its signed-in session. Try again with embedded cookies enabled.";
    } else {
      status.textContent = "The workspace could not start. Close it and try again from Apps.";
    }
  }
});
document.getElementById("close")?.addEventListener("click", () => window.close());
document.getElementById("launch").submit();
document.getElementById("launch").remove();
</script></html>`, { headers: {
    ...noStore, "Referrer-Policy": "origin", "Content-Type": "text/html; charset=utf-8",
    "Content-Security-Policy": `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; frame-src ${origin}; form-action ${origin}; frame-ancestors ${surface === "web" ? "'self'" : "'none'"}; base-uri 'none'`,
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": surface === "web" ? "SAMEORIGIN" : "DENY",
  } });
}
