"use client";

// The masters search panel (#972 PR 3, after Admin_Masters SearchCommand.tsx, without cmdk): recent searches,
// suggested values, browse by field, and up to 8 matching rows; Enter on a row reveals it in the grid.

import { IconSearch, IconX } from "@tabler/icons-react";
import { useEffect, useMemo, useRef, useState } from "react";

import type { MasterColumn, MasterEntry } from "@/contracts";

import { matchesSearch, pushHistory, readHistory } from "./grid-tools";
import { cellText } from "./masters-api";

export type Category = { field: string; label: string; values: string[] };

/** Up to 4 few-valued columns (2-12 distinct values, most frequent first), the id column excluded. */
export function categories(rows: MasterEntry[], columns: MasterColumn[]): Category[] {
  const out: Category[] = [];
  for (const c of columns.slice(1)) {
    const seen = new Map<string, number>();
    for (const r of rows) {
      const v = cellText(r.payload[c.field]).trim();
      if (v) seen.set(v, (seen.get(v) ?? 0) + 1);
    }
    if (seen.size >= 2 && seen.size <= 12)
      out.push({
        field: c.field,
        label: c.header,
        values: [...seen].sort((a, b) => b[1] - a[1]).map(([v]) => v),
      });
  }
  return out.slice(0, 4);
}

/** 4 suggested searches: categorical values first, else short real cell values of the name column. */
export function suggestions(
  rows: MasterEntry[],
  columns: MasterColumn[],
  cats: Category[],
): string[] {
  const out: string[] = [];
  const add = (v: string) => v && !out.includes(v) && out.length < 4 && out.push(v);
  cats.forEach((c) => c.values.forEach(add));
  const name = columns[1] ?? columns[0];
  if (name)
    rows.forEach(
      (r) =>
        cellText(r.payload[name.field]).length <= 60 && add(cellText(r.payload[name.field]).trim()),
    );
  return out;
}

type Option = { key: string; label: string; meta?: string; run: () => void };

export function GridSearch({
  type,
  label,
  rows,
  columns,
  query,
  onQuery,
  onReveal,
}: {
  type: string;
  label: string;
  rows: MasterEntry[];
  columns: MasterColumn[];
  query: string;
  onQuery: (q: string) => void;
  onReveal: (e: MasterEntry) => void;
}) {
  const [open, setOpen] = useState(false);
  const [field, setField] = useState<Category | null>(null);
  const [active, setActive] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const away = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, []);
  const cats = useMemo(() => categories(rows, columns), [rows, columns]);
  const suggested = useMemo(() => suggestions(rows, columns, cats), [rows, columns, cats]);
  const name = columns[1] ?? columns[0];
  const title = (e: MasterEntry) =>
    (name && cellText(e.payload[name.field]).trim()) || e.stable_id || e.row_label;

  const pick = (q: string) => {
    onQuery(q);
    pushHistory(type, q);
    setOpen(false);
    setField(null);
  };
  const recent = open && !query.trim() ? readHistory(type).slice(0, 4) : [];
  const matches = query.trim() ? rows.filter((e) => matchesSearch(e, query)).slice(0, 8) : [];
  const groups: { heading: string; options: Option[] }[] = query.trim()
    ? [
        {
          heading: `${label} · ${matches.length} match${matches.length === 1 ? "" : "es"}`,
          options: matches.map((e) => ({
            key: e.id,
            label: title(e),
            meta: e.stable_id,
            run: () => {
              pick(query);
              onReveal(e);
            },
          })),
        },
      ]
    : [
        {
          heading: "Recent searches",
          options: recent.map((h) => ({ key: `h:${h}`, label: h, run: () => pick(h) })),
        },
        {
          heading: "Suggested searches",
          options: suggested.map((s) => ({ key: `s:${s}`, label: s, run: () => pick(s) })),
        },
        {
          heading: field ? `Browse by field · ${field.label}` : "Browse by field",
          options: field
            ? field.values
                .slice(0, 8)
                .map((v) => ({ key: `v:${v}`, label: v, meta: field.label, run: () => pick(v) }))
            : cats.map((c) => ({
                key: `f:${c.field}`,
                label: c.label,
                meta: "→",
                run: () => setField(c),
              })),
        },
      ].filter((g) => g.options.length);
  const flat = groups.flatMap((g) => g.options);

  return (
    <div className="gs" ref={box}>
      <div className="gs-input">
        <IconSearch size={15} aria-hidden />
        <input
          role="combobox"
          aria-label={`Search ${label}`}
          aria-expanded={open}
          aria-controls="gs-panel"
          aria-activedescendant={open && flat[active] ? `gs-${active}` : undefined}
          placeholder={`Search ${label}...`}
          value={query}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            onQuery(e.target.value);
            setOpen(true);
            setActive(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") return setOpen(false);
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              setOpen(true);
              const step = e.key === "ArrowDown" ? 1 : -1;
              setActive((i) => (flat.length ? (i + step + flat.length) % flat.length : 0));
            }
            if (e.key === "Enter" && open && flat[active]) {
              e.preventDefault();
              flat[active].run();
            }
          }}
        />
        {query && (
          <button
            type="button"
            className="gs-clear"
            aria-label="Clear search"
            onClick={() => onQuery("")}
          >
            <IconX size={14} aria-hidden />
          </button>
        )}
      </div>
      {open && (
        <div id="gs-panel" className="gs-panel" role="listbox" aria-label={`${label} search`}>
          {groups.map((g) => (
            <div key={g.heading} role="group" aria-label={g.heading}>
              <p className="gs-heading">{g.heading}</p>
              {g.options.map((o) => {
                const i = flat.indexOf(o);
                return (
                  <div
                    key={o.key}
                    id={`gs-${i}`}
                    role="option"
                    aria-selected={i === active}
                    className={`gs-option${i === active ? " on" : ""}`}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={o.run}
                  >
                    <span>{o.label}</span>
                    {o.meta && <small>{o.meta}</small>}
                  </div>
                );
              })}
            </div>
          ))}
          {!flat.length && (
            <p className="gs-empty">
              {query.trim() ? "No matching rows" : `Type to search ${label}`}
            </p>
          )}
          {matches.length > 0 && (
            <p className="gs-note">Enter or click a result to reveal its row</p>
          )}
          <p className="gs-foot">↑ ↓ Navigate · Enter Select · Esc Close</p>
        </div>
      )}
    </div>
  );
}
