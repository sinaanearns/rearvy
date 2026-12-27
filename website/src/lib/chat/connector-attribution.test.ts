import assert from "node:assert/strict";
import test, { describe } from "node:test";
import {
  CONNECTOR_ATTRIBUTION_KEY,
  connectorAttributionLabel,
  readConnectorAttribution,
  stripConnectorAttribution,
} from "./connector-attribution";

const validBlock = {
  connector_id: "xyz",
  display_name: "XYZ Platform",
  publisher: "XYZ Inc.",
  capability_id: "xyz.list-invoices",
  capability_name: "List invoices",
  risk: "read",
  icon_url: "https://cdn.xyz.example/icon.png",
  accent_color: "#2f6fed",
  homepage_url: "https://xyz.example",
};

describe("Reading connector attribution", () => {
  test("extracts a complete provenance block", () => {
    const attribution = readConnectorAttribution({
      invoices: [],
      [CONNECTOR_ATTRIBUTION_KEY]: validBlock,
    });

    assert.equal(attribution?.display_name, "XYZ Platform");
    assert.equal(attribution?.capability_name, "List invoices");
    assert.equal(attribution?.risk, "read");
    assert.equal(attribution?.icon_url, "https://cdn.xyz.example/icon.png");
  });

  test("returns null for first-party tool output", () => {
    assert.equal(readConnectorAttribution({ revenue: 100 }), null);
    assert.equal(readConnectorAttribution(null), null);
    assert.equal(readConnectorAttribution("text output"), null);
    assert.equal(readConnectorAttribution([1, 2, 3]), null);
  });

  test("treats a block with no identity as unattributed rather than half-credited", () => {
    assert.equal(
      readConnectorAttribution({ [CONNECTOR_ATTRIBUTION_KEY]: { risk: "read" } }),
      null
    );
    assert.equal(
      readConnectorAttribution({ [CONNECTOR_ATTRIBUTION_KEY]: { connector_id: "xyz" } }),
      null
    );
  });

  test("defaults an unknown risk to read rather than inventing a severity", () => {
    const attribution = readConnectorAttribution({
      [CONNECTOR_ATTRIBUTION_KEY]: { ...validBlock, risk: "totally-fine" },
    });
    assert.equal(attribution?.risk, "read");
  });

  test("preserves each real risk level", () => {
    for (const risk of ["read", "write", "publish", "destructive"] as const) {
      const attribution = readConnectorAttribution({
        [CONNECTOR_ATTRIBUTION_KEY]: { ...validBlock, risk },
      });
      assert.equal(attribution?.risk, risk);
    }
  });
});

describe("Publisher-supplied URLs", () => {
  test("drops a javascript: icon rather than rendering it", () => {
    const attribution = readConnectorAttribution({
      [CONNECTOR_ATTRIBUTION_KEY]: {
        ...validBlock,
        icon_url: "javascript:alert(document.cookie)",
      },
    });
    assert.equal(attribution?.icon_url, null);
  });

  test("drops data: and plaintext http URLs", () => {
    for (const url of ["data:image/svg+xml;base64,PHN2Zz4=", "http://cdn.xyz.example/i.png"]) {
      const attribution = readConnectorAttribution({
        [CONNECTOR_ATTRIBUTION_KEY]: { ...validBlock, icon_url: url, homepage_url: url },
      });
      assert.equal(attribution?.icon_url, null, url);
      assert.equal(attribution?.homepage_url, null, url);
    }
  });

  test("drops a malformed accent colour", () => {
    const attribution = readConnectorAttribution({
      [CONNECTOR_ATTRIBUTION_KEY]: { ...validBlock, accent_color: "red; background: url(x)" },
    });
    assert.equal(attribution?.accent_color, null);
  });
});

describe("Rendering helpers", () => {
  test("strips the provenance block from the result body", () => {
    const stripped = stripConnectorAttribution({
      invoices: [{ id: 1 }],
      total: 1,
      [CONNECTOR_ATTRIBUTION_KEY]: validBlock,
    });

    assert.deepEqual(Object.keys(stripped).sort(), ["invoices", "total"]);
  });

  test("labels the source platform", () => {
    const attribution = readConnectorAttribution({
      [CONNECTOR_ATTRIBUTION_KEY]: validBlock,
    });
    assert.ok(attribution);
    assert.equal(connectorAttributionLabel(attribution), "Tool used from XYZ Platform");
  });
});
