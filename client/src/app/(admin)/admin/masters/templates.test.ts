import { describe, expect, test } from "vitest";

import { columnDefs } from "./master-grid";
import { bestTemplate, listCsv } from "./templates";
import { info } from "./test-fixtures";

describe("Add templates helpers (#784 part 3)", () => {
  test("mui5_t30 the CSV download guards every formula start and quotes what needs it", () => {
    const csv = listCsv({
      headers: ["Employee", "=Role"],
      rows: [
        ["Ann", "=HYPERLINK(1)"],
        ["+Bob", "-1"],
        ["@cmd", "\tTab"],
        ['Say "hi", ok', "plain"],
      ],
    });
    expect(csv.split("\r\n")).toEqual([
      "Employee,'=Role",
      "Ann,'=HYPERLINK(1)",
      "'+Bob,'-1",
      "'@cmd,'\tTab",
      '"Say ""hi"", ok",plain',
    ]);
  });

  test("mui5_t31 the download icon sits on exactly the Organisation columns the 4 lists fill", () => {
    const org = info("ORGANIZATION", "Organizations", [
      ["Org ID", "org_id", ""],
      ["Customers / Audience", "customers_audience", ""],
      ["Employees / Job Role", "employees_roles", ""],
      ["Systems / tools (Software)", "systems_tools", ""],
      ["Assets (Hardware)", "assets", ""],
      ["Location", "location", ""],
    ]);
    const withIcon = (cols: ReturnType<typeof columnDefs>) =>
      cols
        .filter((c) => c.headerComponentParams?.innerHeaderComponentParams?.list)
        .map((c) => c.colId);
    expect(withIcon(columnDefs(org, false))).toEqual([
      "customers_audience",
      "employees_roles",
      "systems_tools",
      "assets",
    ]);
    // the same field names on another master get no icon
    const rules = info("RULES", "Rules", [["Assets", "assets", ""]]);
    expect(withIcon(columnDefs(rules, false))).toEqual([]);
  });

  test("mui5_t32 an upload's columns are matched to the list whose headers they share most", () => {
    const current = {
      employees: ["Employee", "Job title", "Department"],
      assets: ["Asset ID", "Asset (hardware)", "Location", "Org ID"],
    };
    expect(bestTemplate(["asset id", "Location", "Org-ID"], current)?.key).toBe("assets");
    expect(bestTemplate(["Nothing", "Shared"], current)).toBeNull();
  });
});
