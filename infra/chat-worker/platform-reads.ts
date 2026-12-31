import { services, type Service } from "../../website/src/lib/integrations/chat-services.ts";
import { normalizeShopifyDomain } from "../../website/src/lib/integrations/shopify/domain.ts";

type Id = Exclude<Service, "gmail" | "google_calendar">;
type Row = Record<string, unknown>;
type Query = { url: string; collection?: string; subject: string; field: string; body?: object };

function query(id: Id, shop?: string): Query {
  switch (id) {
    case "google_drive":
      return {
        url: "https://www.googleapis.com/drive/v3/files?pageSize=10&orderBy=modifiedTime%20desc&q=trashed%3Dfalse&fields=files(name)",
        collection: "files",
        field: "name",
        subject: "Recent files",
      };
    case "youtube":
      return {
        url: "https://www.googleapis.com/youtube/v3/channels?mine=true&part=snippet&maxResults=10",
        collection: "items",
        field: "snippet.title",
        subject: "Channels",
      };
    case "google_analytics":
      return {
        url: "https://analyticsadmin.googleapis.com/v1beta/accountSummaries?pageSize=10",
        collection: "accountSummaries",
        field: "displayName",
        subject: "Analytics accounts",
      };
    case "github":
      return {
        url: "https://api.github.com/user/repos?sort=updated&per_page=10",
        collection: "",
        field: "full_name",
        subject: "Recently updated repositories",
      };
    case "linkedin":
      return { url: "https://api.linkedin.com/v2/userinfo", field: "name", subject: "Profile" };
    case "excel":
      return {
        url: "https://graph.microsoft.com/v1.0/me/drive/root/search(q='.xlsx')?$select=name&$top=10",
        collection: "value",
        field: "name",
        subject: "OneDrive workbook search",
      };
    case "facebook":
      return {
        url: "https://graph.facebook.com/v23.0/me/accounts?fields=name&limit=10",
        collection: "data",
        field: "name",
        subject: "Pages",
      };
    case "instagram":
      return {
        url: "https://graph.facebook.com/v23.0/me/accounts?fields=instagram_business_account{username}&limit=10",
        collection: "data",
        field: "instagram_business_account.username",
        subject: "Professional accounts on the first 10 Pages",
      };
    case "notion":
      return {
        url: "https://api.notion.com/v1/search",
        body: { page_size: 10, filter: { property: "object", value: "page" } },
        collection: "results",
        field: "id",
        subject: "Accessible page IDs",
      };
    case "slack":
      return {
        url: "https://slack.com/api/conversations.list?limit=10&types=public_channel",
        collection: "channels",
        field: "name",
        subject: "Public channels",
      };
    case "stripe":
      return {
        url: "https://api.stripe.com/v1/charges?limit=10",
        collection: "data",
        field: "status",
        subject: "Recent charge statuses",
      };
    case "razorpay":
      return {
        url: "https://api.razorpay.com/v1/payments?count=10",
        collection: "items",
        field: "status",
        subject: "Recent payment statuses",
      };
    case "shopify":
      if (!shop || shop !== normalizeShopifyDomain(shop)) throw Error("Invalid store");
      return {
        url: "https://" + shop + "/admin/api/2026-01/graphql.json",
        body: { query: "{ products(first: 10) { nodes { title } } }" },
        collection: "data.products.nodes",
        field: "title",
        subject: "Products",
      };
  }
}
function get(row: unknown, path: string): unknown {
  if (!path) return row;
  return path
    .split(".")
    .reduce<unknown>(
      (value, key) => (value && typeof value === "object" ? (value as Row)[key] : undefined),
      row,
    );
}
export async function readPlatform(id: Id, access: string, shop?: string) {
  const q = query(id, shop);
  const headers: Record<string, string> = { "User-Agent": "Rearvy", Accept: "application/json" };
  if (id === "shopify") headers["X-Shopify-Access-Token"] = access;
  else headers.Authorization = "Bearer " + access;
  if (id === "notion") headers["Notion-Version"] = "2022-06-28";
  if (q.body) headers["Content-Type"] = "application/json";
  const res = await fetch(q.url, {
    headers,
    redirect: "error",
    signal: AbortSignal.timeout(12000),
    ...(q.body ? { method: "POST", body: JSON.stringify(q.body) } : {}),
  });
  if (!res.ok) throw Error("Read unavailable");
  const result = (await res.json()) as Row;
  if (result.error || result.errors || result.ok === false) throw Error("Provider rejected read");
  const rows = q.collection === undefined ? [result] : get(result, q.collection);
  if (!Array.isArray(rows)) throw Error("Invalid response");
  const values = rows
    .slice(0, 10)
    .map((row) => get(row, q.field))
    .filter((v): v is string => typeof v === "string")
    .map((v) =>
      v
        .slice(0, 100)
        .replace(/[\r\n]/g, " ")
        .replace(/[\\*`_<>\[\]]/g, "\\$&"),
    );
  if (rows.length && !values.length && id !== "instagram") throw Error("No readable fields");
  return services[id] + " · " + q.subject + " (up to 10): " + (values.join(", ") || "None returned.");
}
