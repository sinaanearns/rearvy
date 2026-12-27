import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { RealEstateCard } from "./real-estate-card";

test("RealEstateCard renders a daily brokerage briefing", () => {
  const html = renderToStaticMarkup(
    createElement(RealEstateCard, {
      data: {
        kind: "real-estate-daily-briefing",
        ok: true,
        workspace: { id: "org:test", name: "Test Brokerage" },
        metrics: {
          newLeads: 3,
          followUpsDue: 2,
          activeListings: 8,
          upcomingViewings: 4,
        },
        priorities: [],
        message: "Briefing ready.",
      },
    })
  );

  assert.match(html, /Real estate briefing/);
  assert.match(html, /Test Brokerage/);
  assert.match(html, /Active listings/);
});

test("RealEstateCard renders property match explanations", () => {
  const html = renderToStaticMarkup(
    createElement(RealEstateCard, {
      data: {
        kind: "real-estate-property-matches",
        ok: true,
        contact: { id: "contact-1", fullName: "Sarah Khan" },
        missingCriteria: [],
        matches: [
          {
            score: 92,
            reasons: ["Price is within the requested budget"],
            gaps: ["Missing pool"],
            property: {
              id: "property-1",
              title: "Marina Heights 8B",
              listingType: "sale",
              status: "active",
              price: 9_000_000,
              currency: "INR",
              city: "Mumbai",
              country: "India",
              bedrooms: 2,
              bathrooms: 2,
              amenities: ["parking", "gym"],
            },
          },
        ],
      },
    })
  );

  assert.match(html, /Sarah Khan/);
  assert.match(html, /Marina Heights 8B/);
  assert.match(html, /92%/);
  assert.match(html, /within the requested budget/);
});

test("RealEstateCard renders reviewable Gmail inquiry suggestions", () => {
  const html = renderToStaticMarkup(
    createElement(RealEstateCard, {
      data: {
        kind: "real-estate-inquiry-suggestions",
        ok: true,
        workspace: { id: "org:test", name: "Test Brokerage" },
        pendingCount: 1,
        suggestions: [
          {
            id: "suggestion-1",
            senderName: "Sarah Khan",
            senderEmail: "sarah@example.com",
            subject: "Viewing for Marina Heights 8B",
            inquiryType: "viewing_request",
            confidencePercent: 94,
            receivedAt: "2026-08-24T09:00:00.000Z",
            evidence: ["Detected a request to arrange a property viewing"],
            contact: { fullName: "Sarah Khan", willCreate: false },
            property: { title: "Marina Heights 8B" },
          },
        ],
        message: "Review before accepting.",
      },
    })
  );

  assert.match(html, /Gmail inquiry review/);
  assert.match(html, /Sarah Khan/);
  assert.match(html, /Marina Heights 8B/);
  assert.match(html, /94%/);
  assert.match(html, /Suggestion ID/);
});

test("RealEstateCard renders calendar conflicts before viewing confirmation", () => {
  const html = renderToStaticMarkup(
    createElement(RealEstateCard, {
      data: {
        kind: "real-estate-viewing-confirmation",
        ok: true,
        ready: false,
        confirmed: false,
        viewing: {
          id: "viewing-1",
          status: "proposed",
          startAt: "2026-08-25T10:00:00+05:30",
          location: "8 Marina Road",
          contact: { fullName: "Sarah Khan" },
          property: { title: "Marina Heights 8B" },
        },
        conflicts: [
          {
            id: "event-1",
            summary: "Team meeting",
            start: "2026-08-25T10:00:00+05:30",
            end: "2026-08-25T10:30:00+05:30",
          },
        ],
        notification: { requested: true, ready: true, recipient: "sarah@example.com" },
        message: "Choose another time or approve an override.",
      },
    })
  );

  assert.match(html, /Viewing confirmation review/);
  assert.match(html, /calendar conflict/);
  assert.match(html, /Team meeting/);
  assert.match(html, /sarah@example.com/);
});
