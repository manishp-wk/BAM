"use client";

import { IconArrowLeft } from "@tabler/icons-react";
import { useCustom, useList } from "@refinedev/core";
import Link from "next/link";
import { useState } from "react";

import type { MasterDocumentOut, MasterEntry, MasterType, MasterTypes } from "@/contracts";
import type { ApiError } from "@/providers/data-provider";

import { AddFiles, AddTemplates } from "./add-entry-points";
import { MasterInfo } from "./master-info";
import {
  DOCUMENTS,
  entriesResource,
  MASTERS,
  scopeQuery,
  TIPS,
  type MasterSlug,
} from "./masters-api";
import "./masters.css";

/** The master types behind each tree item, for its row count and its ⓘ field guide. */
const TYPES: Record<MasterSlug, MasterType[]> = {
  organization: ["ORGANIZATION"],
  rules: ["RULES"],
  skills: ["SKILLS"],
  tools: ["TOOLING", "AGENTS"],
  documents: [],
};
const TREE: { slug: MasterSlug; nested?: MasterSlug }[] = [
  { slug: "organization", nested: "rules" },
  { slug: "skills" },
  { slug: "tools" },
  { slug: "documents" },
];

/** A list's row count, from the same query (and so the same cache) the master's grid uses. */
function useCount(type: MasterType, projectId?: string): number | undefined {
  const { result } = useList<MasterEntry, ApiError>({
    resource: entriesResource(type),
    pagination: { mode: "off" },
    meta: { query: scopeQuery(projectId) },
  });
  return result.data ? (result.total ?? result.data.length) : undefined;
}

/**
 * NAVIGATE in Admin Masters (#972 PR 2, after the approved Admin_Masters sidebar): back to the projects, Add files
 * and Add templates, and the Masters tree with a row count and an ⓘ field guide per master.
 */
export function MastersNav({
  base,
  master,
  projectId,
  projectName,
  layout,
}: {
  base: string;
  master: MasterSlug;
  projectId?: string;
  projectName?: string;
  layout?: MasterTypes;
}) {
  const [open, setOpen] = useState(true);
  const totals: Partial<Record<MasterType, number>> = {
    ORGANIZATION: useCount("ORGANIZATION", projectId),
    RULES: useCount("RULES", projectId),
    SKILLS: useCount("SKILLS", projectId),
    TOOLING: useCount("TOOLING", projectId),
    AGENTS: useCount("AGENTS", projectId),
  };
  const docs = useCustom<{ items: MasterDocumentOut[] }, ApiError>({
    url: DOCUMENTS,
    method: "get",
  });
  const count = (slug: MasterSlug) =>
    slug === "documents"
      ? docs.result.data?.items?.length
      : TYPES[slug].reduce<number | undefined>(
          (n, t) => (totals[t] === undefined ? n : (n ?? 0) + (totals[t] ?? 0)),
          undefined,
        );
  const infos = (slug: MasterSlug) =>
    layout?.types.filter((t) => TYPES[slug].includes(t.master_type)) ?? [];
  const readme = (layout?.readme.rows ?? []) as (string | null)[][];

  const item = (slug: MasterSlug) => {
    const own = infos(slug);
    const n = count(slug);
    return (
      <div className={`mt-branch${slug === master ? " on" : ""}`}>
        <Link
          href={`${base}/${slug}`}
          className="mt-item"
          aria-current={slug === master ? "page" : undefined}
          title={MASTERS[slug]}
        >
          <span className="mt-label">{MASTERS[slug]}</span>
          {n !== undefined && (
            <small className="mt-count" title={`${n} rows`}>
              {n}
            </small>
          )}
        </Link>
        <MasterInfo
          name={MASTERS[slug]}
          summary={TIPS[slug]}
          rows={readme.filter((r) => own.some((i) => i.tab === r[0]))}
          columns={own.flatMap((i) => i.columns)}
        />
      </div>
    );
  };

  return (
    <nav aria-label="Masters" className="mt">
      <Link href="/admin/masters" className="mt-back">
        <IconArrowLeft size={14} aria-hidden /> All projects
      </Link>
      <strong className="mt-scope" title={projectName}>
        {projectName ?? "Tenant masters"}
      </strong>
      <div className="mt-add">
        <AddFiles projectId={projectId} />
        <AddTemplates base={base} />
      </div>
      <div className="mt-root">
        <button
          type="button"
          className="mt-toggle"
          aria-expanded={open}
          aria-controls="masters-branches"
          onClick={() => setOpen((o) => !o)}
        >
          <span aria-hidden>{open ? "▾" : "▸"}</span> Masters
        </button>
        <MasterInfo name="Masters" summary={TIPS.masters} rows={readme} />
      </div>
      {open && (
        <ul id="masters-branches" className="mt-branches">
          {TREE.map(({ slug, nested }) => (
            <li key={slug}>
              {item(slug)}
              {nested && <ul className="mt-branches mt-nested">{<li>{item(nested)}</li>}</ul>}
            </li>
          ))}
        </ul>
      )}
    </nav>
  );
}
