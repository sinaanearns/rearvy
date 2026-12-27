# Personal and business context

Settings no longer includes the Personal Information or Business Details forms.
Users can volunteer facts during normal chat and ask Rearvy to correct them.
The existing automatic memory extractor and saveMemory tool retain lasting
facts over time; chat instructions prohibit a required profile interview or
confirmation of ordinary memory storage. Missing details remain unknown.

Explicit profile changes use the existing owner-scoped updateProfile tool,
including messaging handles, with only the requested fields merged. Handle
normalization and availability checks match the profile API. Unsafe avatar
URLs are rejected and profile links use the existing URL normalizer.

The selected Plan & Billing heading is removed; subscription controls remain.
Promotional access-code redemption has been removed from settings, the billing
API and environment configuration. Upgrades use the existing checkout flow.
Wallet settings save only wallet fields. The profile API preserves omitted
fields so wallet saves cannot overwrite details updated through conversation.
Existing stored profile and memory records are preserved.

Validation covers partial updates, explicit clearing, authenticated ownership,
username availability, unsafe photos, existing automatic memory extraction,
and conversational instructions across all response modes.
