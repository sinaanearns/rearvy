import assert from "node:assert/strict";
import test from "node:test";

import type {
  RealEstateContactRequirements,
  RealEstateProperty,
} from "@/lib/firebase/schema";
import {
  propertyMatchesSearch,
  rankPropertyMatches,
  scorePropertyMatch,
} from "./matching";

function property(
  overrides: Partial<RealEstateProperty> = {}
): RealEstateProperty {
  return {
    id: "property-1",
    workspace_id: "user:test-user",
    org_id: null,
    owner_user_id: "test-user",
    created_by_user_id: "test-user",
    assigned_to_user_id: "test-user",
    title: "Marina Heights 8B",
    normalized_title: "marina heights 8b",
    property_type: "Apartment",
    listing_type: "sale",
    status: "active",
    price: 9_000_000,
    currency: "INR",
    address_line: "Marina Road",
    city: "Mumbai",
    region: "Maharashtra",
    country: "India",
    postal_code: null,
    latitude: null,
    longitude: null,
    bedrooms: 2,
    bathrooms: 2,
    area: 1_200,
    area_unit: "sqft",
    amenities: ["parking", "gym"],
    description: null,
    primary_image_url: null,
    available_from: null,
    source_system: "manual",
    external_id: null,
    version: 1,
    created_at: "2026-08-23T00:00:00.000Z",
    updated_at: "2026-08-23T00:00:00.000Z",
    deleted_at: null,
    ...overrides,
  };
}

const requirements: RealEstateContactRequirements = {
  transaction_type: "buy",
  property_types: ["Apartment"],
  locations: ["Mumbai"],
  currency: "INR",
  min_price: null,
  max_price: 12_000_000,
  min_bedrooms: 2,
  min_bathrooms: 2,
  required_amenities: ["parking"],
  move_by: null,
};

test("propertyMatchesSearch applies real estate filters and amenities", () => {
  assert.equal(
    propertyMatchesSearch(property(), {
      listingType: "sale",
      city: "mumbai",
      maxPrice: 12_000_000,
      minBedrooms: 2,
      requiredAmenities: ["Parking"],
    }),
    true
  );
  assert.equal(
    propertyMatchesSearch(property(), { requiredAmenities: ["pool"] }),
    false
  );
});

test("scorePropertyMatch explains a complete match", () => {
  const result = scorePropertyMatch(property(), requirements);
  assert.equal(result.score, 100);
  assert.equal(result.gaps.length, 0);
  assert.ok(result.reasons.some((reason) => reason.includes("budget")));
});

test("rankPropertyMatches excludes inactive and wrong-transaction listings", () => {
  const results = rankPropertyMatches(
    [
      property(),
      property({ id: "draft", status: "draft" }),
      property({ id: "rental", listing_type: "rent" }),
      property({ id: "expensive", price: 15_000_000 }),
    ],
    requirements,
    10
  );

  assert.deepEqual(
    results.map((result) => result.property.id),
    ["property-1", "expensive"]
  );
  assert.ok(results[0].score > results[1].score);
});
