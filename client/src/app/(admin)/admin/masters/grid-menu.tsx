"use client";

// The masters grid's own right-click menu (#972 PR 3, after Admin_Masters App.tsx): AG Grid Community has no
// context menu. Opened by right-click, Shift+F10 or the ContextMenu key; arrows move, Enter acts, Esc closes.

import { App, InputNumber } from "antd";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";

import type { MasterEntry } from "@/contracts";

export const MAX_ADD = 50;

export type MenuAt = { x: number; y: number; entry?: MasterEntry };
export type MenuActions = {
  onAddRows?: (n: number) => void;
  onDuplicate?: (e: MasterEntry) => void;
  onRetire: (e: MasterEntry) => void;
  onOpen: (e: MasterEntry) => void;
};

/** The menu of one row, or (no `entry`) of a header: workbook columns are fixed. */
export function GridMenu({
  at,
  master,
  actions,
  editable,
  onClose,
}: {
  at: MenuAt;
  master: string;
  actions: MenuActions;
  editable: boolean;
  onClose: () => void;
}) {
  const { modal } = App.useApp();
  const box = useRef<HTMLDivElement>(null);
  const [n, setN] = useState(5);
  const entry = at.entry;
  const id = entry ? entry.stable_id || entry.row_label : "";

  useEffect(() => {
    box.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const away = (e: MouseEvent) => !box.current?.contains(e.target as Node) && onClose();
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [onClose]);

  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") return onClose();
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const items = [...(box.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
    const i = items.indexOf(document.activeElement as HTMLElement);
    items[(i + step + items.length) % items.length]?.focus();
  };
  const act = (run: () => void) => () => {
    onClose();
    run();
  };
  // Kept on screen: a menu near the right or bottom edge opens towards the inside.
  const left = Math.max(8, Math.min(at.x, window.innerWidth - 248));
  const top = Math.max(8, Math.min(at.y, window.innerHeight - 220));

  return createPortal(
    <div
      ref={box}
      role="menu"
      aria-label={entry ? `Row ${id}` : "Column"}
      className="gm-menu"
      style={{ left, top }}
      onKeyDown={keys}
      onContextMenu={(e) => e.preventDefault()}
    >
      {!entry ? (
        <p className="gm-note" role="menuitem" tabIndex={-1}>
          Fixed workbook column. Can&apos;t be deleted.
        </p>
      ) : (
        <>
          {editable && actions.onAddRows && (
            <div className="gm-add">
              <InputNumber
                size="small"
                min={1}
                max={MAX_ADD}
                value={n}
                onChange={(v) => setN(Math.min(MAX_ADD, Math.max(1, v ?? 1)))}
                aria-label="Number of rows to add"
              />
              <button type="button" role="menuitem" onClick={act(() => actions.onAddRows?.(n))}>
                Add {n} {n === 1 ? "row" : "rows"}
              </button>
            </div>
          )}
          {editable && actions.onDuplicate && (
            <button type="button" role="menuitem" onClick={act(() => actions.onDuplicate?.(entry))}>
              Duplicate row
            </button>
          )}
          {editable && (
            <button
              type="button"
              role="menuitem"
              className="gm-danger"
              onClick={act(() =>
                modal.confirm({
                  title: `Retire "${id}" from ${master}?`,
                  content: "It leaves the list; every earlier version is kept.",
                  okText: "Retire",
                  okButtonProps: { danger: true },
                  onOk: () => actions.onRetire(entry),
                }),
              )}
            >
              Retire row
            </button>
          )}
          <button type="button" role="menuitem" onClick={act(() => actions.onOpen(entry))}>
            Open in editor
          </button>
        </>
      )}
    </div>,
    document.body,
  );
}
