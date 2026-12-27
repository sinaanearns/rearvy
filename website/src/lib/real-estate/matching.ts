import type {
  RealEstateContactRequirements,
  RealEstateListingType,
  RealEstateProperty,
  RealEstatePropertyStatus,
} from "@/lib/firebase/schema";

export type RealEstatePropertySearchFilters = {
  query?: string | null;
  listingType?: RealEstateListingType | null;
  status?: RealEstatePropertyStatus | null;
  city?: string | null;
  propertyType?: string | null;
  currency?: string | null;
  minPrice?: number | null;
  maxPrice?: number | null;
  minBedrooms?: number | null;
  minBathrooms?: number | null;
  requiredAmenities?: string[];
};

export type RealEstatePropertyMatch = {
  property: RealEstateProperty;
  score: number;
  reasons: string[];
  gaps: string[];
};

function normalize(value: string) {
  return value.trim().toLowerCase();
}

function includesNormalized(haystack: string, needle: string) {
  return normalize(haystack).includes(normalize(needle));
}

function propertySearchText(property: RealEstateProperty) {
  return [
    property.title,
    property.property_type,
    property.address_line,
    property.city,
    property.region || "",
    property.country,
    ...property.amenities,
  ]
    .join(" ")
    .toLowerCase();
}

export function propertyMatchesSearch(
  property: RealEstateProperty,
  filters: RealEstatePropertySearchFilters
) {
  if (property.deleted_at) return false;
  if (filters.listingType && property.listing_type !== filters.listingType) {
    return false;
  }
  if (filters.status && property.status !== filters.status) return false;
  if (filters.city && !includesNormalized(property.city, filters.city)) {
    return false;
  }
  if (
    filters.propertyType &&
    normalize(property.property_type) !== normalize(filters.propertyType)
  ) {
    return false;
  }
  if (filters.currency && property.currency !== filters.currency.toUpperCase()) {
    return false;
  }
  if (typeof filters.minPrice === "number" && property.price < filters.minPrice) {
    return false;
  }
  if (typeof filters.maxPrice === "number" && property.price > filters.maxPrice) {
    return false;
  }
  if (
    typeof filters.minBedrooms === "number" &&
    (property.bedrooms === null || property.bedrooms < filters.minBedrooms)
  ) {
    return false;
  }
  if (
    typeof filters.minBathrooms === "number" &&
    (property.bathrooms === null || property.bathrooms < filters.minBathrooms)
  ) {
    return false;
  }

  const requiredAmenities = filters.requiredAmenities || [];
  const propertyAmenities = new Set(property.amenities.map(normalize));
  if (
    requiredAmenities.some(
      (amenity) => !propertyAmenities.has(normalize(amenity))
    )
  ) {
    return false;
  }

  if (filters.query) {
    return propertySearchText(property).includes(normalize(filters.query));
  }

  return true;
}

function addCriterion(
  matches: boolean,
  weight: number,
  reason: string,
  gap: string,
  state: { earned: number; possible: number; reasons: string[]; gaps: string[] }
) {
  state.possible += weight;
  if (matches) {
    state.earned += weight;
    state.reasons.push(reason);
  } else {
    state.gaps.push(gap);
  }
}

export function scorePropertyMatch(
  property: RealEstateProperty,
  requirements: RealEstateContactRequirements
): RealEstatePropertyMatch {
  const state = {
    earned: 0,
    possible: 0,
    reasons: [] as string[],
    gaps: [] as string[],
  };

  if (requirements.transaction_type) {
    const expectedListingType =
      requirements.transaction_type === "buy" ? "sale" : "rent";
    addCriterion(
      property.listing_type === expectedListingType,
      20,
      `Available to ${requirements.transaction_type}`,
      `Listing is for ${property.listing_type}`,
      state
    );
  }

  if (requirements.property_types.length > 0) {
    const allowedTypes = new Set(requirements.property_types.map(normalize));
    addCriterion(
      allowedTypes.has(normalize(property.property_type)),
      15,
      `${property.property_type} matches the requested property type`,
      `Property type is ${property.property_type}`,
      state
    );
  }

  if (requirements.locations.length > 0) {
    const locationText = [
      property.address_line,
      property.city,
      property.region || "",
      property.country,
    ]
      .join(" ")
      .toLowerCase();
    const locationMatch = requirements.locations.some((location) =>
      locationText.includes(normalize(location))
    );
    addCriterion(
      locationMatch,
      20,
      `Located in ${property.city}`,
      `Location is ${property.city}, ${property.country}`,
      state
    );
  }

  if (
    requirements.currency ||
    requirements.min_price !== null ||
    requirements.max_price !== null
  ) {
    const currencyMatches =
      !requirements.currency ||
      property.currency === requirements.currency.toUpperCase();
    const aboveMinimum =
      requirements.min_price === null || property.price >= requirements.min_price;
    const belowMaximum =
      requirements.max_price === null || property.price <= requirements.max_price;
    addCriterion(
      currencyMatches && aboveMinimum && belowMaximum,
      25,
      "Price is within the requested budget",
      !currencyMatches
        ? `Price uses ${property.currency}, not ${requirements.currency}`
        : "Price is outside the requested budget",
      state
    );
  }

  if (requirements.min_bedrooms !== null) {
    addCriterion(
      property.bedrooms !== null &&
        property.bedrooms >= requirements.min_bedrooms,
      8,
      `${property.bedrooms} bedroom${property.bedrooms === 1 ? "" : "s"}`,
      "Does not meet the bedroom requirement",
      state
    );
  }

  if (requirements.min_bathrooms !== null) {
    addCriterion(
      property.bathrooms !== null &&
        property.bathrooms >= requirements.min_bathrooms,
      5,
      `${property.bathrooms} bathroom${property.bathrooms === 1 ? "" : "s"}`,
      "Does not meet the bathroom requirement",
      state
    );
  }

  if (requirements.required_amenities.length > 0) {
    const available = new Set(property.amenities.map(normalize));
    const matched = requirements.required_amenities.filter((amenity) =>
      available.has(normalize(amenity))
    );
    const allMatch = matched.length === requirements.required_amenities.length;
    addCriterion(
      allMatch,
      7,
      `Includes ${matched.join(", ")}`,
      `Missing ${requirements.required_amenities
        .filter((amenity) => !available.has(normalize(amenity)))
        .join(", ")}`,
      state
    );
  }

  const score =
    state.possible === 0
      ? 0
      : Math.round((state.earned / state.possible) * 100);

  return {
    property,
    score,
    reasons: state.reasons,
    gaps: state.gaps,
  };
}

export function rankPropertyMatches(
  properties: RealEstateProperty[],
  requirements: RealEstateContactRequirements,
  limit: number
) {
  const expectedListingType =
    requirements.transaction_type === "buy"
      ? "sale"
      : requirements.transaction_type === "rent"
        ? "rent"
        : null;

  return properties
    .filter(
      (property) =>
        !property.deleted_at &&
        property.status === "active" &&
        (!expectedListingType || property.listing_type === expectedListingType)
    )
    .map((property) => scorePropertyMatch(property, requirements))
    .sort((a, b) => b.score - a.score || a.property.price - b.property.price)
    .slice(0, limit);
}
