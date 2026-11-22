import { describe, expect, test } from "vitest";

import type { ParsedSheet } from "@/contracts";

import { autoMap, blocked, mapRows, matchScore, suggest, summary } from "./add-files-tools";
import { info, LAYOUT } from "./test-fixtures";

const sheet = (headers: string[], over: Partial<ParsedSheet> = {}): ParsedSheet => ({
  name: "Sheet1",
  headers,
  rows: [],
  row_count: 3,
  truncated: false,
  ...over,
});

describe("Add files mapping (#784 part 2)", () => {
  test("mui5_t19 the suggested master is the one whose columns match most headers, with its match %", () => {
    const rules = sheet(["Domain Rule", "PCB Panelization", "Owner"]);
    expect(suggest(rules, LAYOUT.types)).toMatchObject({ type: "RULES", score: 67 });
    const skills = sheet(["skill"]);
    expect(suggest(skills, LAYOUT.types)).toMatchObject({ type: "SKILLS", score: 100 });
    // Filetype is frozen: never a target, even on a perfect match
    expect(suggest(sheet(["File Format"]), LAYOUT.types)?.type).not.toBe("FILETYPE");
  });

  test("mui5_t20 columns map by header or field name, each field once; the rest is ignored", () => {
    const rules = info("RULES", "Rules", [
      ["Domain Rule", "domain_rule", ""],
      ["Misc", "misc", ""],
    ]);
    const mapping = autoMap(["domain_rule", "MISC", "Misc", "Notes"], rules);
    expect(mapping).toEqual({ domain_rule: "domain_rule", MISC: "misc", Misc: "", Notes: "" });
    expect(matchScore(["domain_rule", "MISC", "Misc", "Notes"], mapping)).toBe(50);
    expect(
      mapRows(
        [{ domain_rule: "R1", MISC: "x", Misc: "y", Notes: "n" }, { domain_rule: "R2" }],
        mapping,
      ),
    ).toEqual([
      { domain_rule: "R1", misc: "x" },
      { domain_rule: "R2", misc: "" },
    ]);
  });

  test("mui5_t21 under 60% needs mapping; the summary counts tables, ready and need mapping", () => {
    expect(
      summary([
        { score: 100, blocked: null },
        { score: 60, blocked: null },
        { score: 59, blocked: null },
        { score: 100, blocked: "over the limit" },
      ]),
    ).toBe("4 tables · 2 ready · 2 need mapping");
  });

  test("mui5_t22 a table over the 5,000-row import limit, or with no rows, is blocked", () => {
    expect(blocked(sheet(["a"], { row_count: 5_001, truncated: true }))).toBe(
      "5001 rows: over the 5,000-row import limit, use Import workbook",
    );
    expect(blocked(sheet(["a"], { row_count: 0 }))).toBe("No rows to import");
    expect(blocked(sheet(["a"], { row_count: 5_000 }))).toBeNull();
  });
});
