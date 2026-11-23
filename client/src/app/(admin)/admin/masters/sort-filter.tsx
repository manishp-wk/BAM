"use client";

// The column filter popup of the masters grid (#972 PR 3, after Admin_Masters SortFilter.tsx): Sort A-Z / Z-A, a
// match type and a text box. A cell is plain text: the match is a case-insensitive comparison, nothing else.

import { useGridFilter, type CustomFilterProps } from "ag-grid-react";
import { useEffect, useState } from "react";

export type SortFilterModel = { type: MatchType; text: string } | null;
export type MatchType = (typeof MATCH_TYPES)[number][0];

export const MATCH_TYPES = [
  ["contains", "Contains"],
  ["notContains", "Does not contain"],
  ["equals", "Equals"],
  ["notEqual", "Does not equal"],
  ["startsWith", "Begins with"],
  ["endsWith", "Ends with"],
  ["blank", "Blank"],
  ["notBlank", "Not blank"],
] as const;

/** Whether a cell value passes one match type (blank ones ignore the text). */
export function passes(type: MatchType, text: string, raw: unknown): boolean {
  const value = String(raw ?? "").toLowerCase();
  const needle = text.toLowerCase();
  if (type === "blank") return !value.trim();
  if (type === "notBlank") return !!value.trim();
  if (!needle) return true;
  switch (type) {
    case "equals":
      return value === needle;
    case "notEqual":
      return value !== needle;
    case "startsWith":
      return value.startsWith(needle);
    case "endsWith":
      return value.endsWith(needle);
    case "notContains":
      return !value.includes(needle);
    default:
      return value.includes(needle);
  }
}

export function SortFilter({
  model,
  onModelChange,
  getValue,
  api,
  column,
}: CustomFilterProps<unknown, unknown, SortFilterModel>) {
  const [type, setType] = useState<MatchType>(model?.type ?? "contains");
  const [text, setText] = useState(model?.text ?? "");
  const [sort, setSort] = useState(column.getSort());
  useEffect(() => {
    const sync = () => setSort(column.getSort());
    api.addEventListener("sortChanged", sync);
    return () => api.removeEventListener("sortChanged", sync);
  }, [api, column]);
  useGridFilter({
    doesFilterPass: ({ node }) => !model || passes(model.type, model.text, getValue(node)),
  });

  const apply = (t: MatchType, x: string) =>
    onModelChange(!x && t !== "blank" && t !== "notBlank" ? null : { type: t, text: x });
  const sortBy = (dir: "asc" | "desc") =>
    api.applyColumnState({
      state: [{ colId: column.getColId(), sort: sort === dir ? null : dir }],
      defaultState: { sort: null },
    });
  const noText = type === "blank" || type === "notBlank";

  return (
    <div className="sort-filter">
      <div className="sf-sort" role="group" aria-label="Sort">
        {(["asc", "desc"] as const).map((dir) => (
          <button
            key={dir}
            type="button"
            className={sort === dir ? "on" : ""}
            aria-pressed={sort === dir}
            onClick={() => sortBy(dir)}
          >
            {dir === "asc" ? "Sort A-Z" : "Sort Z-A"}
          </button>
        ))}
      </div>
      <select
        aria-label="Match type"
        value={type}
        onChange={(e) => {
          const t = e.target.value as MatchType;
          setType(t);
          apply(t, text);
        }}
      >
        {MATCH_TYPES.map(([v, label]) => (
          <option key={v} value={v}>
            {label}
          </option>
        ))}
      </select>
      {!noText && (
        <input
          type="text"
          placeholder="Filter…"
          aria-label="Filter"
          value={text}
          autoFocus
          onChange={(e) => {
            setText(e.target.value);
            apply(type, e.target.value);
          }}
        />
      )}
    </div>
  );
}
