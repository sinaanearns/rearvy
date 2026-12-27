#!/usr/bin/env python3
"""Reads and drives the page open in the desktop's Chromium through its debugging port, by DOM instead of by pixel.

Usage: cdp.py '<json op>'   -> prints one JSON object. Ops: snapshot, click, type, press, scroll, navigate.
The port listens on 127.0.0.1 inside the container only.
"""
import asyncio
import json
import sys
import urllib.request

import websockets

PORT = 9222
MAX_ELEMENTS = 80

SNAPSHOT_JS = r"""
(() => {
  document.querySelectorAll('[data-rv]').forEach((el) => el.removeAttribute('data-rv'));
  const selector = 'a[href],button,input,textarea,select,summary,[role=button],[role=link],[role=textbox],[role=tab],[role=menuitem],[role=checkbox],[role=option],[onclick],[contenteditable=""],[contenteditable="true"]';
  const items = [];
  let n = 0;
  for (const el of document.querySelectorAll(selector)) {
    if (n >= %MAX%) break;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    const s = getComputedStyle(el);
    if (s.visibility === 'hidden' || s.display === 'none' || Number(s.opacity) === 0) continue;
    if (r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) continue;
    n += 1;
    el.setAttribute('data-rv', String(n));
    const tag = el.tagName.toLowerCase();
    const label = (el.getAttribute('aria-label') || el.innerText || el.getAttribute('placeholder') || el.getAttribute('title') || el.getAttribute('alt') || el.value || '').replace(/\s+/g, ' ').trim().slice(0, 80);
    items.push({ id: n, tag, type: el.getAttribute('type') || undefined, text: tag === 'input' && el.type === 'password' ? '' : label, href: tag === 'a' ? (el.getAttribute('href') || '').slice(0, 120) : undefined, disabled: el.disabled || undefined });
  }
  return { url: location.href, title: document.title, text: (document.body ? document.body.innerText : '').replace(/\s+/g, ' ').trim().slice(0, 1500), elements: items };
})()
""".replace("%MAX%", str(MAX_ELEMENTS))

LOCATE_JS = r"""
((id) => {
  const el = document.querySelector('[data-rv="' + id + '"]');
  if (!el) return null;
  el.scrollIntoView({ block: 'center', inline: 'center' });
  const r = el.getBoundingClientRect();
  return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), tag: el.tagName.toLowerCase(), type: (el.getAttribute('type') || '').toLowerCase(), editable: el.isContentEditable || ['input', 'textarea'].includes(el.tagName.toLowerCase()) };
})(%ID%)
"""

KEYS = {
    "enter": ("Enter", "Enter", 13, "\r"), "tab": ("Tab", "Tab", 9, None), "escape": ("Escape", "Escape", 27, None),
    "esc": ("Escape", "Escape", 27, None), "backspace": ("Backspace", "Backspace", 8, None),
    "arrowdown": ("ArrowDown", "ArrowDown", 40, None), "arrowup": ("ArrowUp", "ArrowUp", 38, None),
    "arrowleft": ("ArrowLeft", "ArrowLeft", 37, None), "arrowright": ("ArrowRight", "ArrowRight", 39, None),
    "pagedown": ("PageDown", "PageDown", 34, None), "pageup": ("PageUp", "PageUp", 33, None), "space": (" ", "Space", 32, " "),
}


class Cdp:
    def __init__(self, ws):
        self.ws = ws
        self.next_id = 0

    async def call(self, method, params=None):
        self.next_id += 1
        mid = self.next_id
        await self.ws.send(json.dumps({"id": mid, "method": method, "params": params or {}}))
        while True:
            message = json.loads(await self.ws.recv())
            if message.get("id") == mid:
                if "error" in message:
                    raise RuntimeError(message["error"].get("message", "CDP error"))
                return message.get("result", {})

    async def evaluate(self, expression):
        result = await self.call("Runtime.evaluate", {"expression": expression, "returnByValue": True, "awaitPromise": True})
        if result.get("exceptionDetails"):
            raise RuntimeError("The page rejected the script.")
        return result.get("result", {}).get("value")

    async def click_at(self, x, y):
        for kind in ("mouseMoved", "mousePressed", "mouseReleased"):
            await self.call("Input.dispatchMouseEvent", {"type": kind, "x": x, "y": y, "button": "left", "buttons": 1 if kind == "mousePressed" else 0, "clickCount": 1})


def page_socket_url():
    with urllib.request.urlopen(f"http://127.0.0.1:{PORT}/json", timeout=5) as response:
        targets = json.load(response)
    pages = [t for t in targets if t.get("type") == "page" and not t.get("url", "").startswith("devtools://")]
    if not pages:
        raise RuntimeError("No browser page is open. Open a page first.")
    return pages[0]["webSocketDebuggerUrl"]


async def run(op):
    kind = op.get("op")
    async with websockets.connect(page_socket_url(), max_size=8 * 1024 * 1024) as ws:
        cdp = Cdp(ws)
        if kind == "snapshot":
            return await cdp.evaluate(SNAPSHOT_JS)
        if kind == "navigate":
            await cdp.call("Page.navigate", {"url": op["url"]})
            for _ in range(30):
                await asyncio.sleep(0.4)
                if await cdp.evaluate("document.readyState") == "complete":
                    break
            return await cdp.evaluate(SNAPSHOT_JS)
        if kind in ("click", "type"):
            found = await cdp.evaluate(LOCATE_JS.replace("%ID%", json.dumps(str(op["id"]))))
            if not found:
                raise RuntimeError(f"Element {op['id']} is not on the page any more. Take a new snapshot.")
            if kind == "type":
                if not found["editable"]:
                    raise RuntimeError(f"Element {op['id']} is not a text field.")
            await cdp.click_at(found["x"], found["y"])
            if kind == "type":
                await cdp.evaluate("(() => { const el = document.activeElement; if (el && el.select) el.select(); })()")
                await cdp.call("Input.insertText", {"text": op["text"]})
                if op.get("submit"):
                    await press(cdp, "enter")
            await asyncio.sleep(0.8)
            return await cdp.evaluate(SNAPSHOT_JS)
        if kind == "press":
            await press(cdp, op["key"])
            await asyncio.sleep(0.6)
            return await cdp.evaluate(SNAPSHOT_JS)
        if kind == "scroll":
            amount = max(1, min(int(op.get("amount", 3)), 20))
            delta = amount * 120 * (-1 if op.get("direction") == "up" else 1)
            await cdp.call("Input.dispatchMouseEvent", {"type": "mouseWheel", "x": 400, "y": 300, "deltaX": 0, "deltaY": delta})
            await asyncio.sleep(0.5)
            return await cdp.evaluate(SNAPSHOT_JS)
        raise RuntimeError("Unknown DOM operation.")


async def press(cdp, name):
    key = KEYS.get(str(name).lower())
    if not key:
        raise RuntimeError("Unsupported key.")
    value, code, vk, text = key
    base = {"key": value, "code": code, "windowsVirtualKeyCode": vk, "nativeVirtualKeyCode": vk}
    await cdp.call("Input.dispatchKeyEvent", {**base, "type": "keyDown", **({"text": text} if text else {})})
    await cdp.call("Input.dispatchKeyEvent", {**base, "type": "keyUp"})


def main():
    try:
        print(json.dumps({"ok": True, "page": asyncio.run(run(json.loads(sys.argv[1])))}))
    except Exception as error:  # noqa: BLE001 - the host turns any failure into a readable message
        print(json.dumps({"ok": False, "error": str(error)[:300]}))


main()
