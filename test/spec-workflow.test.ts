import { describe, expect, it } from "vitest";
import { buildProjectSpecs, extractProposal, lineDiff, parseSpec, readQuestions, resolveQuestions, trimDiff, type SpecInput } from "../server/specs/model";

const LABELS = `---
status: draft
---

# Labels

## Goal

Let teams tag cards with coloured labels and filter a board by them.

## User stories

- As a team member, I want to add and remove labels on a card, so that I can group work.
- As a lead, I want to filter a board by label, so that I see one kind of work.
- As a lead, I want to rename and delete labels, so that the list stays tidy.
- Weekly email of labelled cards.

## Acceptance

- A card can have any number of labels.
- Filtering a board of 500 cards by label takes under 200 ms.
- Labels look nice on small screens.

## Open questions

- Are labels per board or per workspace?
  - Recommended: Per workspace — one list to keep tidy
  - Option: Per board
- [x] Do we need colours?
- Can a label be renamed after use?
  - Option: Yes
  - Option: No

## Notes

Keep it small.
`;

describe("open questions", () => {
  it("reads questions, the recommended answer first, and skips ticked ones", () => {
    const spec = parseSpec("SPEC-1205-labels.md", LABELS);
    expect(spec.questions).toHaveLength(2);
    expect(spec.questions[0]).toMatchObject({
      id: "are-labels-per-board-or-per-workspace",
      options: ["Per workspace", "Per board"],
      recommended: 0,
      reason: "one list to keep tidy",
    });
    expect(spec.questions[1]).toMatchObject({ options: ["Yes", "No"], recommended: null });
  });

  it("moves answered questions to a new Decisions section and keeps the rest", () => {
    const next = resolveQuestions(LABELS, [{ questionId: "are-labels-per-board-or-per-workspace", answer: "Per workspace", note: "Matches filters." }], "2026-12-01");
    expect(next).not.toBeNull();
    const parsed = parseSpec("SPEC-1205-labels.md", next as string);
    expect(parsed.questions.map((q) => q.text)).toEqual(["Can a label be renamed after use?"]);
    expect(parsed.decisions).toEqual(["Are labels per board or per workspace? → Per workspace. Matches filters. (2026-12-01)"]);
    expect(next).toContain("## Decisions\n\n- Are labels");
    expect(next).toContain("## Notes\n\nKeep it small.");
    expect(next).toContain("- [x] Do we need colours?");
    expect(next).not.toContain("Recommended: Per workspace");
  });

  it("appends to an existing Decisions list and writes None when all are answered", () => {
    const text = "# A\n\n## Open questions\n\n- One?\n  - Option: x\n\n## Decisions\n\n- Earlier → yes (2026-11-01)\n";
    const next = resolveQuestions(text, [{ questionId: "one", answer: "x", note: "" }], "2026-12-01") as string;
    expect(next).toBe("# A\n\n## Open questions\n\nNone.\n\n## Decisions\n\n- Earlier → yes (2026-11-01)\n- One? → x (2026-12-01)\n");
  });

  it("returns null when no id matches", () => {
    expect(resolveQuestions(LABELS, [{ questionId: "nope", answer: "x", note: "" }], "d")).toBeNull();
    expect(readQuestions(["- Q?", "  - Recommended: A (because)"])[0]).toMatchObject({ options: ["A"], reason: "because" });
  });
});

describe("review hints", () => {
  const input = (file: string, text: string): SpecInput => ({ file, path: `docs/specs/${file}`, text, editedAt: 1 });

  it("points at vague acceptance, uncovered stories, odd story form and open questions", () => {
    const [entry] = buildProjectSpecs("p", [input("SPEC-1205-labels.md", LABELS)], () => null);
    const hints = entry?.hints ?? [];
    expect(hints).toContainEqual({ target: "accept:2", kind: "vague", text: "\"nice\" can't be checked. Say what should be true." });
    expect(hints).toContainEqual({ target: "story:3", kind: "form", text: "Story 4 isn't written as As a / I want / so that." });
    expect(hints).toContainEqual({ target: "story:2", kind: "uncovered", text: "No acceptance line seems to cover story 3." });
    expect(hints.find((hint) => hint.kind === "questions")?.text).toBe("2 open questions left.");
  });

  it("flags a story repeated in another spec", () => {
    const other = "# B\n\n## User stories\n\n- As a lead, I want to filter a board by label, so that I see one kind of work.\n";
    const entries = buildProjectSpecs("p", [input("SPEC-1205-labels.md", LABELS), input("SPEC-1206-filters.md", other)], () => null);
    expect(entries[0]?.hints).toContainEqual({ target: "story:1", kind: "overlap", text: "Story 2 is also story 1 of SPEC-1206." });
  });
});

