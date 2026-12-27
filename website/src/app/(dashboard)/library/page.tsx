import type { Metadata } from "next";

import { ClipLibrary } from "@/components/library/clip-library";

export const metadata: Metadata = {
  title: "Clip Library",
  description: "Vertical clips Rearvy cut from your long-form videos.",
};

export default function LibraryPage() {
  return <ClipLibrary />;
}
