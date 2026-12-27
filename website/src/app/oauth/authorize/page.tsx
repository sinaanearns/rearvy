import { authorizationRequest } from "@/lib/partner-apps/contracts";
import { resolveOidcClientForAuthorize } from "@/lib/partner-apps/oidc-clients";
import { AuthorizePartner } from "./authorize-partner";

export default async function Page({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const parsed = authorizationRequest.safeParse(await searchParams);
  const partner = parsed.success
    ? await resolveOidcClientForAuthorize(parsed.data.client_id, parsed.data.redirect_uri)
    : null;
  if (!parsed.success || !partner) {
    return <main className="mx-auto max-w-md p-8"><h1>Partner sign-in request is invalid or unavailable.</h1></main>;
  }
  return <AuthorizePartner name={partner.name} request={parsed.data} />;
}
