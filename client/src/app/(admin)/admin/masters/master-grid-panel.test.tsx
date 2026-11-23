import { configure, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";

import { STALE_MESSAGE } from "@/components/ui-kit";
import type { MasterEntry } from "@/contracts";

import { fakeApi, problem, renderWithRefine } from "../projects/test-harness";
import { MasterGridPanel } from "./master-grid-panel";
import { entry, info } from "./test-fixtures";
import { ToolFactory } from "./tool-factory";
import { agentType } from "./master-grid";

// jsdom can't lay out AG Grid's virtual rows; the rendered grid is covered by e2e/admin-masters-grids.spec.ts.
// The stub hands the panel's real actions to plain buttons.
vi.mock("next/dynamic", () => ({
  default: () =>
    function GridStub({
      rows,
      actions,
    }: {
      rows: MasterEntry[];
      actions: {
        onEdit: (e: MasterEntry, f: string, v: string) => void;
        onRetire: (e: MasterEntry) => void;
        onDuplicate?: (e: MasterEntry) => void;
        onAddRows?: (n: number) => void;
        onSelect?: (rows: MasterEntry[]) => void;
      };
    }) {
      return (
        <ul>
          <li>
            <button onClick={() => actions.onAddRows?.(3)}>add 3</button>
            <button onClick={() => actions.onSelect?.(rows.slice(0, 2))}>select 2</button>
          </li>
          {rows.map((r) => (
            <li key={r.id}>
              <span>{r.stable_id}</span>
              <button onClick={() => actions.onEdit(r, "skill", "Renamed")}>
                edit {r.stable_id}
              </button>
              <button onClick={() => actions.onRetire(r)}>retire {r.stable_id}</button>
              {actions.onDuplicate && (
                <button onClick={() => actions.onDuplicate?.(r)}>copy {r.stable_id}</button>
              )}
            </li>
          ))}
        </ul>
      );
    },
}));

configure({ asyncUtilTimeout: 4_000 });
afterEach(() => vi.unstubAllGlobals());

const SKILLS = info("SKILLS", "Skills", [
  ["Skill ID", "skill_id", "Stable id"],
  ["Skill", "skill", "Name"],
]);
const S1 = entry({
  master_type: "SKILLS",
  stable_id: "SK-01",
  row_label: "Skills #1",
  payload: { skill_id: "SK-01", skill: "Intake" },
});
const LIST = "GET /admin/masters/SKILLS";
const ONE = `GET /admin/masters/SKILLS/${S1.id}`;
const VERSIONS = `POST /admin/masters/SKILLS/${S1.id}/versions`;
const RETIRE = `POST /admin/masters/SKILLS/${S1.id}/retire`;
const json = (init: RequestInit) => JSON.parse(String(init.body)) as Record<string, unknown>;
const header = (init: RequestInit, name: string) => new Headers(init.headers).get(name);

describe("MUI-4 masters grid panel", () => {
  test("mui4_t04 empty (with Add), error with the problem detail, and forbidden", async () => {
    fakeApi({ [LIST]: { body: { items: [] } } });
    const first = renderWithRefine(<MasterGridPanel info={SKILLS} />);
    expect(await screen.findByText(/No Skills entries yet/)).toBeDefined();
    expect(screen.getAllByRole("button", { name: /Add Row/ }).length).toBeGreaterThan(0);
    first.unmount();

    fakeApi({ [LIST]: problem(500, "Boom", "The database is down") });
    const second = renderWithRefine(<MasterGridPanel info={SKILLS} />);
    expect(await screen.findByText(/The database is down/)).toBeDefined();
    second.unmount();

    fakeApi({ [LIST]: problem(403, "Forbidden", "Admins only") });
    renderWithRefine(<MasterGridPanel info={SKILLS} />);
    expect(await screen.findByText(/Forbidden/)).toBeDefined();
  });

  test("mui4_t05 a cell edit reads the row, then posts a new version with If-Match", async () => {
    const { calls } = fakeApi({
      [LIST]: { body: { items: [S1] } },
      [ONE]: { body: S1, etag: '"4"' },
      [VERSIONS]: () => ({
        status: 201,
        body: { ...S1, version: 2, payload: { ...S1.payload, skill: "Renamed" } },
      }),
    });
    renderWithRefine(<MasterGridPanel info={SKILLS} />);
    fireEvent.click(await screen.findByText("edit SK-01"));
    expect(await screen.findByText("Saved SK-01 (version 2)")).toBeDefined();
    const post = calls.find((c) => c.method === "POST")!;
    expect(header(post.init, "if-match")).toBe('"4"');
    expect(json(post.init).payload).toEqual({ skill_id: "SK-01", skill: "Renamed" });
  });

  test("mui4_t06 a row that moved on is stale: warning, no write, list reloaded", async () => {
    const { calls } = fakeApi({
      [LIST]: { body: { items: [S1] } },
      [ONE]: { body: { ...S1, version: 3 }, etag: '"9"' },
    });
    renderWithRefine(<MasterGridPanel info={SKILLS} />);
    fireEvent.click(await screen.findByText("edit SK-01"));
    expect(await screen.findByText(STALE_MESSAGE)).toBeDefined();
    expect(calls.some((c) => c.method === "POST")).toBe(false);
    const lists = () =>
      calls.filter((c) => c.method === "GET" && c.path.startsWith("/admin/masters/SKILLS?"));
    await waitFor(() => expect(lists().length).toBeGreaterThan(1));
  });

  test("mui4_t07 a 412 from the server shows the stale message", async () => {
    fakeApi({
      [LIST]: { body: { items: [S1] } },
      [ONE]: { body: S1, etag: '"4"' },
      [VERSIONS]: problem(412, "Precondition Failed", "stale"),
    });
    renderWithRefine(<MasterGridPanel info={SKILLS} />);
    fireEvent.click(await screen.findByText("edit SK-01"));
    expect(await screen.findByText(STALE_MESSAGE)).toBeDefined();
  });

  test("mui4_t08 retire posts to the retire route with If-Match", async () => {
    const { calls } = fakeApi({
      [LIST]: { body: { items: [S1] } },
      [ONE]: { body: S1, etag: '"4"' },
      [RETIRE]: { body: { ...S1, status: "RETIRED" } },
    });
    renderWithRefine(<MasterGridPanel info={SKILLS} />);
    fireEvent.click(await screen.findByText("retire SK-01"));
    expect(await screen.findByText("Retired SK-01")).toBeDefined();
    const post = calls.find((c) => c.method === "POST")!;
    expect(post.path).toContain(`/SKILLS/${S1.id}/retire`);
    expect(header(post.init, "if-match")).toBe('"4"');
  });

  test("mui_9_t15 the row menu's Add 3 rows is one bulk upsert of 3 blank rows with project_id", async () => {
    const { calls } = fakeApi({
      [LIST]: { body: { items: [S1] } },
      "POST /admin/masters/SKILLS/bulk": {
        body: {
          master_type: "SKILLS",
          mode: "upsert",
          applied: true,
          created: ["SK-02", "SK-03", "SK-04"],
          skipped_exact: 0,
          conflicts: [],
          errors: [],
        },
      },
    });
    renderWithRefine(<MasterGridPanel info={SKILLS} projectId="p1" />);
    fireEvent.click(await screen.findByText("add 3"));
    expect(await screen.findByText("Added 3 blank rows")).toBeDefined();
    const posts = calls.filter((c) => c.method === "POST");
    expect(posts).toHaveLength(1);
    expect(posts[0]!.path).toBe("/admin/masters/SKILLS/bulk?project_id=p1");
    expect(json(posts[0]!.init)).toEqual({
      mode: "upsert",
      rows: [{ skill_id: "" }, { skill_id: "" }, { skill_id: "" }],
    });
  });

  test("mui_9_t16 Retire selected (2) confirms, retires each with If-Match, and reports a 412 without overwriting", async () => {
    const S2 = entry({
      id: "0190f3a2-7b1c-7d4e-8f00-00000000e002",
      master_type: "SKILLS",
      stable_id: "SK-02",
      row_label: "Skills #2",
      payload: { skill_id: "SK-02", skill: "Quote" },
    });
    const { calls } = fakeApi({
      [LIST]: { body: { items: [S1, S2] } },
      [ONE]: { body: S1, etag: '"1"' },
      [`GET /admin/masters/SKILLS/${S2.id}`]: { body: S2, etag: '"1"' },
      [RETIRE]: { body: { ...S1, status: "RETIRED" } },
      [`POST /admin/masters/SKILLS/${S2.id}/retire`]: problem(412, "PRECONDITION_FAILED", "Stale"),
    });
    renderWithRefine(<MasterGridPanel info={SKILLS} />);
    fireEvent.click(await screen.findByText("select 2"));
    fireEvent.click(await screen.findByRole("button", { name: "Retire selected (2)" }));
    expect((await screen.findAllByText("Retire 2 rows?")).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "Retire" }));
    expect(
      await screen.findByText("Retired 1 of 2. Not retired: SK-02 (changed by someone else)"),
    ).toBeDefined();
    const retires = calls.filter((c) => c.method === "POST" && c.path.endsWith("/retire"));
    expect(retires).toHaveLength(2); // one each; the stale one is not retried
    for (const r of retires) expect(header(r.init, "if-match")).toBe('"1"');
  }, 15_000);

  test("mui4_t10 duplicate copies the row with a blank id so the server assigns the next", async () => {
    const { calls } = fakeApi({
      [LIST]: { body: { items: [S1] } },
      "POST /admin/masters/SKILLS": { status: 201, body: { ...S1, stable_id: "SK-02" } },
    });
    renderWithRefine(<MasterGridPanel info={SKILLS} duplicate />);
    fireEvent.click(await screen.findByText("copy SK-01"));
    expect(await screen.findByText("Duplicated SK-01")).toBeDefined();
    const post = calls.find((c) => c.method === "POST")!;
    expect(json(post.init).payload).toEqual({ skill_id: "", skill: "Intake (copy)" });
  });

  test("mui_9_t20 on a project page Create and Duplicate send project_id in the body, not the query", async () => {
    const { calls } = fakeApi({
      [LIST]: { body: { items: [S1] } },
      "POST /admin/masters/SKILLS": { status: 201, body: { ...S1, stable_id: "SK-02" } },
    });
    renderWithRefine(<MasterGridPanel info={SKILLS} projectId="p1" duplicate />);
    fireEvent.click(await screen.findByText("copy SK-01"));
    expect(await screen.findByText("Duplicated SK-01")).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: /Add Row/ }));
    const drawer = await screen.findByRole("dialog");
    fireEvent.change(within(drawer).getByLabelText("Skill"), { target: { value: "Quote" } });
    fireEvent.click(within(drawer).getByRole("button", { name: "Create" }));
    await waitFor(() => expect(calls.filter((c) => c.method === "POST")).toHaveLength(2));

    for (const post of calls.filter((c) => c.method === "POST")) {
      expect(post.path).toBe("/admin/masters/SKILLS"); // the server reads project_id from the body only
      expect(json(post.init).project_id).toBe("p1");
    }
  }, 15_000);

  test("mui4_t11 mui_9_t19 Tool Factory: one A-Z toggle row with counts, kinds filter Agents, categories filter Tools", async () => {
    const TOOLS = info("TOOLING", "Tooling", [
      ["Tooling ID", "tooling_id", ""],
      ["Category", "category", ""],
    ]);
    const AGENTS = info("AGENTS", "Agents", [
      ["Agent ID", "agent_id", ""],
      ["Kind", "kind", ""],
    ]);
    const t = (id: string, category: string) =>
      entry({
        id: `t-${id}`,
        master_type: "TOOLING",
        stable_id: id,
        payload: { tooling_id: id, category },
      });
    const a = (id: string, kind: string) =>
      entry({
        id: `a-${id}`,
        master_type: "AGENTS",
        stable_id: id,
        payload: { agent_id: id, kind },
      });
    const { calls } = fakeApi({
      "GET /admin/masters/TOOLING": {
        body: { items: [t("T-1", "MCP"), t("T-2", "API"), t("T-3", "API")] },
      },
      "GET /admin/masters/AGENTS": {
        body: { items: [a("AG-01", "Agent"), a("AS-01", "Assistant"), a("AS-02", "Assistant")] },
      },
      "POST /admin/masters/AGENTS/bulk": {
        body: {
          master_type: "AGENTS",
          mode: "upsert",
          applied: true,
          created: ["AS-03"],
          skipped_exact: 0,
          conflicts: [],
          errors: [],
        },
      },
    });
    renderWithRefine(<ToolFactory tools={TOOLS} agents={AGENTS} />);
    expect(await screen.findByText("T-1")).toBeDefined();
    const row = screen.getByRole("group", { name: "Tool Factory" });
    await waitFor(() =>
      expect(
        within(row)
          .getAllByRole("button")
          .map((b) => b.textContent),
      ).toEqual(["Agents1", "API2", "Assistants2", "MCP1"]),
    );
    expect(screen.queryByRole("radiogroup")).toBeNull(); // the Segmented control is gone
    // Import is pinned right of the row, outside the scrolling toggles
    expect(within(row).queryByRole("button", { name: /import/i })).toBeNull();
    expect(screen.getByRole("button", { name: /import/i })).toBeDefined();

    fireEvent.click(within(row).getByText("API"));
    await waitFor(() => expect(screen.queryByText("T-1")).toBeNull());
    expect(screen.getByText("T-2")).toBeDefined();
    expect(within(row).getByText("API").closest("button")!.getAttribute("aria-pressed")).toBe(
      "true",
    );

    fireEvent.click(within(row).getByText("Assistants")); // a kind clears the categories
    expect(await screen.findByText("AS-01")).toBeDefined();
    expect(screen.queryByText("AG-01")).toBeNull();
    expect(screen.queryByText("T-2")).toBeNull();
    expect(within(row).getByText("API").closest("button")!.getAttribute("aria-pressed")).toBe(
      "false",
    );
    fireEvent.click(screen.getByText("add 3")); // a new row under Assistants is an Assistant
    await waitFor(() => expect(calls.some((c) => c.path.includes("/AGENTS/bulk"))).toBe(true));
    const bulk = calls.find((c) => c.path.includes("/AGENTS/bulk"))!;
    expect(JSON.parse(String(bulk.init.body)).rows[0]).toEqual({ kind: "Assistant", agent_id: "" });

    fireEvent.click(within(row).getByText("Agents")); // both kinds together
    expect(await screen.findByText("AG-01")).toBeDefined();
    expect(screen.getByText("AS-01")).toBeDefined();
    fireEvent.click(within(row).getByText("Assistants"));
    await waitFor(() => expect(screen.queryByText("AS-01")).toBeNull());
    expect(screen.getByText("AG-01")).toBeDefined();
  });

  test("mui_9_t19 an agent's Type shows as Internal, External (stored Third-party) or Proposed", () => {
    expect(agentType("Third-party")).toBe("External");
    expect(agentType("external")).toBe("External");
    expect(agentType("Internal")).toBe("Internal");
    expect(agentType("Proposed (new)")).toBe("Proposed");
    expect(agentType("")).toBe("");
  });

  test("mui4_t12 the add drawer prefills the Assistant kind and a 0.3 Status column is saved as its word", async () => {
    const AGENTS = info("AGENTS", "Agents", [
      ["Agent ID", "agent_id", ""],
      ["Kind", "kind", ""],
    ]);
    const TOOLS = info("TOOLING", "Tooling", [
      ["Tooling ID", "tooling_id", ""],
      ["Status", "record_status", ""],
    ]);
    const a = entry({ master_type: "AGENTS", stable_id: "AG-01", payload: { agent_id: "AG-01" } });
    fakeApi({
      "GET /admin/masters/AGENTS": { body: { items: [a] } },
      "GET /admin/masters/TOOLING": { body: { items: [a] } },
      "POST /admin/masters/AGENTS": { status: 201, body: a },
      "POST /admin/masters/TOOLING": { status: 201, body: a },
    });
    const first = renderWithRefine(
      <MasterGridPanel info={AGENTS} defaults={{ kind: "Assistant" }} />,
    );
    fireEvent.click((await screen.findAllByRole("button", { name: /Add Row/ }))[0]!);
    const drawer = await screen.findByRole("dialog");
    expect(within(drawer).getByLabelText("Kind")).toHaveProperty("value", "Assistant");
    expect(within(drawer).queryByRole("combobox", { name: "Status" })).toBeNull(); // no Status column
    first.unmount();

    renderWithRefine(<MasterGridPanel info={TOOLS} />);
    fireEvent.click((await screen.findAllByRole("button", { name: /Add Row/ }))[0]!);
    const second = await screen.findByRole("dialog");
    fireEvent.mouseDown(within(second).getByRole("combobox", { name: "Status" }));
    fireEvent.click((await screen.findAllByText("APPROVED")).at(-1)!);
    expect(within(second).getByLabelText("Status", { selector: "textarea" })).toHaveProperty(
      "value",
      "Approved",
    );
  });
});
