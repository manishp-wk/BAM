import { fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { fakeApi, problem, renderWithRefine } from "../projects/test-harness";
import { emptyMessage } from "./masters-api";
import { MastersScreen } from "./masters-screen";
import { entry, LAYOUT } from "./test-fixtures";

const routes = (over: Record<string, unknown> = {}) => ({
  "GET /admin/master-types": { body: LAYOUT },
  "GET /admin/masters/ORGANIZATION": { body: { items: [] } },
  "GET /admin/masters/RULES": { body: { items: [entry()] } },
  ...over,
});

afterEach(() => vi.unstubAllGlobals());

describe("Admin Masters screen (E3.10)", () => {
  test("mui_9_t12 one master per page: no tabs, and the workbook buttons are in the header", async () => {
    fakeApi(routes());
    renderWithRefine(<MastersScreen master="organization" />);
    expect(await screen.findByText(emptyMessage("Organization"))).toBeDefined();
    expect(screen.queryAllByRole("tab")).toEqual([]);
    expect(screen.queryByText(LAYOUT.readme.title)).toBeNull();
    const head = screen.getByRole("heading", { level: 1 });
    expect(head.textContent).toBe("Admin MastersOrganisations");
    for (const name of [/Download template/, /Export/, /Import workbook/])
      expect(screen.getByRole("button", { name })).toBeDefined();
    // the edit hint and the column count sit under the header, not in its row
    expect(
      screen.getByText(/to edit · Ctrl\+Enter to save · Esc to cancel · 1 fixed columns$/),
    ).toBeDefined();
  });

  test("e3_10_t03 the Rules page is the Rules Engine: workflow map, filters and the row count", async () => {
    fakeApi(routes({ "GET /admin/masters/SKILLS": { body: { items: [] } } }));
    renderWithRefine(<MastersScreen master="rules" />);
    expect(await screen.findByRole("group", { name: "Workflow map" })).toBeDefined();
    expect(screen.getAllByLabelText("Filter by Category").length).toBeGreaterThan(0);
    expect(screen.getAllByLabelText("Filter by Status").length).toBeGreaterThan(0);
    expect(await screen.findByText("1 of 1 rows")).toBeDefined();
  });

  test("a master with no entries shows its empty state", async () => {
    fakeApi(routes());
    renderWithRefine(<MastersScreen master="organization" />);
    expect(await screen.findByText(emptyMessage("Organization"))).toBeDefined();
  });

  test("search filters the rows", async () => {
    const other = entry({
      id: "0190f3a2-7b1c-7d4e-8f00-00000000e002",
      stable_id: "RULE-OFFER",
      row_label: "Rule #3",
    });
    fakeApi(routes({ "GET /admin/masters/RULES": { body: { items: [entry(), other] } } }));
    renderWithRefine(<MastersScreen master="rules" />);
    fireEvent.change(
      (await screen.findAllByLabelText("Search Rules")).find((e) => e.tagName === "INPUT")!,
      {
        target: { value: "offer" },
      },
    );
    expect(await screen.findByText("1 of 2 rows")).toBeDefined();
  }, 30_000);

  test("layout error shows the problem detail with a retry", async () => {
    fakeApi(
      routes({ "GET /admin/master-types": problem(503, "UNAVAILABLE", "Try again shortly") }),
    );
    renderWithRefine(<MastersScreen master="organization" />);
    expect(await screen.findByText("Try again shortly")).toBeDefined();
    expect(screen.getByRole("button", { name: "Retry" })).toBeDefined();
  });
});

describe("Export and template downloads (E3.4 hand-off)", () => {
  let clicked: string[];
  beforeEach(() => {
    clicked = [];
    URL.createObjectURL = vi.fn(() => "blob:sbam");
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clicked.push(this.download);
    });
  });

  test("Export downloads the workbook through the proxy", async () => {
    const { calls } = fakeApi(routes({ "GET /admin/masters/export": { body: {} } }));
    renderWithRefine(<MastersScreen master="organization" />);
    fireEvent.click(await screen.findByRole("button", { name: /Export/ }));
    expect(await screen.findByText("Downloaded BAM_masters.xlsx")).toBeDefined();
    expect(calls.some((c) => c.path === "/admin/masters/export")).toBe(true);
    expect(clicked).toEqual(["BAM_masters.xlsx"]);
  });

  test("mui_9_t12 Export on a project page sends its project_id", async () => {
    const { calls } = fakeApi(routes({ "GET /admin/masters/export": { body: {} } }));
    const id = "0190f3a2-7b1c-7d4e-8f00-00000000000a";
    renderWithRefine(<MastersScreen master="organization" projectId={id} />);
    fireEvent.click(await screen.findByRole("button", { name: /Export/ }));
    expect(await screen.findByText("Downloaded BAM_masters.xlsx")).toBeDefined();
    const call = calls.find((c) => c.path.startsWith("/admin/masters/export"))!;
    expect(new URL(call.path, "http://x").searchParams.get("project_id")).toBe(id);
  });

  test("Download template fetches the empty template", async () => {
    fakeApi(routes({ "GET /admin/masters/template": { body: {} } }));
    renderWithRefine(<MastersScreen master="organization" />);
    fireEvent.click(await screen.findByRole("button", { name: /Download template/ }));
    expect(await screen.findByText("Downloaded BAM_masters_template.xlsx")).toBeDefined();
  });

  test("an export that fails names the cell that is too long", async () => {
    const message = "Rule #2 has a value longer than 32767 characters";
    const tooLong = problem(422, "VALIDATION_ERROR", "Shorten Rule #2, then export again.");
    (tooLong.body as Record<string, unknown>).errors = [{ path: "Rules!row4:col12", message }];
    fakeApi(routes({ "GET /admin/masters/export": tooLong }));
    renderWithRefine(<MastersScreen master="organization" />);
    fireEvent.click(await screen.findByRole("button", { name: /Export/ }));
    expect(await screen.findByText(`Rules!row4:col12: ${message}`)).toBeDefined();
    expect(clicked).toEqual([]);
  });
});
