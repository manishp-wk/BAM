import { fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, test, vi } from "vitest";

import type { MasterEntry } from "@/contracts";

import { GridSearch, categories } from "./grid-search";
import { pushHistory, readHistory } from "./grid-tools";
import { MATCH_TYPES, passes } from "./sort-filter";
import { entry, info } from "./test-fixtures";

const ORG = info("ORGANIZATION", "Organizations", [
  ["Org ID", "org_id", ""],
  ["Company", "company", ""],
  ["Location", "location", ""],
]);
const org = (id: string, company: string, location: string) =>
  entry({
    id: `o-${id}`,
    master_type: "ORGANIZATION",
    stable_id: id,
    payload: { org_id: id, company, location },
  });
const ROWS = [
  org("ORG-1", "Acme Steel", "Pune"),
  org("ORG-2", "Acme Foods", "Delhi"),
  org("ORG-3", "Zenith Steel", "Pune"),
  ...Array.from({ length: 9 }, (_, i) => org(`ORG-X${i}`, `Steel Works ${i}`, "Pune")),
];

function Harness({ onReveal }: { onReveal: (e: MasterEntry) => void }) {
  const [q, setQ] = useState("");
  return (
    <>
      <GridSearch
        type="ORGANIZATION"
        label="Organizations"
        rows={ROWS}
        columns={ORG.columns}
        query={q}
        onQuery={setQ}
        onReveal={onReveal}
      />
      <output>{q}</output>
    </>
  );
}

afterEach(() => window.localStorage.clear());

describe("#972 PR 3 SortFilter and search", () => {
  test("mui_9_t17 SortFilter has the 8 match types and each one matches case-insensitively", () => {
    expect(MATCH_TYPES.map(([t]) => t)).toEqual([
      "contains",
      "notContains",
      "equals",
      "notEqual",
      "startsWith",
      "endsWith",
      "blank",
      "notBlank",
    ]);
    const v = "Acme Steel";
    expect(passes("contains", "STEEL", v)).toBe(true);
    expect(passes("notContains", "steel", v)).toBe(false);
    expect(passes("equals", "acme steel", v)).toBe(true);
    expect(passes("notEqual", "acme", v)).toBe(true);
    expect(passes("startsWith", "acm", v)).toBe(true);
    expect(passes("endsWith", "acm", v)).toBe(false);
    expect(passes("blank", "", "  ")).toBe(true);
    expect(passes("notBlank", "", null)).toBe(false);
    expect(passes("contains", "", v)).toBe(true); // an empty box filters nothing
  });

  test("mui_9_t18 search: word-AND matches (8 at most), Enter reveals, history keeps 12, browse by field", () => {
    const onReveal = vi.fn();
    render(<Harness onReveal={onReveal} />);
    const box = screen.getByRole("combobox", { name: "Search Organizations" });
    fireEvent.focus(box);
    const panel = screen.getByRole("listbox");
    // browse by field: Location (2 values) qualifies, Org ID never does, Company (12 distinct) does
    expect(categories(ROWS, ORG.columns).map((c) => c.field)).toEqual(["company", "location"]);
    expect(within(panel).getByRole("group", { name: "Browse by field" })).toBeDefined();

    fireEvent.change(box, { target: { value: "steel pune" } });
    const matches = within(panel).getByRole("group", { name: /Organizations · 8 matches/ });
    expect(within(matches).getAllByRole("option")).toHaveLength(8);
    expect(within(matches).queryByText("Acme Foods")).toBeNull(); // both words must match

    fireEvent.change(box, { target: { value: "zenith" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onReveal).toHaveBeenCalledWith(expect.objectContaining({ stable_id: "ORG-3" }));
    expect(readHistory("ORGANIZATION")).toEqual(["zenith"]);

    for (let i = 0; i < 14; i++) pushHistory("ORGANIZATION", `term ${i}`);
    expect(readHistory("ORGANIZATION")).toHaveLength(12);
    expect(readHistory("ORGANIZATION")[0]).toBe("term 13");
  });

  test("mui_9_t18 a storage that throws keeps search working without history", () => {
    const get = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("denied");
    });
    expect(readHistory("ORGANIZATION")).toEqual([]);
    expect(() => pushHistory("ORGANIZATION", "x")).not.toThrow();
    get.mockRestore();
  });
});
