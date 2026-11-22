import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";

import type { MasterBulkReport, ParsedSheet } from "@/contracts";

import { fakeApi, renderWithRefine } from "../projects/test-harness";
import { autoMap, detectKind, importRows } from "./add-files-tools";
import { ImportRows } from "./import-rows";
import { info, LAYOUT } from "./test-fixtures";

afterEach(() => vi.unstubAllGlobals());

const PROJECT = "0190f3a2-7b1c-7d4e-8f00-00000000000a";
const AGENTS = info("AGENTS", "Agents", [
  ["Agent ID", "agent_id", ""],
  ["Agent Name", "agent_name", ""],
  ["Kind", "kind", ""],
  ["Type", "type", ""],
  ["Reference", "reference", ""],
  ["Source", "source", ""],
]);
const layout = {
  ...LAYOUT,
  types: [...LAYOUT.types.filter((t) => t.master_type !== "AGENTS"), AGENTS],
};
const parsed = (sheet: Partial<ParsedSheet>) => ({
  body: {
    file_name: "f",
    file_format: "csv",
    sheets: [{ name: "s", headers: [], rows: [], row_count: 0, truncated: false, ...sheet }],
    warnings: [],
  },
});
const report = (over: Partial<MasterBulkReport> = {}): MasterBulkReport => ({
  master_type: "AGENTS",
  mode: "validate-only",
  applied: false,
  created: [],
  skipped_exact: 0,
  conflicts: [],
  errors: [],
  ...over,
});
const choose = async (name: string) => {
  fireEvent.change(await screen.findByLabelText("File to import"), {
    target: { files: [new File(["x"], name)] },
  });
};

