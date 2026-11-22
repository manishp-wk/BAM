"use client";

import { createContext, useContext, useEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";

// A page can put its own NAVIGATE content (Admin Masters: the Masters tree, #972) in place of the page list.
export const NavSlot = createContext<{
  slot: HTMLElement | null;
  fill: (on: boolean) => void;
} | null>(null);

/** Renders its children in NAVIGATE instead of the page list, for as long as it is mounted. */
export function ShellNav({ children }: { children: ReactNode }) {
  const ctx = useContext(NavSlot);
  useEffect(() => {
    ctx?.fill(true);
    return () => ctx?.fill(false);
  }, [ctx]);
  return ctx?.slot ? createPortal(children, ctx.slot) : null;
}
