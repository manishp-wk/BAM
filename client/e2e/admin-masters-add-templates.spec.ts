import { readFileSync } from "node:fs";

import { expect, test, type Page } from "@playwright/test";

import {
  fakeMasters,
  json,
  LAYOUT,
  pageOverflow,
  row,
  seedRows,
  signInAs,
} from "./admin-masters-fake";

// #784 part 3: Add templates on `master-lists` (GET/PUT with If-Match) and the template downloads on the
// Organisation column headers, with the API faked at the proxy.

test.use({ actionTimeout: 15_000 });
test.beforeEach(async ({ page, baseURL }) => {
  await signInAs(page, "sbam-admin", baseURL!);
});

const STOCK: Record<string, string[]> = {
  employees: ["Employee", "Job title"],
  customers: ["Customer ID", "Customer / Audience"],
  assets: ["Asset ID", "Asset (hardware)"],
  systems: ["System ID", "System / tool (software)"],
};
const col = (header: string, field: string) => ({ header, field, description: `${header} help` });

/** master-lists in memory with real ETags, and an Organisation layout with the four list-backed columns. */
async function fakeTemplates(page: Page) {
  // one Organisation row, so its grid (and the headers with the downloads) is shown
  await fakeMasters(page, {
    rows: [...seedRows(), row("ORGANIZATION", "ORG-1", { org_id: "ORG-1", company_type: "Acme" })],
  });
  const lists = Object.fromEntries(
    Object.entries(STOCK).map(([k, headers]) => [
      k,
      { headers, rows: k === "customers" ? [["C-1", "=HYPERLINK(1)"]] : ([] as string[][]), v: 0 },
    ]),
  );
  const puts: { key: string; ifMatch?: string; body: unknown }[] = [];
  await page.route("**/api/proxy/api/v1/admin/master-types", (route) =>
    json(route, {
      ...LAYOUT,
      types: LAYOUT.types.map((t) =>
        t.master_type === "ORGANIZATION"
          ? {
              ...t,
              columns: [
                ...t.columns,
                col("Customers / Audience", "customers_audience"),
                col("Employees / Job Role", "employees_roles"),
              ],
            }
          : t,
      ),
    }),
  );
  await page.route("**/api/proxy/api/v1/admin/master-lists/*", async (route) => {
    const req = route.request();
    const key = new URL(req.url()).pathname.split("/").pop()!;
    const list = lists[key]!;
    if (req.method() === "PUT") {
      const ifMatch = req.headers()["if-match"];
      const body = req.postDataJSON() as { headers: string[]; rows: string[][] };
      puts.push({ key, ifMatch, body });
      if (ifMatch !== `"${list.v}"`) return json(route, { title: "Stale", status: 412 }, 412);
      Object.assign(list, body, { v: list.v + 1 });
    }
    return route.fulfill({
      json: { headers: list.headers, rows: list.rows },
      headers: { etag: `"${list.v}"` },
    });
  });
  return { puts, lists };
}

const openTemplates = async (page: Page) => {
  await page.goto("/admin/masters/tenant/organization");
  if (page.viewportSize()!.width < 640)
    await page.getByRole("button", { name: "Open navigation" }).click({ timeout: 45_000 });
  await page
    .getByRole("navigation", { name: "Masters" })
    .getByRole("button", { name: "Add templates" })
    .click({ timeout: 45_000 });
  return page.getByRole("dialog", { name: "Add templates" });
};

test("mui5_t37 Recommended: open a list, edit it and save it to BAM with If-Match", async ({
  page,
}) => {
  const { puts } = await fakeTemplates(page);
  const picker = await openTemplates(page);
  await expect(picker.getByText("Saved to BAM")).toBeVisible();
  await picker.getByRole("button", { name: /Employee list/ }).click();
  const view = page.getByRole("dialog", { name: "Employee list" });
  await view.getByRole("button", { name: "+ Add row" }).click();
  await view.getByLabel("Employee (row 1)").fill("Ann");
  await view.getByLabel("Job title (row 1)").fill("Lead");
  await view.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Employee list: saved to bam")).toBeVisible();
  expect(puts).toEqual([
    {
      key: "employees",
      ifMatch: '"0"',
      body: { headers: ["Employee", "Job title"], rows: [["Ann", "Lead"]] },
    },
  ]);
});

