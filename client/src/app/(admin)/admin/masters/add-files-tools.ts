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