describe("Import agents and skills (#784 part 4)", () => {
  test("mui5_t41 kind comes from a Kind column, else a Type column, else not from the file", () => {
    const map = autoMap(["Agent Name", "Kind"], AGENTS);
    expect(detectKind({ "Agent Name": "A", Kind: "assistant" }, map)).toBe("Assistant");
    expect(
      detectKind({ "Agent Name": "A", Type: "AI Agent" }, autoMap(["Agent Name", "Type"], AGENTS)),
    ).toBe("Agent");
    expect(
      detectKind({ "Agent Name": "A", Type: "Internal" }, autoMap(["Agent Name", "Type"], AGENTS)),
    ).toBeNull();
  });

  test("mui5_t42 the bulk rows carry the kind and Source 'Imported · file', keep file ids, and invent none", () => {
    const map = autoMap(["Agent ID", "Agent Name", "Type"], AGENTS);
    const rows = importRows(
      "AGENTS",
      [
        { row: { "Agent ID": "", "Agent Name": "Bot", Type: "Assistant" }, kind: "Assistant" },
        { row: { "Agent ID": "AG-07", "Agent Name": "Crawler", Type: "Internal" }, kind: "Agent" },
      ],
      map,
      "agents.csv",
    );
    expect(rows).toEqual([
      // the Type column only said the kind, so it is not sent as the agent's type
      { agent_id: "", agent_name: "Bot", kind: "Assistant", source: "Imported · agents.csv" },
      {
        agent_id: "AG-07",
        agent_name: "Crawler",
        type: "Internal",
        kind: "Agent",
        source: "Imported · agents.csv",
      },
    ]);
    const skills = LAYOUT.types.find((t) => t.master_type === "SKILLS")!;
    expect(
      importRows(
        "SKILLS",
        [{ row: { skill: "Intake" }, kind: "Agent" }],
        autoMap(["skill"], skills),
        "s.json",
      ),
    ).toEqual([{ skill: "Intake" }]);
  });

  test("mui5_t43 the found list: all ticked, untick counts down, a row without a kind defaults to the opener's view", async () => {
    fakeApi({
      "GET /admin/master-types": { body: layout },
      "POST /admin/masters/parse": parsed({
        headers: ["Agent Name", "Kind"],
        rows: [
          { "Agent Name": "Bot", Kind: "Agent" },
          { "Agent Name": "Helper", Kind: "" },
          { "Agent Name": "Crawler", Kind: "Agent" },
        ],
        row_count: 3,
      }),
    });
    renderWithRefine(<ImportRows master="AGENTS" kind="Assistant" onClose={() => {}} />);
    await choose("agents.csv");
    const found = await screen.findByRole("list", { name: "Found in the file" });
    expect(screen.getByText("3 of 3 selected")).toBeDefined();
    expect(found.querySelectorAll(".pill")).toHaveLength(2); // the kind from the Kind column
    const toggle = screen
      .getByRole("radiogroup", { name: "Kind of Helper" })
      .closest(".ant-segmented")!;
    expect(toggle.querySelector(".ant-segmented-item-selected")?.textContent).toBe("Assistant");
    fireEvent.click(within(found).getAllByRole("checkbox")[0]!);
    expect(screen.getByText("2 of 3 selected")).toBeDefined();
    expect(screen.getByText("Import 2 selected")).toBeDefined();
  });

  test("mui5_t44 validate-only, then upsert on confirm, with project_id and the server's ids", async () => {
    const bodies: unknown[] = [];
    const bulk = (r: MasterBulkReport) => (init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      return { body: r };
    };
    const { calls } = fakeApi({
      "GET /admin/master-types": { body: layout },
      "POST /admin/masters/parse": parsed({
        headers: ["Agent Name"],
        rows: [{ "Agent Name": "Bot" }],
        row_count: 1,
      }),
      "POST /admin/masters/AGENTS/bulk": [
        bulk(report({ created: ["AG-03"] })),
        bulk(report({ mode: "upsert", applied: true, created: ["AG-03"] })),
      ],
    });
    renderWithRefine(<ImportRows master="AGENTS" projectId={PROJECT} onClose={() => {}} />);
    await choose("agents.csv");
    fireEvent.click(await screen.findByText("Import 1 selected"));
    expect(await screen.findByText(/Checked: 1 new \(nothing written yet\)/)).toBeDefined();
    // antd leaves loading in an effect: a click before that lands on a still-loading button
    const confirm = screen.getByText("Confirm import").closest("button")!;
    await waitFor(() => expect(confirm.className).not.toContain("ant-btn-loading"));
    fireEvent.click(confirm);
    expect(await screen.findByText(/Imported: 1 new/)).toBeDefined();
    const row = { agent_name: "Bot", kind: "Agent", source: "Imported · agents.csv" }; // no agent_id
    expect(bodies).toEqual([
      { mode: "validate-only", rows: [row] },
      { mode: "upsert", rows: [row] },
    ]);
    expect(
      calls
        .filter((c) => c.path.startsWith("/admin/masters/AGENTS/bulk"))
        .map((c) => new URL(c.path, "http://x").searchParams.get("project_id")),
    ).toEqual([PROJECT, PROJECT]);
    expect(calls.find((c) => c.path.startsWith("/admin/masters/parse"))!.path).toBe(
      "/admin/masters/parse?rows=all",
    );
  });

  test("mui5_t45 the Skills import targets SKILLS, with no kind and no Source", async () => {
    const bodies: unknown[] = [];
    fakeApi({
      "GET /admin/master-types": { body: layout },
      "POST /admin/masters/parse": parsed({
        headers: ["skill"],
        rows: [{ skill: "Intake" }, { skill: "Quote" }],
        row_count: 2,
      }),
      "POST /admin/masters/SKILLS/bulk": (init: RequestInit) => {
        bodies.push(JSON.parse(String(init.body)));
        return { body: report({ master_type: "SKILLS", created: ["SK-01", "SK-02"] }) };
      },
    });
    renderWithRefine(<ImportRows master="SKILLS" onClose={() => {}} />);
    expect(await screen.findByText("Import skills")).toBeDefined();
    await choose("skills.json");
    await screen.findByRole("list", { name: "Found in the file" });
    expect(screen.queryByRole("radiogroup")).toBeNull(); // no kind for skills
    fireEvent.click(screen.getByText("Import 2 selected"));
    await waitFor(() =>
      expect(bodies).toEqual([
        { mode: "validate-only", rows: [{ skill: "Intake" }, { skill: "Quote" }] },
      ]),
    );
  });
});
