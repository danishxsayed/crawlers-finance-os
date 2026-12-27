import { redirect } from "next/navigation";

/** Old Clerk route — kept only to forward bookmarks. */
export default function OldSignIn() {
  redirect("/login");
}
