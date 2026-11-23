import { PageHead } from "@/components/shell/page-head";
import { EmptyState } from "@/components/ui-kit";

export const metadata = { title: "Tenants" };

export default function TenantsPage() {
  return (
    <PageHead kicker="Admin" title="Tenants" hint="The tenants on this platform">
      <EmptyState message="No tenants yet." />
    </PageHead>
  );
}
