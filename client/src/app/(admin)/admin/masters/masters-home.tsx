"use client";

// Admin Masters home (#869): the tenant's projects as a repo-style list, with the tenant masters on top.

import { SearchOutlined } from "@ant-design/icons";
import { useList } from "@refinedev/core";
import { IconDatabase, IconFolder } from "@tabler/icons-react";
import { Checkbox, Input } from "antd";
import dayjs from "dayjs";
import Link from "next/link";
import { useMemo, useState } from "react";

import { PageHead } from "@/components/shell/page-head";
import { ApiErrorState, EmptyState, LoadingState, Meta, StatusPill } from "@/components/ui-kit";
import type { Project } from "@/contracts";
import type { ApiError } from "@/providers/data-provider";

import "./masters.css";

export function MastersHome() {
  const [search, setSearch] = useState("");
  const [archived, setArchived] = useState(false);
  const { result, query } = useList<Project, ApiError>({
    resource: "admin/projects",
    pagination: { mode: "off" },
  });
  const projects = useMemo(() => result.data ?? [], [result.data]);
  const rows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return projects
      .filter((p) => archived || p.status !== "ARCHIVED")
      .filter(
        (p) =>
          !needle ||
          p.name.toLowerCase().includes(needle) ||
          (p.client_name ?? "").toLowerCase().includes(needle),
      )
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  }, [projects, search, archived]);

  let body;
  if (query.isLoading) body = <LoadingState />;
  else if (query.isError) {
    body = <ApiErrorState error={query.error} onRetry={() => query.refetch()} />;
  } else if (!projects.length) {
    body = (
      <EmptyState
        message="No projects yet. Create one under Admin, then manage its masters here."
        action={<Link href="/admin/projects">Go to Admin: Projects</Link>}
      />
    );
  } else if (!rows.length) {
    body = <EmptyState message="No projects match your search." />;
  } else {
    body = (
      <ul aria-label="Projects" className="mh-list">
        {rows.map((p) => (
          <li key={p.id}>
            <Link href={`/admin/masters/projects/${p.id}`} className="mh-card">
              <IconFolder size={18} aria-hidden />
              <span className="mh-main">
                <span className="mh-name">{p.name}</span>
                <Meta>
                  {p.client_name ? `${p.client_name} · ` : ""}Updated{" "}
                  {dayjs(p.updated_at).format("D MMM YYYY, HH:mm")}
                </Meta>
              </span>
              {p.status === "ARCHIVED" ? (
                <StatusPill tone="muted">Archived</StatusPill>
              ) : (
                <StatusPill tone="ok">Active</StatusPill>
              )}
            </Link>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <PageHead
      kicker="Admin Masters"
      title="Projects"
      hint="Pick a project to manage its masters, or open the tenant masters"
    >
      <Link href="/admin/masters/tenant" className="mh-card mh-pinned">
        <IconDatabase size={20} aria-hidden />
        <span className="mh-main">
          <span className="mh-name">Tenant masters</span>
          <Meta>Organisations, rules, agents and skills shared by every project</Meta>
        </span>
      </Link>
      <div className="mh-tools">
        <Input
          allowClear
          prefix={<SearchOutlined />}
          placeholder="Search projects..."
          aria-label="Search projects"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          style={{ width: 340, maxWidth: "100%" }}
        />
        <Checkbox checked={archived} onChange={(e) => setArchived(e.target.checked)}>
          Show archived
        </Checkbox>
      </div>
      {body}
    </PageHead>
  );
}
