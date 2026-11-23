import { redirect } from "next/navigation";

// Organisations is the default master, as in the approved UI (#972).
export default function TenantMastersPage() {
  redirect("/admin/masters/tenant/organization");
}