test("mui5_t38 Use your own: a csv is parsed by BAM, previewed and replaces the list", async ({
  page,
}) => {
  const { puts } = await fakeTemplates(page);
  await page.route("**/api/proxy/api/v1/admin/masters/parse**", (route) =>
    json(route, {
      file_name: "assets.csv",
      file_format: "csv",
      sheets: [
        {
          name: "assets",
          headers: ["Asset ID", "Asset (hardware)", "Site"],
          rows: [{ "Asset ID": "A-1", "Asset (hardware)": "Press", Site: "Pune" }],
          row_count: 1,
          truncated: false,
        },
      ],
      warnings: [],
    }),
  );
  const picker = await openTemplates(page);
  await picker.getByRole("button", { name: "Upload your own" }).click();
  const upload = page.getByRole("dialog", { name: /Upload a new/ });
  await upload.getByLabel("CSV file").setInputFiles({
    name: "assets.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("Asset ID,Asset (hardware),Site\nA-1,Press,Pune\n"),
  });
  // the columns match Assets better than the selected Employee list
  await expect(upload.getByText(/match the Assets \(Hardware\) template better/)).toBeVisible();
  // Only the OPEN list: antd keeps closed dropdowns in the page (hidden). In CI the list sometimes closes
  // again between opening and the click (the option goes "not visible"), so reopen it and retry until the
  // pick lands (#784 mui5_t38).
  const open = page.locator(".ant-select-dropdown:not(.ant-select-dropdown-hidden)");
  await expect(async () => {
    if (!(await open.isVisible()))
      await upload.getByRole("combobox", { name: "List" }).click({ force: true });
    await open
      .locator(".ant-select-item-option")
      .filter({ hasText: "Assets (Hardware)" })
      .click({ timeout: 3_000 });
  }).toPass({ timeout: 30_000 });
  await expect(upload.getByText(/match the .* template better/)).toHaveCount(0);
  await expect(upload.getByRole("table", { name: "New columns" })).toContainText("SitePune");
  await upload.getByRole("button", { name: "Replace template" }).click();
  await expect(page.getByText("Assets (Hardware) replaced: saved to bam")).toBeVisible();
  expect(puts).toEqual([
    {
      key: "assets",
      ifMatch: '"0"',
      body: { headers: ["Asset ID", "Asset (hardware)", "Site"], rows: [["A-1", "Press", "Pune"]] },
    },
  ]);
});

test("mui5_t39 the Organisation header downloads its list as CSV, formula cells guarded", async ({
  page,
}) => {
  await fakeTemplates(page);
  await page.goto("/admin/masters/tenant/organization");
  const button = page.getByRole("button", { name: /Download the Customers \/ Audience template/ });
  await expect(button).toBeVisible({ timeout: 45_000 });
  await expect(page.getByRole("button", { name: /Download the .* template/ })).toHaveCount(2);
  const [download] = await Promise.all([page.waitForEvent("download"), button.click()]);
  expect(download.suggestedFilename()).toBe("Customers - Audience.csv");
  const text = readFileSync(await download.path(), "utf8").replace(/^﻿/, "");
  expect(text.split("\r\n")).toEqual(["Customer ID,Customer / Audience", "C-1,'=HYPERLINK(1)"]);
});

test("mui5_t40 at 390px the template dialogs do not overflow the page", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await fakeTemplates(page);
  const picker = await openTemplates(page);
  await expect(picker.getByText("Use your own")).toBeVisible();
  for (const step of ["picker", "list"]) {
    const { by, offenders } = await pageOverflow(page);
    expect(by, `${step}: ${offenders.join(" | ")}`).toBeLessThanOrEqual(0);
    if (step === "picker")
      await picker.getByRole("button", { name: /Customers \/ Audience/ }).click();
    await expect(page.getByRole("dialog", { name: "Customers / Audience" })).toBeVisible();
  }
});
