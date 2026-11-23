"use client";

import { useRef, useState, type CSSProperties } from "react";

import type { MasterColumn } from "@/contracts";

type Row = readonly (string | null)[];

/**
 * The ⓘ popover of a master (#972, after Admin_Masters MasterInfo.tsx): opens on hover (180 ms close delay), focus
 * or click and closes on Esc. It shows the summary, the README rows and a field guide of every column.
 */
export function MasterInfo({
  name,
  summary,
  rows = [],
  columns = [],
}: {
  name: string;
  summary: string;
  rows?: Row[];
  columns?: MasterColumn[];
}) {
  const [at, setAt] = useState<CSSProperties | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const show = () => {
    clearTimeout(timer.current);
    const r = button.current?.getBoundingClientRect();
    // Fixed, so the NAVIGATE pane's scroll box doesn't clip it; kept on screen on phones.
    const left = Math.max(16, Math.min((r?.right ?? 0) + 8, window.innerWidth - 436));
    setAt({ left, top: Math.max(16, Math.min(r?.top ?? 0, window.innerHeight - 240)) });
  };
  const hide = () => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setAt(null), 180);
  };

  return (
    <span
      className="master-info"
      onMouseEnter={show}
      onMouseLeave={hide}
      onFocus={show}
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setAt(null)}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || !at) return;
        e.stopPropagation(); // Esc closes the popover, not the NAVIGATE drawer behind it
        setAt(null);
      }}
    >
      <button
        ref={button}
        type="button"
        className="mi-btn"
        aria-label={`Information about ${name}`}
        aria-expanded={!!at}
        onClick={show} // a real click focuses first: toggling would close what focus just opened
      >
        i
      </button>
      {at && (
        <span className="mi-panel" role="region" aria-label={`${name} information`} style={at}>
          <strong>{name}</strong>
          <span>{summary}</span>
          {rows.map((r, i) => (
            <span key={i}>
              <b>{r.slice(0, 2).filter(Boolean).join(": ")}</b>{" "}
              {r.slice(2).filter(Boolean).join(" · ")}
            </span>
          ))}
          {columns.length > 0 && (
            <span className="mi-guide">
              <b>Field guide</b>
              {columns.map((c) => (
                <span key={c.field} className="mi-row">
                  <b>{c.header}</b>
                  <span>{c.description || "Source workbook field."}</span>
                </span>
              ))}
            </span>
          )}
        </span>
      )}
    </span>
  );
}
