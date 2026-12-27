"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

import { isElectron } from "@/lib/utils/env";

/** Inside the desktop app there is nothing to download, so send people to sign in. */
export function DesktopAppRedirect() {
  const router = useRouter();

  useEffect(() => {
    if (isElectron()) {
      router.replace("/login");
    }
  }, [router]);

  return null;
}
