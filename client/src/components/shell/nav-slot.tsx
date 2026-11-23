"use client";

import { createContext, useContext, useEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";

// A page can put its own NAVIGATE content (Admin Masters: the Masters tree, #972) in place of the page list.
// It can also give the breadcrumb its own trail after the portal root (ShellCrumbs).
export type NavSlotValue = {
  slot: HTMLElement | null;
  fill: (on: boolean) => void;
  trail: (crumbs: string[] | null) => void;
};
export const NavSlot = createContext<NavSlotValue | null>(null);

/** Renders its children in NAVIGATE instead of the page list, for as long as it is mounted. */
export function ShellNav({ children }: { children: ReactNode }) {
  const ctx = useContext(NavSlot);
  useEffect(() => {
    ctx?.fill(true);
    return () => ctx?.fill(false);
  }, [ctx]);
  return ctx?.slot ? createPortal(children, ctx.slot) : null;
}

/** Sets the breadcrumb after the portal root (e.g. project › master), for as long as it is mounted. */
export function ShellCrumbs({ crumbs }: { crumbs: string[] }) {
  const ctx = useContext(NavSlot);
  const key = crumbs.join("\u0000");
  useEffect(() => {
    ctx?.trail(key.split("\u0000"));
    return () => ctx?.trail(null);
  }, [ctx, key]);
  return null;
}
