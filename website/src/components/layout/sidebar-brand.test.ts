import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { SidebarBrand } from "./sidebar-brand";

test("keeps only the Rearvy brand in the expanded sidebar header", () => {
  const markup = renderToStaticMarkup(createElement(SidebarBrand, { collapsed: false }));

  assert.match(markup, />Rearvy<\/span>/);
  assert.doesNotMatch(markup, /Rearvy Workspace/);
  assert.doesNotMatch(markup, /Chat, code &amp; connected apps/);
  assert.doesNotMatch(markup, /Workspace mode/);
  assert.doesNotMatch(markup, /<nav/);
});

test("keeps an accessible Rearvy mark when the sidebar is collapsed", () => {
  const markup = renderToStaticMarkup(createElement(SidebarBrand, { collapsed: true }));

  assert.match(markup, /alt="Rearvy"/);
  assert.doesNotMatch(markup, /Rearvy Workspace/);
  assert.doesNotMatch(markup, /Workspace mode/);
});
