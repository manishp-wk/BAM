import { fireEvent, render, screen } from "@testing-library/react";
import { App } from "antd";
import { describe, expect, test, vi } from "vitest";

import { GridMenu, type MenuActions } from "./grid-menu";
import { splitTopLevel } from "./grid-tools";
import { entry } from "./test-fixtures";

const E = entry({ stable_id: "SK-01" });
const menu = (over: Partial<MenuActions> = {}, entryless = false) => {
  const actions: MenuActions = {
    onAddRows: vi.fn(),
    onDuplicate: vi.fn(),
    onRetire: vi.fn(),
    onOpen: vi.fn(),
    ...over,
  };
  const onClose = vi.fn();
  render(
    <App>
      <GridMenu
        at={{ x: 10, y: 10, entry: entryless ? undefined : E }}
        master="Skills"
        editable
        actions={actions}
        onClose={onClose}
      />
    </App>,
  );
  return { actions, onClose };
};

describe("Masters grid menu (#972 PR 3)", () => {
  test("mui_9_t22 the row menu: Add N rows, Duplicate, Retire with its confirm, Open; arrows move, Esc closes", async () => {
    const { actions, onClose } = menu();
    const items = screen.getAllByRole("menuitem").map((i) => i.textContent);
    expect(items).toEqual(["Add 5 rows", "Duplicate row", "Retire row", "Open in editor"]);
    expect(document.activeElement?.textContent).toBe("Add 5 rows"); // focus starts in the menu
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(document.activeElement?.textContent).toBe("Duplicate row");
    fireEvent.keyDown(document.activeElement!, { key: "ArrowUp" });
    fireEvent.keyDown(document.activeElement!, { key: "ArrowUp" }); // wraps to the last
    expect(document.activeElement?.textContent).toBe("Open in editor");

    fireEvent.change(screen.getByLabelText("Number of rows to add"), { target: { value: "3" } });
    fireEvent.click(screen.getByRole("menuitem", { name: "Add 3 rows" }));
    expect(actions.onAddRows).toHaveBeenCalledWith(3);
    expect(onClose).toHaveBeenCalled();

    fireEvent.click(screen.getByRole("menuitem", { name: "Retire row" }));
    expect((await screen.findAllByText('Retire "SK-01" from Skills?')).length).toBeGreaterThan(0);
    expect(actions.onRetire).not.toHaveBeenCalled(); // only after the confirm

    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  test("mui_9_t22 a header's menu only says the workbook column is fixed", () => {
    menu({}, true);
    expect(screen.getByRole("menu", { name: "Column" }).textContent).toBe(
      "Fixed workbook column. Can't be deleted.",
    );
  });

  test("mui_9_t21 a cell stacks its top-level items; brackets, numbers and ids stay whole", () => {
    expect(splitTopLevel("ERP, CRM; Policies (IT, HR); Owner: Ann, 1,200 units, ORG:01")).toEqual([
      "ERP",
      "CRM",
      "Policies (IT, HR)",
      "Owner:",
      "Ann",
      "1,200 units",
      "ORG:01",
    ]);
    expect(splitTopLevel("https://example.test/a,b")).toEqual(["https://example.test/a", "b"]);
  });
});
