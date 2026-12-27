import { redirect } from "next/navigation";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** Connecting tools now lives in Settings > Accounts; OAuth results in the query string travel with the redirect. */
export default async function IntegrationsRedirect({ searchParams }: { searchParams: SearchParams }) {
  const params = new URLSearchParams({ tab: "accounts" });
  for (const [key, value] of Object.entries(await searchParams)) {
    if (key === "tab") continue;
    const first = Array.isArray(value) ? value[0] : value;
    if (first !== undefined) params.set(key, first);
  }
  redirect(`/settings?${params.toString()}`);
}
