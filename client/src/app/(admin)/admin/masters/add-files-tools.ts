// Add files (#784 part 2): the pure parts of the flow, so they are tested without the dialog.

import type { MasterType, MasterTypeInfo, ParsedSheet } from "@/contracts";

/** Tables are parsed by the server (`POST admin/masters/parse`); everything else is a master document. */
export const TABLE_EXTENSIONS = [".xlsx", ".csv", ".json"];
export const isTable = (name: string) =>
  TABLE_EXTENSIONS.some((ext) => name.toLowerCase().endsWith(ext));

/** Below this share of matching headers a table starts unticked: the Admin maps it by hand first. */
export const READY_SCORE = 60;
/** The bulk route's row limit (MAX_BULK_ROWS in sbam_contracts.masters_v03). */
export const MAX_IMPORT_ROWS = 5_000;

/** The masters a table can go to: every editable one (Filetype is frozen). */
export const targetsOf = (types: MasterTypeInfo[]) => types.filter((t) => t.editable);

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Header -> payload field ("" = ignored), each field used once, matched on the column's header or field. */
export type Mapping = Record<string, string>;

export function autoMap(headers: string[], info: MasterTypeInfo): Mapping {
  const used = new Set<string>();
  const out: Mapping = {};
  for (const header of headers) {
    const key = norm(header);
    const column = info.columns.find(
      (c) => !used.has(c.field) && key && (norm(c.header) === key || norm(c.field) === key),
    );
    if (column) used.add(column.field);
    out[header] = column?.field ?? "";
  }
  return out;
}

/** The share of the sheet's headers that map onto the master's columns, 0-100. */
export const matchScore = (headers: string[], mapping: Mapping) =>
  headers.length
    ? Math.round((100 * headers.filter((h) => mapping[h]).length) / headers.length)
    : 0;

/** The master whose columns match most of the headers (the first one on a tie), with its mapping. */
export function suggest(
  sheet: ParsedSheet,
  types: MasterTypeInfo[],
): { type: MasterType; mapping: Mapping; score: number } | null {
  let best: { type: MasterType; mapping: Mapping; score: number } | null = null;
  for (const info of targetsOf(types)) {
    const mapping = autoMap(sheet.headers, info);
    const score = matchScore(sheet.headers, mapping);
    if (!best || score > best.score) best = { type: info.master_type, mapping, score };
  }
  return best;
}

/** Why a sheet can't be imported here, or null. A truncated table is never imported in part. */
export function blocked(sheet: ParsedSheet): string | null {
  if (sheet.row_count > MAX_IMPORT_ROWS)
    return `${sheet.row_count} rows: over the ${MAX_IMPORT_ROWS.toLocaleString("en")}-row import limit, use Import workbook`;
  if (!sheet.row_count) return "No rows to import";
  return null;
}

/** The sheet's rows as bulk rows: payload field -> cell text, ignored columns left out. */
export function mapRows(
  rows: Record<string, string | undefined>[],
  mapping: Mapping,
): Record<string, string>[] {
  const pairs = Object.entries(mapping).filter(([, field]) => field);
  return rows.map((row) =>
    Object.fromEntries(pairs.map(([header, field]) => [field, row[header] ?? ""])),
  );
}

/** The summary line of the Mapping step. */
export function summary(tables: { score: number; blocked: string | null }[]): string {
  const ready = tables.filter((t) => !t.blocked && t.score >= READY_SCORE).length;
  return `${tables.length} table${tables.length === 1 ? "" : "s"} · ${ready} ready · ${tables.length - ready} need mapping`;
}

// --- Import agents / skills (#784 part 4) ------------------------------------------------------

export type ImportMaster = "AGENTS" | "SKILLS";
export type Kind = "Agent" | "Assistant";
type Row = Record<string, string | undefined>;

const asKind = (v = ""): Kind | null =>
  /assist/i.test(v) ? "Assistant" : /agent/i.test(v) ? "Agent" : null;
const typeHeader = (row: Row) => Object.keys(row).find((h) => norm(h) === "type");

/** A row's kind from the column mapped to `kind`, else a Type column that says Agent or Assistant; null = not in the file. */
export function detectKind(row: Row, mapping: Mapping): Kind | null {
  const kindHeader = Object.keys(mapping).find((h) => mapping[h] === "kind");
  const type = typeHeader(row);
  return asKind(kindHeader && row[kindHeader]) ?? asKind(type && row[type]);
}

/** What the found list shows per row: the name, and a short description. */
const SHOWN: Record<ImportMaster, { name: string; detail: string[] }> = {
  AGENTS: { name: "agent_name", detail: ["reference", "tools", "type", "model"] },
  SKILLS: { name: "skill", detail: ["instruction", "outcome"] },
};
export function shown(master: ImportMaster, row: Row, mapping: Mapping) {
  const [mapped] = mapRows([row], mapping);
  const { name, detail } = SHOWN[master];
  return {
    name: mapped?.[name] || "(no name)",
    detail: detail.map((f) => mapped?.[f]).find(Boolean) ?? "",
  };
}

/**
 * The bulk rows of the ticked items: their mapped columns; for agents also `kind` and `source`
 * ("Imported · <file>"). Ids stay as the file has them: a blank one is assigned by the server (#782).
 */
export function importRows(
  master: ImportMaster,
  items: { row: Row; kind: Kind }[],
  mapping: Mapping,
  fileName: string,
): Record<string, string>[] {
  return items.map(({ row, kind }) => {
    const [out] = mapRows([row], mapping) as [Record<string, string>];
    if (master !== "AGENTS") return out;
    const type = typeHeader(row);
    // a Type column that only said Agent / Assistant was the kind, not the agent's type
    if (type && mapping[type] === "type" && asKind(row[type])) delete out.type;
    return { ...out, kind, source: `Imported · ${fileName}` };
  });
}
