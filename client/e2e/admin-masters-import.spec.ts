import { expect, test, type Page } from "@playwright/test";

import { fakeMasters, json, pageOverflow, row, signInAs } from "./admin-masters-fake";

// #784 part 4: Import agents and assistants (Tool Factory) and the Skills import (B5), with the API faked at the
// proxy. The bulk fake assigns the ids, like the server (#782), and adds the rows to the masters fake.

test.use({ actionTimeout: 15_000 });
test.beforeEach(async ({ page, baseURL }) => {
  await signInAs(page, "sbam-admin", baseURL!);
});

type Sheet = { headers: string[]; rows: Record<string, string>[] };

async function fakeImport(page: Page, sheet: Sheet | "422") {
  const { rows } = await fakeMasters(page);
  const bulks: { type: string; body: { mode: string; rows: Record<string, string>[] } }[] = [];
  await page.route("**/api/proxy/api/v1/admin/masters/parse**", (route) =>
    sheet === "422"
      ? json(route, { title: "The file can't be read", status: 422, detail: "not valid JSON" }, 422)
      : json(route, {
          file_name: "f",
          file_format: "csv",
          sheets: [{ name: "s", ...sheet, row_count: sheet.rows.length, truncated: false }],
          warnings: [],
        }),
  );
  await page.route("**/api/proxy/api/v1/admin/masters/*/bulk**", (route) => {
    const type = new URL(route.request().url()).pathname.split("/").at(-2)!;
    const body = route.request().postDataJSON() as (typeof bulks)[number]["body"];
    bulks.push({ type, body });
    const ids = body.rows.map((r, i) =>
      type === "AGENTS" ? `${r.kind === "Assistant" ? "AS" : "AG"}-9${i}` : `SK-9${i}`,
    );
    if (body.mode === "upsert")
      body.rows.forEach((r, i) =>
        rows.push(
          row(type, ids[i]!, { ...r, [type === "AGENTS" ? "agent_id" : "skill_id"]: ids[i]! }),
        ),
      );
    return json(route, {
      master_type: type,
      mode: body.mode,
      applied: body.mode === "upsert",
      created: ids,
      skipped_exact: 0,
      conflicts: [],
      errors: [],
    });
  });
  return bulks;
}

const AGENTS_CSV: Sheet = {
  headers: ["Agent Name", "Kind", "Tools"],
  rows: [
    { "Agent Name": "Quote bot", Kind: "Agent", Tools: "ERP" },
    { "Agent Name": "BOM checker", Kind: "Agent", Tools: "PLM" },
    { "Agent Name": "Sales helper", Kind: "Assistant", Tools: "CRM" },
  ],
};
const file = (name: string, text: string) => ({
  name,
  mimeType: "application/octet-stream",
  buffer: Buffer.from(text),
});
const openImport = async (page: Page, path: string) => {
  await page.goto(path);
  await page.getByRole("button", { name: "Import", exact: true }).click({ timeout: 45_000 });
};

test("mui5_t46 Tool Factory: 2 agents and 1 assistant are checked, imported and shown in their views", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const bulks = await fakeImport(page, AGENTS_CSV);
  await page.goto("/admin/masters/tenant/tools");
  await page.getByText("Agents", { exact: true }).click({ timeout: 45_000 });
  const importButton = page.getByRole("button", { name: "Import", exact: true });
  await importButton.hover();
  await expect(
    page.getByText("Import already built agents and assistants into the Tool Factory"),
  ).toBeVisible();
  await importButton.click();
  const dialog = page.getByRole("dialog", { name: "Import agents and assistants" });
  await dialog.getByLabel("File to import").setInputFiles(file("agents.csv", "x"));
  const found = dialog.getByRole("list", { name: "Found in the file" });
  await expect(found.getByRole("listitem")).toHaveCount(3);
  await expect(dialog.getByText("3 of 3 selected")).toBeVisible();
  await dialog.getByRole("button", { name: "Import 3 selected" }).click();
  await expect(dialog.getByText(/Checked: 3 new/)).toBeVisible();
  await dialog.getByRole("button", { name: "Confirm import" }).click();
  await expect(dialog.getByText(/Imported: 3 new/)).toBeVisible();
  expect(bulks.map((b) => [b.type, b.body.mode])).toEqual([
    ["AGENTS", "validate-only"],
    ["AGENTS", "upsert"],
  ]);
  expect(bulks[1]!.body.rows).toEqual([
    { agent_name: "Quote bot", kind: "Agent", tools: "ERP", source: "Imported · agents.csv" },
    { agent_name: "BOM checker", kind: "Agent", tools: "PLM", source: "Imported · agents.csv" },
    {
      agent_name: "Sales helper",
      kind: "Assistant",
      tools: "CRM",
      source: "Imported · agents.csv",
    },
  ]);
  await dialog.getByRole("button", { name: "Close" }).last().click();
  await expect(page.locator(".ag-row", { hasText: "Quote bot" })).toBeVisible();
  await expect(page.locator(".ag-row", { hasText: "Sales helper" })).toHaveCount(0);
  await page.getByText("Assistants", { exact: true }).click();
  await expect(page.locator(".ag-row", { hasText: "Sales helper" })).toBeVisible();
});

test("mui5_t47 Skills: Import reads a JSON file into SKILLS, with no kind", async ({ page }) => {
  const bulks = await fakeImport(page, {
    headers: ["Skill ID", "Skill"],
    rows: [
      { "Skill ID": "", Skill: "Intake" },
      { "Skill ID": "", Skill: "Quote" },
    ],
  });
  await openImport(page, "/admin/masters/tenant/skills");
  const dialog = page.getByRole("dialog", { name: "Import skills" });
  await dialog.getByLabel("File to import").setInputFiles(file("skills.json", "[]"));
  await expect(
    dialog.getByRole("list", { name: "Found in the file" }).getByRole("listitem"),
  ).toHaveCount(2);
  await expect(dialog.getByRole("radiogroup")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Import 2 selected" }).click();
  await expect(dialog.getByText(/Checked: 2 new/)).toBeVisible();
  expect(bulks).toEqual([
    {
      type: "SKILLS",
      body: {
        mode: "validate-only",
        rows: [
          { skill_id: "", skill: "Intake" },
          { skill_id: "", skill: "Quote" },
        ],
      },
    },
  ]);
});

test("mui5_t48 a parse 422 is shown inline and nothing can be imported", async ({ page }) => {
  await fakeImport(page, "422");
  await openImport(page, "/admin/masters/tenant/skills");
  const dialog = page.getByRole("dialog", { name: "Import skills" });
  await dialog.getByLabel("File to import").setInputFiles(file("skills.json", "{bad"));
  await expect(dialog.getByRole("alert")).toContainText("not valid JSON");
  await expect(dialog.getByRole("button", { name: /Import \d+ selected/ })).toBeDisabled();
});

test("mui5_t49 at 390px the Import dialog with a file read does not overflow the page", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await fakeImport(page, AGENTS_CSV);
  await page.goto("/admin/masters/tenant/tools");
  await page.getByText("Agents", { exact: true }).click({ timeout: 45_000 });
  await page.getByRole("button", { name: "Import", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Import agents and assistants" });
  await dialog.getByLabel("File to import").setInputFiles(file("agents.csv", "x"));
  await expect(dialog.getByText("3 of 3 selected")).toBeVisible();
  const { by, offenders } = await pageOverflow(page);
  expect(by, offenders.join(" | ")).toBeLessThanOrEqual(0);
});
