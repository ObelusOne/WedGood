import { redirect } from "next/navigation";

/** The live menu retired More (ADR-042); its packages moved to Share and its settings to Settings. */
export default function PreviewMorePage() {
  redirect("/preview");
}
