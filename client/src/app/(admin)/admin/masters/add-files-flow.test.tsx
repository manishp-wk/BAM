import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";

import type { MasterBulkReport, MasterFileParseResult } from "@/contracts";

import { fakeApi, renderWithRefine } from "../projects/test-harness";
import { AddFilesFlow } from "./add-files-flow";
import { LAYOUT } from "./test-fixtures";

afterEach(() => vi.unstubAllGlobals());

const PROJECT = "0190f3a2-7b1c-7d4e-8f00-00000000000a";
const rows = [
  { Skill: "Intake", Owner: "Ops" },
  { Skill: "Quote", Owner: "Sales" },
];
const parsed = (n: number): MasterFileParseResult => ({
  file_name: "skills.csv",
  file_format: "csv",
  sheets: [
    { name: "skills", headers: ["Skill"], rows: rows.slice(0, n), row_count: 2, truncated: n < 2 },
  ],
  warnings: [],
});
const report = (over: Partial<MasterBulkReport>): MasterBulkReport => ({
  master_type: "SKILLS",
  mode: "validate-only",
  applied: false,
  created: [],
  skipped_exact: 0,
  conflicts: [],
  errors: [],
  ...over,
});

const pickAndFetch = async (files: File[]) => {
  fireEvent.change(screen.getByLabelText(/Choose files/), { target: { files } });
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  fireEvent.click(await screen.findByRole("button", { name: /Allow and fetch/ }));
};

describe("Add files flow (#784 part 2)", () => {
  test("mui5_t23 a table is checked validate-only, then upserted on confirm, both with project_id and all rows", async () => {
    const bodies: unknown[] = [];
    const bulk = (r: MasterBulkReport) => (init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      return { body: r };
    };
    const { calls } = fakeApi({
      "GET /admin/master-types": { body: LAYOUT },
      "POST /admin/masters/parse": [{ body: parsed(1) }, { body: parsed(2) }, { body: parsed(2) }],
      "POST /admin/masters/SKILLS/bulk": [
        bulk(report({ created: ["SK-01", "SK-02"] })),
        bulk(report({ mode: "upsert", applied: true, created: ["SK-01", "SK-02"] })),
      ],
    });
    renderWithRefine(<AddFilesFlow projectId={PROJECT} onClose={() => {}} />);
    await pickAndFetch([new File(["Skill\nIntake\nQuote\n"], "skills.csv")]);
    fireEvent.click(await screen.findByRole("button", { name: "Review the mapping" }));
    expect(await screen.findByText("1 table · 1 ready · 0 need mapping")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Check 1 table" }));
    expect(await screen.findByText(/Checked: 2 new \(nothing written yet\)/)).toBeDefined();
    // antd leaves loading in an effect: a click before that lands on a still-loading button
    const confirm = screen.getByText("Confirm import").closest("button")!;
    await waitFor(() => expect(confirm.className).not.toContain("ant-btn-loading"));
    fireEvent.click(confirm);
    expect(await screen.findByText(/Imported: 2 new/)).toBeDefined();

    const parses = calls.filter((c) => c.path.startsWith("/admin/masters/parse"));
    expect(parses.map((c) => new URL(c.path, "http://x").searchParams.get("rows"))).toEqual([
      "preview",
      "all", // the mapping used the 1-row preview; the import re-reads every row
      "all",
    ]);
    const bulks = calls.filter((c) => c.path.startsWith("/admin/masters/SKILLS/bulk"));
    expect(bulks.map((c) => new URL(c.path, "http://x").searchParams.get("project_id"))).toEqual([
      PROJECT,
      PROJECT,
    ]);
    expect(bodies).toEqual([
      { mode: "validate-only", rows: [{ skill: "Intake" }, { skill: "Quote" }] },
      { mode: "upsert", rows: [{ skill: "Intake" }, { skill: "Quote" }] },
    ]);
  }, 15_000);

  test("mui5_t24 a changed value on an existing id is reported as not overwritten; a low match starts unticked", async () => {
    fakeApi({
      "GET /admin/master-types": { body: LAYOUT },
      "POST /admin/masters/parse": [
        {
          body: {
            ...parsed(2),
            sheets: [
              parsed(2).sheets[0],
              { name: "notes", headers: ["Owner", "Team"], rows, row_count: 2, truncated: false },
            ],
          },
        },
        { body: parsed(2) },
      ],
      "POST /admin/masters/SKILLS/bulk": {
        body: report({
          created: ["SK-02"],
          conflicts: [{ row: 1, stable_id: "SK-01", fields: ["skill"] }],
          errors: [{ row: 2, field: "skill", code: "too_long", message: "Too long" }],
        }),
      },
    });
    renderWithRefine(<AddFilesFlow onClose={() => {}} />);
    await pickAndFetch([new File(["x"], "skills.csv")]);
    fireEvent.click(await screen.findByRole("button", { name: "Review the mapping" }));
    expect(await screen.findByText("2 tables · 1 ready · 1 need mapping")).toBeDefined();
    const notes = screen.getByRole("region", { name: "skills.csv · notes" });
    expect(within(notes).getByRole("checkbox")).toHaveProperty("checked", false); // 0% < 60%
    fireEvent.click(screen.getByRole("button", { name: "Check 1 table" }));
    expect(
      await screen.findByText(
        "Row 1: SK-01 exists with other values (skill): reported, not overwritten",
      ),
    ).toBeDefined();
    expect(screen.getByText("Row 2 · skill: Too long")).toBeDefined();
  });

  test("mui5_t25 Stop aborts the fetch: the running file and the rest are not read", async () => {
    fakeApi({ "GET /admin/master-types": { body: LAYOUT } });
    const real = globalThis.fetch;
    const seen: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL, init: RequestInit = {}) => {
        if (!String(input).includes("/admin/masters/parse")) return real(input, init);
        seen.push(String(input));
        return new Promise((_, reject) =>
          init.signal?.addEventListener("abort", () =>
            reject(Object.assign(new Error("aborted"), { name: "AbortError" })),
          ),
        );
      }),
    );
    renderWithRefine(<AddFilesFlow onClose={() => {}} />);
    await pickAndFetch([new File(["a"], "one.csv"), new File(["b"], "two.csv")]);
    fireEvent.click(await screen.findByRole("button", { name: "Stop" }));
    const fetched = await screen.findByRole("list", { name: "Fetched files" });
    await waitFor(() => expect(within(fetched).getAllByText("Stopped")).toHaveLength(2));
    expect(seen).toHaveLength(1); // two.csv was never sent
    expect(screen.queryByRole("button", { name: "Review the mapping" })).toBeNull(); // nothing to map
  });
});
