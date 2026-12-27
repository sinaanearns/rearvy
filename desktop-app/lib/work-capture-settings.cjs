"use strict";

const MAX_APPS = 50;

function cleanApps(value) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((item) => typeof item === "string").map((item) => item.trim()).filter((item) => item && item.length <= 80))].slice(
    0,
    MAX_APPS
  );
}

function cleanIso(value) {
  return typeof value === "string" && !Number.isNaN(Date.parse(value)) ? value : null;
}

/**
 * Validates the capture settings the renderer pushes in. Anything malformed is
 * treated as "no settings", which stops capture, because a bad payload must
 * never be read as permission to record.
 */
function cleanWorkCaptureSettings(payload) {
  if (!payload || typeof payload !== "object") return null;
  const business = payload.business;
  const person = payload.person;
  if (!business || typeof business !== "object" || !person || typeof person !== "object") return null;
  if (typeof business.enabled !== "boolean") return null;
  if (!Number.isInteger(business.noticeVersion) || business.noticeVersion < 1) return null;
  const acknowledged = person.acknowledgedNoticeVersion;
  if (acknowledged !== null && !(Number.isInteger(acknowledged) && acknowledged >= 1)) return null;

  return {
    business: {
      enabled: business.enabled,
      noticeVersion: business.noticeVersion,
      excludedApps: cleanApps(business.excludedApps),
    },
    person: {
      acknowledgedNoticeVersion: acknowledged,
      pausedUntil: cleanIso(person.pausedUntil),
      excludedApps: cleanApps(person.excludedApps),
    },
  };
}

module.exports = { cleanWorkCaptureSettings };
