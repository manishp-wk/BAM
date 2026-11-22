import { notFound, redirect } from "next/navigation";

import { isUuid } from "@/lib/roles";

// Organisations is the default master, as in the approved UI (#972).
export default async function ProjectMastersPage({
  params,
}: {
  params: Promise<{ projectId: string }>;
}) {
  const { projectId } = await params;
  if (!isUuid(projectId)) notFound();
  redirect(`/admin/masters/projects/${projectId}/organization`);
}
