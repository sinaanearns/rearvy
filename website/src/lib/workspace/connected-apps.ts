export type ConnectedWorkspaceAppStatus = "active" | "attention";

export type ConnectedWorkspaceApp = {
  id: string;
  sourceId: string;
  kind: "integration" | "website";
  name: string;
  detail: string;
  provider?: string;
  domain?: string;
  status: ConnectedWorkspaceAppStatus;
  lastSyncedAt?: string | null;
};

type RecordValue = Record<string, unknown>;

const PROVIDER_LABELS: Record<string, string> = {
  excel: "Excel",
  facebook: "Facebook",
  github: "GitHub",
  gmail: "Gmail",
  google_analytics: "Google Analytics",
  instagram: "Instagram",
  linkedin: "LinkedIn",
  notion: "Notion",
  razorpay: "Razorpay",
  shopify: "Shopify",
  slack: "Slack",
  stripe: "Stripe",
  youtube: "YouTube",
};

function isRecord(value: unknown): value is RecordValue {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function readString(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function getProviderLabel(provider: string) {
  const normalized = provider.trim().toLowerCase();
  if (PROVIDER_LABELS[normalized]) {
    return PROVIDER_LABELS[normalized];
  }

  return normalized
    .split(/[_-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function getStatus(value: unknown): ConnectedWorkspaceAppStatus {
  return value === "active" || value === true ? "active" : "attention";
}

function parseIntegration(value: unknown): ConnectedWorkspaceApp | null {
  if (!isRecord(value)) {
    return null;
  }

  const sourceId = readString(value.id);
  const provider = readString(value.provider);
  if (!sourceId || !provider) {
    return null;
  }

  const providerLabel = getProviderLabel(provider);
  const accountName = readString(value.accountName);

  return {
    id: "integration:" + sourceId,
    sourceId,
    kind: "integration",
    name: providerLabel,
    detail: accountName || providerLabel,
    provider,
    status: getStatus(value.status),
    lastSyncedAt: readString(value.lastSyncedAt),
  };
}

function parseWebsite(value: unknown): ConnectedWorkspaceApp | null {
  if (!isRecord(value)) {
    return null;
  }

  const sourceId = readString(value.id);
  const domain = readString(value.domain);
  if (!sourceId || !domain) {
    return null;
  }

  return {
    id: "website:" + sourceId,
    sourceId,
    kind: "website",
    name: readString(value.name) || domain,
    detail: domain,
    domain,
    status: getStatus(value.isActive),
    lastSyncedAt: readString(value.updatedAt),
  };
}

export function parseConnectedWorkspaceApps(payload: unknown): ConnectedWorkspaceApp[] {
  if (!isRecord(payload)) {
    return [];
  }

  const integrations = Array.isArray(payload.integrations)
    ? payload.integrations
        .map(parseIntegration)
        .filter((app): app is ConnectedWorkspaceApp => Boolean(app))
    : [];
  const websites = Array.isArray(payload.websites)
    ? payload.websites
        .map(parseWebsite)
        .filter((app): app is ConnectedWorkspaceApp => Boolean(app))
    : [];

  return [...integrations, ...websites].sort((left, right) => {
    const statusDelta = Number(right.status === "active") - Number(left.status === "active");
    if (statusDelta !== 0) {
      return statusDelta;
    }

    return left.name.localeCompare(right.name);
  });
}
