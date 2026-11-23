import { notFound } from "next/navigation";

import { isUuid } from "@/lib/roles";

import { isMasterSlug } from "../../../masters-api";
import { ProjectMasters } from "../../../project-masters";

export const metadata = { title: "Project masters" };

// Admin-only: (admin)/layout.tsx renders Forbidden for non-admins before this page (or its requests) runs.
export default async function ProjectMasterPage({
  params,
}: {
  params: Promise<{ projectId: string; master: string }>;
}) {
  const { projectId, master } = await params;
  if (!isUuid(projectId) || !isMasterSlug(master)) notFound();
  return <ProjectMasters projectId={projectId} master={master} />;
}
