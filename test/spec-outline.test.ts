import { describe, expect, it } from "vitest";
import { buildProjectSpecs } from "../server/specs/model";
import { coverage, currentSection, outline } from "../client/spec-outline";

const TEXT = `---
status: review
---
# SPEC-1: X

## Problem and outcome

P.

## User stories

| ID | As a | I want | So that |
| --- | --- | --- | --- |
| US-01 | a | b | c |
| US-02 | a | d | e |

## Functional requirements and business rules

### FR-01: One

Serves: US-01.

## Acceptance criteria and validation

| ID | Criterion | Covers | How it is proven |
| --- | --- | --- | --- |
| AC-01 | Works | FR-01 |  |
`;

describe("spec outline", () => {
  const [spec] = buildProjectSpecs("p", [{ file: "SPEC-1-x.md", path: "docs/specs/SPEC-1-x.md", text: TEXT, editedAt: 1 }], () => null);
  if (!spec) throw new Error("no spec");

  it("lists the sections the page draws", () => {
    expect(outline(spec, { scope: null, data: null, risks: null }).map((item) => item.key)).toEqual(["goal", "stories", "requirements", "acceptance", "order"]);
  });

  it("puts open questions first", () => {
    const asked = { ...spec, questions: [{ id: "O-01", text: "Per board?", options: [], recommended: null, dependency: false }] } as unknown as typeof spec;
    expect(outline(asked, { scope: null, data: null, risks: null }).map((item) => item.key).slice(0, 2)).toEqual(["questions", "goal"]);
  });

  it("joins the ids up", () => {
    expect(coverage(spec).map((row) => [row.key, row.cells.map((cell) => `${cell.id}:${cell.ok}`)])).toEqual([
      ["stories", ["US-01:true", "US-02:false"]],
      ["requirements", ["FR-01:true"]],
      ["acceptance", ["AC-01:false"]],
    ]);
  });

  it("marks the section being read", () => {
    const order = ["goal", "stories", "order"];
    expect(currentSection({ goal: 0, stories: 400, order: 900 }, order, 0)).toBe("goal");
    expect(currentSection({ goal: 0, stories: 400, order: 900 }, order, 350)).toBe("stories");
    expect(currentSection({ goal: 0, stories: 400, order: 900 }, order, 2000)).toBe("order");
  });
});
