import { redirect } from "next/navigation";

/** The sample's old Discover section is Vendors in the live menu (ADR-042, RD-03B). */
export default function PreviewDiscoverPage() {
  redirect("/preview/vendors");
}
