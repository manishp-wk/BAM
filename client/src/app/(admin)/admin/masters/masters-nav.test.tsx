import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";

import { fakeApi, renderWithRefine } from "../projects/test-harness";
import { MastersNav } from "./masters-nav";
import { entry, LAYOUT } from "./test-fixtures";

afterEach(() => vi.unstubAllGlobals());

const rows = (n: number) => ({
  body: { items: Array.from({ length: n }, (_, i) => entry({ id: `id-${i}` })) },
});

const render = () => {
  fakeApi({
    "GET /admin/masters/ORGANIZATION": rows(2),
    "GET /admin/masters/RULES": rows(1),
    "GET /admin/masters/SKILLS": rows(3),
    "GET /admin/masters/TOOLING": rows(1),
    "GET /admin/masters/AGENTS": rows(2),
    "GET /admin/master-documents": { body: { items: [] } },
  });
  renderWithRefine(<MastersNav base="/admin/masters/tenant" master="skills" layout={LAYOUT} />);
};
const branch = (name: string) => screen.getByRole("link", { name: new RegExp(`^${name}`) });

describe("Admin Masters NAVIGATE (#972 PR 2)", () => {
  test("mui_9_t09 four branches with counts from the lists, Rules nested under Organisations", async () => {
    render();
    const tree = document.getElementById("masters-branches")!;
    const top = [...tree.children].map((li) => li.querySelector("a .mt-label")?.textContent);
    expect(top).toEqual(["Organisations", "Skills", "Tool Factory", "Documents"]);
    expect(within(tree.children[0] as HTMLElement).getByText("Rules Engine")).toBeDefined();
    await waitFor(() => expect(branch("Tool Factory").textContent).toBe("Tool Factory3"));
    expect(branch("Organisations").textContent).toBe("Organisations2");
    expect(branch("Rules Engine").textContent).toBe("Rules Engine1");
    expect(branch("Skills").getAttribute("aria-current")).toBe("page");
    expect(branch("Skills").getAttribute("href")).toBe("/admin/masters/tenant/skills");
    await waitFor(() => expect(branch("Documents").textContent).toBe("Documents0"));
  });

  test("mui_9_t09 the ⓘ opens on hover, focus and click, and closes on Esc", async () => {
    render();
    const info = screen.getByRole("button", { name: "Information about Skills" });
    const region = () => screen.queryByRole("region", { name: "Skills information" });
    fireEvent.mouseEnter(info);
    expect(region()).not.toBeNull();
    fireEvent.mouseLeave(info);
    await waitFor(() => expect(region()).toBeNull()); // after the 180 ms delay
    act(() => info.focus());
    expect(region()).not.toBeNull();
    fireEvent.keyDown(info, { key: "Escape" });
    expect(region()).toBeNull();
    fireEvent.click(info);
    expect(region()).not.toBeNull();
    fireEvent.click(info); // a second click keeps it open: a real click focuses first, then clicks
    expect(region()).not.toBeNull();
    fireEvent.keyDown(info, { key: "Escape" });
    expect(region()).toBeNull();
  });

  test("mui_9_t10 the field guide lists every column with its master-types description", () => {
    render();
    fireEvent.click(screen.getByRole("button", { name: "Information about Rules Engine" }));
    const panel = screen.getByRole("region", { name: "Rules Engine information" });
    const rules = LAYOUT.types.find((t) => t.master_type === "RULES")!;
    const guide = [...panel.querySelectorAll(".mi-row")].map((r) => [
      r.children[0]?.textContent,
      r.children[1]?.textContent,
    ]);
    expect(guide).toEqual(rules.columns.map((c) => [c.header, c.description]));
    // The Masters root lists every README row.
    fireEvent.click(screen.getByRole("button", { name: "Information about Masters" }));
    expect(screen.getByRole("region", { name: "Masters information" }).textContent).toContain(
      "1. STRUCTURE",
    );
  });

  test("mui_9_t13 Add files and Add templates open the coming-in-#784 dialog", async () => {
    render();
    for (const [label, part] of [
      ["Add files", 2],
      ["Add templates", 3],
    ] as const) {
      fireEvent.click(screen.getByRole("button", { name: label }));
      // antd gives every test modal the same aria-labelledby id, so find the dialog by its text
      const text = await screen.findByText(`${label} is coming in #784 part ${part}/4.`, {
        exact: false,
      });
      const dialog = text.closest<HTMLElement>("[role=dialog]")!;
      expect(within(dialog).getByRole("link").getAttribute("href")).toContain("/issues/784");
      fireEvent.click(within(dialog).getAllByRole("button", { name: "Close" }).at(-1)!);
    }
  });
});
