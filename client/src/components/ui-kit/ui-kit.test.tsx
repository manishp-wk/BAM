import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";

import { PagePlaceholder } from "@/components/shell/page-placeholder";

import { ErrorPanel, HashChip, KNOWN_STATES, LOCKED_MESSAGE, StatusBadge } from ".";

describe("StatusBadge", () => {
  // KNOWN_STATES are the keys of a `satisfies Record<KnownState, Tone>` map, so they are every generated state
  // (E1.18-T02: a state added to the contracts fails `tsc` until it has a tone).
  test.each(KNOWN_STATES)("e1_18_t01 generated state %s renders a label and a tone", (state) => {
    const { container } = render(<StatusBadge status={state} />);
    const tag = container.querySelector(`[data-status="${state}"]`);
    expect(tag).not.toBeNull();
    expect(tag?.className).toMatch(/^pill tone-(ok|warn|err|info|muted)$/);
    expect(tag?.textContent).toMatch(/^[A-Z][\w ]+$/);
    expect(tag?.textContent).not.toBe("UNKNOWN");
  });

  test.each(["XYZ", "", "constructor", "building"])(
    "e1_18_t03 unrecognised status %j renders a neutral UNKNOWN badge",
    (status) => {
      const { container } = render(<StatusBadge status={status} />);
      const tag = container.querySelector('[data-status="UNKNOWN"]');
      expect(tag?.className).toBe("pill tone-muted");
      expect(tag?.textContent).toBe("UNKNOWN");
    },
  );
});

describe("HashChip", () => {
  const value = `sha256:${"ab12cd34".repeat(8)}`;

  test("e1_13_t05 shows the first 8 chars and copies the full value", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    render(<HashChip value={value} />);
    expect(screen.getByText("ab12cd34")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Copy hash" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(value));
  });

  test("e9_6 without a clipboard the full hash is shown selected to copy by hand", async () => {
    Object.assign(navigator, { clipboard: undefined });
    render(<HashChip value={value} />);
    fireEvent.click(screen.getByRole("button", { name: "Copy hash" }));
    const box = await screen.findByLabelText("Hash to copy");
    expect((box as HTMLInputElement).value).toBe(value);
  });

  test("e1_13_t05 rejects a malformed hash", () => {
    render(<HashChip value="sha256:not-a-hash" />);
    expect(screen.getByText("invalid hash")).toBeDefined();
  });
});

describe("ErrorPanel", () => {
  test("e1_13_t06 problem+json 423 shows the locked message", () => {
    render(<ErrorPanel problem={{ status: 423, title: "Locked", code: "SOW_LOCKED" }} />);
    expect(screen.getByText(LOCKED_MESSAGE)).toBeDefined();
    expect(LOCKED_MESSAGE).toMatch(/frozen \/ approved — create a new version/);
  });

  test("e1_13_t06 other problems show title and detail", () => {
    render(<ErrorPanel problem={{ status: 409, title: "Conflict", detail: "SOW changed" }} />);
    expect(screen.getByText("Conflict")).toBeDefined();
    expect(screen.getByText("SOW changed")).toBeDefined();
  });
});

describe("XSS", () => {
  test("e1_13_t07 a malicious project name renders as text", () => {
    const name = "<img src=x onerror=alert(1)>";
    const { container } = render(<PagePlaceholder title={name} empty="nothing" />);
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getAllByText(name).length).toBeGreaterThan(0);
  });
});