describe("proposals", () => {
  it("takes the last spec block and the rest as the note", () => {
    const message = "Here you go.\n\n```spec\n# A\nold\n```\n\nThen:\n\n```spec\n# A\nnew\n```\n\nDone.";
    expect(extractProposal(message)).toEqual({ text: "# A\nnew\n", note: "Here you go.\n\n```spec\n# A\nold\n```\n\nThen:\n\nDone." });
    expect(extractProposal("no block")).toBeNull();
  });

  it("diffs lines and trims long unchanged runs", () => {
    const diff = lineDiff("a\nb\nc\n", "a\nB\nc\nd\n");
    expect(diff).toEqual([
      { kind: "same", text: "a" },
      { kind: "del", text: "b" },
      { kind: "add", text: "B" },
      { kind: "same", text: "c" },
      { kind: "add", text: "d" },
    ]);
    const long = Array.from({ length: 20 }, (_, i) => `l${i}`).join("\n");
    const trimmed = trimDiff(lineDiff(long, long.replace("l10", "L10")), 1);
    expect(trimmed.map((line) => line.text)).toEqual(["… 9 unchanged lines", "l9", "l10", "L10", "l11", "… 8 unchanged lines"]);
  });
});

describe("review state and the spec agent's text", async () => {
  const { applyReviewPatch } = await import("../server/specs/review");
  const { commentsMessage, firstMessage, foldTimeline, specContext } = await import("../server/specs/agent-text");

  it("un-reads sections when the file changed, and keeps ticks and comments", () => {
    let review = applyReviewPatch(null, { op: "read", section: "goal", on: true, editedAt: 1 }, 10, () => "c1");
    review = applyReviewPatch(review, { op: "check", check: "goal", mark: "yes", why: "" }, 10);
    review = applyReviewPatch(review, { op: "comment", target: "story:3", quote: "weekly email", kind: "change", text: "Move it" }, 11, () => "c1");
    expect(review).toMatchObject({ editedAt: 1, read: ["goal"], checks: { goal: "yes" }, comments: [{ id: "c1", sentAt: null }] });
    review = applyReviewPatch(review, { op: "read", section: "stories", on: true, editedAt: 2 }, 12);
    expect(review?.read).toEqual(["stories"]);
    expect(review?.checks).toEqual({ goal: "yes" });
    expect(applyReviewPatch(review, { op: "check", check: "goal", mark: null, why: "" }, 13)?.checks).toEqual({});
    expect(applyReviewPatch(review, { op: "uncomment", commentId: "c1" }, 13)?.comments).toEqual([]);
    expect(applyReviewPatch(review, { op: "reset" }, 13)).toBeNull();
  });

  it("hides the spec context in the chat, joins agent chunks and folds tool work into one row", () => {
    const first = firstMessage(specContext({ id: "SPEC-1205", title: "Labels", path: "docs/specs/x.md" }, "/p/docs/specs/x.md"), "Split it");
    const messages = foldTimeline(
      [
        { item: { type: "user_message", text: first }, timestamp: "2026-12-01T10:00:00Z" },
        { item: { type: "assistant_message", text: "Here ", messageId: "m1" } },
        { item: { type: "assistant_message", text: "you go.", messageId: "m1" } },
        { item: { type: "tool_call", callId: "a", name: "Read", status: "running", detail: { type: "read", filePath: "/p/docs/specs/x.md" } } },
        { item: { type: "tool_call", callId: "a", name: "Read", status: "completed", detail: { type: "read", filePath: "/p/docs/specs/x.md" } } },
        { item: { type: "tool_call", callId: "b", name: "Edit", status: "completed", detail: { type: "edit", filePath: "/p/docs/specs/x.md" } } },
        { item: { type: "tool_call", callId: "c", name: "Edit", status: "completed", detail: { type: "edit", filePath: "/p/docs/CHANGELOG.md" } } },
        { item: { type: "assistant_message", text: "Done." } },
      ],
      5,
    );
    expect(messages.map((message) => [message.role, message.text])).toEqual([
      ["user", "Split it"],
      ["agent", "Here you go."],
      ["tool", "Read 1 file · Edited 2 files"],
      ["agent", "Done."],
    ]);
    expect(messages[2]?.items).toEqual(["x.md", "CHANGELOG.md"]);
    expect(first).toContain("SPEC-1205");
    expect(first).not.toContain("Don't create, edit or delete any file");
  });

  it("writes review comments as one message", () => {
    const text = commentsMessage([{ id: "1", target: "story:3", quote: "weekly email", kind: "change", text: "Move it", at: 1, sentAt: null }]);
    expect(text).toContain('- Change request on Story 4 ("weekly email"): Move it');
  });
});
