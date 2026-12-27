import { redirect } from "next/navigation";

/** This public page was removed; old links land on the homepage. */
export default function RemovedPublicPage() {
  redirect("/");
}
