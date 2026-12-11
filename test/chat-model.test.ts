import { describe, expect, it } from "vitest";
import { changedLines, chatBlocks, inlineRuns, settleDraft, withContext } from "../client/chat-model";

describe("spec chat helpers", () => {
  it("Fix and Answer fill the box with the spec id and the item", () => {
    expect(settleDraft("SPEC-2001", { kind: "warn", ref: "AC-04", label: "serves no story", to: { part: "acceptance" } })).toBe("SPEC-2001 AC-04: serves no story. Fix it in the spec.");
    expect(settleDraft("SPEC-2001", { kind: "decide", ref: null, label: "2 open questions", to: { mode: "questions" } })).toBe("SPEC-2001 open questions: ");
    expect(settleDraft("SPEC-2001", { kind: "decide", ref: "G-1", label: "gap to decide", to: { part: "gaps" } })).toBe("SPEC-2001 G-1 (gap to decide): I decide ");
  });

  it("splits agent text into bold, code and id chips", () => {
    expect(inlineRuns("**AC-04** now reads `ticks within 5 s`, see FR-03 and `US-01`")).toEqual([
      { kind: "bold", text: "AC-04" },
      { kind: "text", text: " now reads " },
      { kind: "code", text: "ticks within 5 s" },
      { kind: "text", text: ", see " },
      { kind: "id", text: "FR-03" },
      { kind: "text", text: " and " },
      { kind: "id", text: "US-01" },
    ]);
  });

  it("reads blocks and folds a whole-spec block into one line", () => {
    const blocks = chatBlocks("# Done\nChanged AC-04\nand FR-03.\n\n- one\n  - two\n```spec\n---\nid: x\n```\n```ts\nconst a = 1;\n```");
    expect(blocks.map((block) => block.kind)).toEqual(["heading", "para", "bullet", "bullet", "para", "code"]);
    expect(blocks[1]).toEqual({ kind: "para", text: "Changed AC-04 and FR-03." });
    expect(blocks[3]).toMatchObject({ depth: 1 });
  });

  it("shows only changed lines and names the part you attached", () => {
    const { lines, more } = changedLines([{ kind: "same", text: "a" }, { kind: "del", text: "b" }, { kind: "add", text: "c" }, { kind: "add", text: "d" }], 2);
    expect(lines.map((line) => line.text)).toEqual(["b", "c"]);
    expect(more).toBe(1);
    expect(withContext("tighten it", "SPEC-1", "AC-04")).toBe("SPEC-1 AC-04: tighten it");
    expect(withContext("tighten AC-04", "SPEC-1", "AC-04")).toBe("tighten AC-04");
  });
});

describe("readableLine", () => {
  it("reads a table row as cells", async () => {
    const { readableLine } = await import("../client/chat-model");
    expect(readableLine("| AC-04 | Ticks within 5 s | FR-03 | e2e |")).toBe("AC-04 · Ticks within 5 s · FR-03 · e2e");
    expect(readableLine("## **UI-02** Setup")).toBe("UI-02 Setup");
  });
});
