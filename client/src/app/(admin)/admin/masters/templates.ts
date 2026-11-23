// Add templates (#784 part 3): the four template lists of a tenant (#782 `master-lists`). Not masters: each list is
// one table, replaced as a whole with If-Match, and its stock headers come from the server.

import type { MasterList } from "@/contracts";
import { API_BASE, toApiError } from "@/providers/data-provider";

import { csvCell, saveCsv } from "./grid-tools";

/** sbam_contracts.masters_v03.MasterListKey (the route takes it as a path string, so it is not generated). */
export type MasterListKey = "employees" | "customers" | "assets" | "systems";

/** Each list, and the Organisation column it fills (the header download sits on that column). */
export const TEMPLATES = [
  { key: "employees", label: "Employee list", field: "employees_roles" },
  { key: "customers", label: "Customers / Audience", field: "customers_audience" },
  { key: "assets", label: "Assets (Hardware)", field: "assets" },
  { key: "systems", label: "Systems / tools (Software)", field: "systems_tools" },
] as const satisfies readonly { key: MasterListKey; label: string; field: string }[];
export type Template = (typeof TEMPLATES)[number];

export const templateForField = (field: string): Template | undefined =>
  TEMPLATES.find((t) => t.field === field);

export type SavedList = { list: MasterList; etag: string };

/** One react-query key per list, shared by the picker, the list view and the upload. */
export const listQuery = (key: MasterListKey) => ({
  queryKey: ["master-list", key],
  queryFn: () => getList(key),
});

const url = (key: MasterListKey) => `${API_BASE}/admin/master-lists/${key}`;

/** GET a list with its ETag; a list never saved answers its stock headers, no rows, ETag "0". */
export async function getList(key: MasterListKey): Promise<SavedList> {
  const res = await fetch(url(key), { headers: { accept: "application/json" } });
  if (!res.ok) throw await toApiError(res);
  return { list: (await res.json()) as MasterList, etag: res.headers.get("etag") ?? '"0"' };
}

/** PUT the whole list with If-Match: a 412 means someone saved first, and nothing is overwritten. */
export async function putList(
  key: MasterListKey,
  list: MasterList,
  etag: string,
): Promise<SavedList> {
  const res = await fetch(url(key), {
    method: "PUT",
    body: JSON.stringify(list),
    headers: { accept: "application/json", "content-type": "application/json", "if-match": etag },
  });
  if (!res.ok) throw await toApiError(res);
  return { list: (await res.json()) as MasterList, etag: res.headers.get("etag") ?? etag };
}

/** The list as CSV, with the grid export's formula-injection guard on every cell. */
export const listCsv = (list: MasterList): string =>
  [list.headers, ...(list.rows ?? [])].map((row) => row.map(csvCell).join(",")).join("\r\n");

/** Downloads the current list (its rows included) as `<label>.csv`, generated in the browser. */
export async function downloadTemplate(t: Template): Promise<void> {
  const { list } = await getList(t.key);
  saveCsv(`${t.label.replace(/\s*\/\s*/g, " - ")}.csv`, listCsv(list)); // no "/" in a file name
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/** The list whose current headers share the most columns with `headers`; null when none share any. */
export function bestTemplate(
  headers: string[],
  current: Partial<Record<MasterListKey, string[]>>,
): Template | null {
  const want = new Set(headers.map(norm));
  let best: { t: Template; n: number } | null = null;
  for (const t of TEMPLATES) {
    const n = (current[t.key] ?? []).filter((h) => want.has(norm(h))).length;
    if (n && (!best || n > best.n)) best = { t, n };
  }
  return best?.t ?? null;
}
