import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";

import type { MasterList } from "@/contracts";

import { fakeApi, problem, renderWithRefine } from "../projects/test-harness";
import { TemplateListView, TemplateUpload } from "./add-templates";
import { TEMPLATES } from "./templates";

afterEach(() => vi.unstubAllGlobals());

const EMPLOYEES = TEMPLATES[0];
const list = (rows: string[][]): MasterList => ({
  headers: ["Employee", "Job title"],
  rows,
});
// antd mid-animation footers can drop out of the role query in jsdom; the text finds the real button
const footerButton = (name: string) => screen.getByText(name).closest("button")!;
const ifMatch = (init: RequestInit) => new Headers(init.headers).get("if-match");

describe("Add templates (#784 part 3)", () => {
  test("mui5_t33 the list loads, rows are edited, added and deleted, and Save PUTs the whole list with If-Match", async () => {
    const puts: { body: unknown; ifMatch: string | null }[] = [];
    fakeApi({
      "GET /admin/master-lists/employees": {
        body: list([
          ["Ann", "Lead"],
          ["Bob", "QA"],
        ]),
        etag: '"3"',
      },
      "PUT /admin/master-lists/employees": (init: RequestInit) => {
        puts.push({ body: JSON.parse(String(init.body)), ifMatch: ifMatch(init) });
        return { body: JSON.parse(String(init.body)), etag: '"4"' };
      },
    });
    renderWithRefine(<TemplateListView template={EMPLOYEES} onClose={() => {}} />);
    fireEvent.change(await screen.findByLabelText("Job title (row 1)"), {
      target: { value: "CTO" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Delete row 2" }));
    fireEvent.click(screen.getByRole("button", { name: "+ Add row" }));
    fireEvent.change(screen.getByLabelText("Employee (row 2)"), { target: { value: "Cy" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Employee list: saved to bam")).toBeDefined();
    expect(puts).toEqual([
      {
        body: {
          headers: ["Employee", "Job title"],
          rows: [
            ["Ann", "CTO"],
            ["Cy", ""],
          ],
        },
        ifMatch: '"3"',
      },
    ]);
  });

  test("mui5_t34 a 412 shows Reload, never overwrites, and Reload shows the other version", async () => {
    let puts = 0;
    fakeApi({
      "GET /admin/master-lists/employees": [
        { body: list([["Ann", "Lead"]]), etag: '"3"' },
        { body: list([["Ann", "Director"]]), etag: '"5"' },
      ],
      "PUT /admin/master-lists/employees": () => {
        puts += 1;
        return problem(412, "PRECONDITION_FAILED", "Stale");
      },
    });
    renderWithRefine(<TemplateListView template={EMPLOYEES} onClose={() => {}} />);
    fireEvent.change(await screen.findByLabelText("Job title (row 1)"), {
      target: { value: "CTO" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/Someone else saved this list first/)).toBeDefined();
    expect(footerButton("Save")).toHaveProperty("disabled", true);
    fireEvent.click(screen.getByRole("button", { name: "Reload" }));
    await waitFor(() =>
      expect(screen.getByLabelText("Job title (row 1)")).toHaveProperty("value", "Director"),
    );
    expect(puts).toBe(1); // no retry with a fresh ETag behind the user's back
  });

  test("mui5_t35 only .csv files are allowed, before anything is sent", async () => {
    const { calls } = fakeApi(
      Object.fromEntries(
        TEMPLATES.map((t) => [`GET /admin/master-lists/${t.key}`, { body: list([]), etag: '"0"' }]),
      ),
    );
    renderWithRefine(<TemplateUpload onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText("CSV file"), {
      target: { files: [new File(["x"], "staff.xlsx")] },
    });
    expect(await screen.findByText("Only .csv files are allowed for templates.")).toBeDefined();
    expect(calls.some((c) => c.path.includes("/parse"))).toBe(false);
  });

  test("mui5_t36 a csv is parsed by the server, previewed, and replaces the list with If-Match", async () => {
    const puts: { body: unknown; ifMatch: string | null }[] = [];
    const lists = Object.fromEntries(
      TEMPLATES.map((t) => [
        `GET /admin/master-lists/${t.key}`,
        { body: list([["Ann", "Lead"]]), etag: '"2"' },
      ]),
    );
    const { calls } = fakeApi({
      ...lists,
      "POST /admin/masters/parse": {
        body: {
          file_name: "staff.csv",
          file_format: "csv",
          sheets: [
            {
              name: "staff",
              headers: ["Name", "Role"],
              rows: [
                { Name: "Dee", Role: "Ops" },
                { Name: "Eli", Role: "" },
              ],
              row_count: 2,
              truncated: false,
            },
          ],
          warnings: [],
        },
      },
      "PUT /admin/master-lists/employees": (init: RequestInit) => {
        puts.push({ body: JSON.parse(String(init.body)), ifMatch: ifMatch(init) });
        return { body: JSON.parse(String(init.body)), etag: '"3"' };
      },
    });
    const onClose = vi.fn();
    renderWithRefine(<TemplateUpload onClose={onClose} />);
    await waitFor(() =>
      expect(calls.filter((c) => c.path.startsWith("/admin/master-lists")).length).toBe(4),
    );
    fireEvent.change(screen.getByLabelText("CSV file"), {
      target: { files: [new File(["Name,Role\nDee,Ops\nEli,\n"], "staff.csv")] },
    });
    const preview = await screen.findByRole("table", { name: "New columns" });
    expect(
      within(preview)
        .getAllByRole("row")
        .map((r) => r.textContent),
    ).toEqual(["New columnSample value", "NameDee", "RoleOps"]);
    expect(
      screen.getByText(
        /2 columns and 2 rows from this file replace your current Employee list template \(1 rows/,
      ),
    ).toBeDefined();
    expect(calls.find((c) => c.path.startsWith("/admin/masters/parse"))!.path).toBe(
      "/admin/masters/parse?rows=all",
    );
    await waitFor(() => expect(footerButton("Replace template").disabled).toBe(false));
    fireEvent.click(footerButton("Replace template"));
    await waitFor(() => expect(onClose).toHaveBeenCalled(), { timeout: 3000 });
    expect(puts).toEqual([
      {
        body: {
          headers: ["Name", "Role"],
          rows: [
            ["Dee", "Ops"],
            ["Eli", ""],
          ],
        },
        ifMatch: '"2"',
      },
    ]);
  });
});
