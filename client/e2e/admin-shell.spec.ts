import { expect, test, type Page } from "@playwright/test";

// MUI-6 (#785): the admin shell and /login-admin in the approved BuLLM look. The default project runs
// `next dev` with the dev role cookie and no sbam-api, so the API is faked at the proxy.

const asAdmin = async (page: Page, baseURL: string) => {
  await page
    .context()
    .addCookies([{ name: "sbam_dev_roles", value: "sbam-admin,sbam-fde", url: baseURL }]);
  await page.route(/\/api\/proxy\/api\/v1\/.*/, (route) =>
    route.fulfill({ contentType: "application/json", body: JSON.stringify({ items: [] }) }),
  );
};

const noOverflow = async (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

for (const width of [320, 390]) {
  test(`mui_6_t08 no page overflow at ${width}px on /admin/projects and /login-admin`, async ({
    page,
    baseURL,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    await asAdmin(page, baseURL!);
    await page.goto("/admin/projects");
    const burger = page.getByRole("button", { name: "Open navigation" });
    await expect(burger).toBeVisible();
    await expect.poll(() => noOverflow(page)).toBe(true); // the sider's collapse animates on first load
    await burger.click(); // the open nav overlays the page, it doesn't widen it
    await expect(page.getByRole("button", { name: "Close navigation" })).toBeVisible();
    await expect.poll(() => noOverflow(page)).toBe(true); // the sider's collapse animates on first load

    await page.context().clearCookies();
    await page.goto("/login-admin");
    await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
    await expect.poll(() => noOverflow(page)).toBe(true); // the sider's collapse animates on first load
  });
}

test("mui_6_t09 theme toggle persists across reloads and the account menu signs out", async ({
  page,
  baseURL,
}) => {
  await asAdmin(page, baseURL!);
  await page.goto("/admin/projects");
  const shell = page.locator(".portal-shell");
  await expect(shell).toHaveAttribute("data-theme", "light");
  await page.getByRole("button", { name: "Switch to dark mode" }).click();
  await expect(shell).toHaveAttribute("data-theme", "dark");
  await page.reload();
  await expect(page.locator(".portal-shell")).toHaveAttribute("data-theme", "dark");

  const avatar = page.getByRole("button", { name: "Account menu" });
  await avatar.click();
  const menu = page.getByRole("menu", { name: "Account" });
  await expect(menu.getByRole("menuitem", { name: "FDE portal" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(avatar).toBeFocused();
  await avatar.click();
  await menu.getByRole("menuitem", { name: "Sign out" }).click();
  await page.waitForURL(/\/login-(admin|fde)/);
});

test("mui_6_t10 /login-admin is the BuLLM login with the admin choices", async ({ page }) => {
  await page.goto("/login-admin");
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign in as Admin" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign in as Super-admin" })).toBeVisible();
  await expect(page.getByRole("link", { name: "FDE? Use the FDE login" })).toBeVisible();
});

// MUI-9 (#972) PR 1: the admin pages in the FDE Workbench frame.
const SHOTS = process.env.SHOTS_DIR;
const slow = expect.configure({ timeout: 45_000 }); // next dev compiles each route on first visit

const SRIM = {
  defaults: {
    orchestration: { router: "Temporal", trigger: "HTTP_POST_Payload_plus_Variables" },
    execution: { engine: "FastMCP_Execution_Engine" },
    gateway: { route_via: "MCP_Jungle_Gateway_Reverse_Proxy" },
    persistence: { database: "PostgreSQL", action: "Execute_SQL_Queries_via_Postgres_MCP" },
    audit: { telemetry: "PostgreSQL_Audit_Logs" },
    ui: { target: "SRIM_UI_Canvas", method: "Embedded_iFrames_Widgets" },
  },
  is_default: true,
};

const asAdminWithPages = async (page: Page, baseURL: string) => {
  await asAdmin(page, baseURL);
  await page.route(/\/api\/proxy\/api\/v1\/admin\/srim-defaults/, (route) =>
    route.fulfill({ contentType: "application/json", body: JSON.stringify(SRIM) }),
  );
};

const PAGES = [
  ["/admin/projects", "Projects"],
  ["/admin/users", "Users & Roles"],
  ["/admin/registry", "Runtime registry"],
  ["/admin/srim-defaults", "SRIM runtime defaults"],
  ["/admin/token-caps", "Token caps"],
  ["/admin/tenants", "Tenants"],
] as const;

for (const theme of ["light", "dark"] as const) {
  test(`mui_9_t05 each admin page loads in the frame with its kicker and title (${theme})`, async ({
    page,
    baseURL,
  }) => {
    test.setTimeout(240_000); // six routes, each compiled by next dev on first visit
    await asAdminWithPages(page, baseURL!);
    await page.addInitScript((t) => window.localStorage.setItem("sbam-admin-theme", t), theme);
    for (const [path, title] of PAGES) {
      await page.goto(path);
      const head = page.locator(".ph-title");
      await slow(head.locator(".ph-kicker")).toHaveText("Admin");
      await slow(head.locator(".ph-name")).toHaveText(title);
      await expect(page.locator(".admin-frame")).toHaveAttribute("data-theme", theme);
      await expect(page.locator("#portal-nav [aria-current=page]")).toBeVisible();
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/${path.split("/").pop()}-${theme}.png` });
    }
    // Inter is loaded for the admin routes
    const font = await page
      .locator(".admin-frame")
      .evaluate((el) => getComputedStyle(el).fontFamily);
    expect(font).toMatch(/Inter/);
  });
}

for (const width of [320, 390]) {
  test(`mui_9_t06 ${width}px: no overflow, the hamburger opens NAVIGATE, the scrim closes it`, async ({
    page,
    baseURL,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    await asAdminWithPages(page, baseURL!);
    await page.goto("/admin/users");
    const nav = page.locator("#portal-nav");
    await slow(page.getByRole("button", { name: "Open navigation" })).toBeVisible();
    await expect(nav).toBeHidden();
    await expect.poll(() => noOverflow(page)).toBe(true);
    await page.getByRole("button", { name: "Open navigation" }).click();
    await expect(nav).toBeVisible();
    await expect.poll(() => noOverflow(page)).toBe(true);
    await page.mouse.click(width - 5, 790); // the scrim, outside the drawer
    await expect(nav).toBeHidden();
  });
}

test("mui_9_t07 the Admin <-> Masters switch round-trip keeps the session", async ({
  page,
  baseURL,
}) => {
  await asAdminWithPages(page, baseURL!);
  await page.goto("/admin/projects");
  const toggle = page.getByRole("navigation", { name: "Admin mode" });
  await slow(toggle.getByRole("link", { name: "Admin", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await toggle.getByRole("link", { name: "Admin Masters" }).click();
  await slow(page).toHaveURL(/\/admin\/masters$/);
  await slow(
    page.locator("#portal-nav").getByRole("link", { name: "Tenant masters" }),
  ).toBeVisible();
  await toggle.getByRole("link", { name: "Admin", exact: true }).click();
  await slow(page).toHaveURL(/\/admin\/projects$/); // never sent back to a login page
  await slow(
    page.locator("#portal-nav").getByRole("link", { name: "Users & Roles" }),
  ).toBeVisible();
});

test("mui_9_t08 dark mode: no white or #e5e7eb background on the admin pages", async ({
  page,
  baseURL,
}) => {
  test.setTimeout(240_000);
  await asAdminWithPages(page, baseURL!);
  await page.addInitScript(() => window.localStorage.setItem("sbam-admin-theme", "dark"));
  for (const [path, title] of PAGES) {
    await page.goto(path);
    await slow(page.locator(".ph-name")).toHaveText(title);
    await expect(page.locator(".admin-frame")).toHaveAttribute("data-theme", "dark");
    const light = await page.evaluate(() =>
      [...document.querySelectorAll("body *")]
        .filter((el) => !el.closest("img") && el.getClientRects().length > 0)
        .filter((el) =>
          ["rgb(255, 255, 255)", "rgb(229, 231, 235)"].includes(
            getComputedStyle(el).backgroundColor,
          ),
        )
        .map((el) => `${el.tagName}.${el.className}`),
    );
    expect(light, path).toEqual([]);
  }
});
