import { render, screen, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";

import { PageHead } from "./page-head";

describe("PageHead (#972)", () => {
  test("mui_9_t03 kicker, title, hint, body and a footer with status and one primary action", () => {
    const { container } = render(
      <PageHead
        kicker="Admin"
        title="Projects"
        hint="Create tenant projects"
        footer={{ status: "3 active", action: <button type="button">New project</button> }}
      >
        <p>table</p>
      </PageHead>,
    );
    const heading = screen.getByRole("heading", { level: 1 });
    expect(heading.querySelector(".ph-kicker")?.textContent).toBe("Admin");
    expect(heading.querySelector(".ph-name")?.textContent).toBe("Projects");
    expect(screen.getByText("Create tenant projects").className).toBe("ph-hint");
    expect(container.querySelector(".ph-body")?.textContent).toBe("table");
    const foot = container.querySelector("footer.ph-foot") as HTMLElement;
    expect(within(foot).getByText("3 active")).toBeTruthy();
    expect(
      within(foot)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["New project"]);
  });

  test("mui_9_t03 no footer when none is given", () => {
    const { container } = render(<PageHead kicker="Admin" title="Tenants" />);
    expect(container.querySelector(".ph-foot")).toBeNull();
    expect(container.querySelector(".ph-hint")).toBeNull();
  });
});
