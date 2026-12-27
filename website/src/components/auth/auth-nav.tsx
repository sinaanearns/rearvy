"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { SkyNav } from "@/components/public/sky/sky-nav";
import { authSwitchHref, resolveAuthRedirect } from "@/lib/auth/sign-in-flow";

const authNavLinks = [
  { href: "/download", label: "Download" },
];

export function AuthNav() {
  const showSignup = usePathname() === "/login";
  const params = useSearchParams();
  const redirect = resolveAuthRedirect(params.get("redirect"));
  const claimShop = params.get("claim_shop");

  return (
    <SkyNav
      links={authNavLinks}
      signIn={{
        href: authSwitchHref(showSignup ? "/signup" : "/login", redirect, claimShop),
        label: showSignup ? "Sign up" : "Sign in",
      }}
    />
  );
}
