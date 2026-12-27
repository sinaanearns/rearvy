import { createRequire } from "node:module";
import type { ReactNode } from "react";
import { act } from "react";
import { Window } from "happy-dom";

/** Shared DOM harness for the notch component tests: real components in a happy-dom window. */
const require = createRequire(import.meta.url);

/** Node has no CSS-module loader. Stub styles only; the components themselves are real. */
export function loadNotchComponents() {
  const previous = require.extensions[".css"];
  require.extensions[".css"] = (module) => { module.exports = {}; };
  try {
    return {
      icons: require("./notch-icons") as typeof import("./notch-icons"),
      overlay: require("./notch-overlay") as typeof import("./notch-overlay"),
      island: require("./island-panel") as typeof import("./island-panel"),
    };
  } finally {
    if (previous) require.extensions[".css"] = previous;
    else delete require.extensions[".css"];
  }
}

export async function withDom(run: (harness: {
  document: Window["document"];
  window: Window;
  render: (node: ReactNode) => Promise<void>;
}) => Promise<void>) {
  const dom = new Window({ url: "http://localhost:3000/dictation-overlay" });
  const globals = {
    window: dom, document: dom.document, navigator: dom.navigator,
    HTMLElement: dom.HTMLElement, Node: dom.Node, PointerEvent: dom.PointerEvent ?? dom.Event, IS_REACT_ACT_ENVIRONMENT: true,
    Element: dom.Element, SVGElement: dom.SVGElement, ShadowRoot: dom.ShadowRoot, CustomEvent: dom.CustomEvent,
    MutationObserver: dom.MutationObserver, ResizeObserver: dom.ResizeObserver,
    getComputedStyle: dom.getComputedStyle.bind(dom),
    requestAnimationFrame: dom.requestAnimationFrame.bind(dom), cancelAnimationFrame: dom.cancelAnimationFrame.bind(dom),
  };
  const descriptors = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }
  const { createRoot } = await import("react-dom/client");
  const host = dom.document.createElement("div");
  dom.document.body.append(host);
  const root = createRoot(host as unknown as HTMLElement);
  try {
    await run({
      document: dom.document,
      window: dom,
      render: async (node) => { await act(async () => { root.render(node); }); },
    });
  } finally {
    await act(async () => { root.unmount(); });
    await dom.happyDOM.abort();
    for (const [key, descriptor] of descriptors) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
}

/** Dispatches a keyboard or pointer event created by the test window (its classes differ from the DOM lib's types). */
export function fireEvent(window: Window, target: { dispatchEvent: (event: never) => boolean }, kind: "KeyboardEvent" | "Event", type: string, init: Record<string, unknown> = {}) {
  const Ctor = (window as unknown as Record<string, new (type: string, init?: Record<string, unknown>) => unknown>)[kind];
  target.dispatchEvent(new Ctor(type, { bubbles: true, ...init }) as never);
}
