/**
 * Pure rules for the spec page's part tabs and ribbon: how stories join up with acceptance, contract calls,
 * design and known gaps, and what still stands between the spec and building it. Only points
 * things out; nothing here changes a file. Unit tested in test/spec-linked.test.ts.
 */
import type { ContractOp, DesignFrame, SpecEntry, SpecGap, SpecLinked } from "../shared/specs";

export type Part = "doc" | "stories" | "acceptance" | "contract" | "design" | "gaps" | "changelog";

/** Ready, partly there, needs a look, or not there at all. Always drawn as a shape, never by colour alone. */
export type PartState = "ok" | "part" | "warn" | "none";

export interface TraceRow {
  index: number;
  id: string;
  text: string;
  /** Indexes into acceptance. */
  accept: number[];
  ops: ContractOp[];
  /** UI ids, each with whether it has a drawing. */
  ui: { id: string; drawn: boolean }[];
  gaps: SpecGap[];
}

type TraceSpec = Pick<SpecEntry, "stories" | "storyIds" | "storyBodies" | "acceptIds" | "acceptCovers" | "acceptance" | "requirements" | "surfaces">;

/** The stories an acceptance line serves: named in Covers, or through an FR that serves them. */
export function storiesOfAccept(spec: TraceSpec, index: number): string[] {
  const out = new Set<string>();
  for (const id of spec.acceptCovers[index] ?? []) {
    const upper = id.toUpperCase();
    if (upper.startsWith("US-")) out.add(upper);
    const fr = spec.requirements.find((entry) => entry.id.toUpperCase() === upper);
    for (const story of fr?.serves ?? []) out.add(story.toUpperCase());
  }
  return [...out];
}

export function drawnSurfaces(spec: Pick<SpecEntry, "surfaces">, design: readonly DesignFrame[]): Set<string> {
  const drawn = new Set(spec.surfaces.filter((surface) => surface.mockup).map((surface) => surface.id.toUpperCase()));
  for (const frame of design) if (frame.ui && frame.exists) drawn.add(frame.ui.toUpperCase());
  return drawn;
}

export function traceRows(spec: TraceSpec, linked: SpecLinked | null): TraceRow[] {
  const ops = linked?.contract?.ops ?? [];
  const drawn = drawnSurfaces(spec, linked?.design ?? []);
  return spec.stories.map((text, index) => {
    const id = (spec.storyIds[index] || `Story ${index + 1}`).toUpperCase();
    const frs = spec.requirements.filter((fr) => fr.serves.some((story) => story.toUpperCase() === id)).map((fr) => fr.id.toUpperCase());
    const accept = spec.acceptance.map((_, at) => at).filter((at) => storiesOfAccept(spec, at).includes(id));
    const acIds = accept.map((at) => (spec.acceptIds[at] ?? "").toUpperCase()).filter(Boolean);
    const mine = new Set([id, ...frs, ...acIds]);
    const ui = spec.surfaces
      .filter((surface) => `${surface.title} ${surface.text ?? ""}`.toUpperCase().includes(id) || frs.some((fr) => `${surface.text ?? ""}`.toUpperCase().includes(fr)))
      .map((surface) => ({ id: surface.id, drawn: drawn.has(surface.id.toUpperCase()) }));
    return {
      index,
      id,
      text,
      accept,
      ops: ops.filter((op) => op.uses.some((use) => mine.has(use.toUpperCase()))),
      ui,
      gaps: (linked?.gaps ?? []).filter((gap) => gap.ref !== null && mine.has(gap.ref.toUpperCase())),
    };
  });
}

/** Acceptance lines that serve no story (only when the spec has story ids to serve). */
export function orphanAccept(spec: TraceSpec): number[] {
  if (!spec.storyIds.some(Boolean)) return [];
  return spec.acceptance.map((_, at) => at).filter((at) => storiesOfAccept(spec, at).length === 0);
}

export function contractChanged(linked: SpecLinked | null): boolean {
  const contract = linked?.contract;
  return Boolean(contract && (contract.commits.length > 0 || contract.uncommitted));
}

// ---------------------------------------------------------------------------------------------
// One place for what's left: the "to settle" ribbon, the slim part tabs and the next-step button
// ---------------------------------------------------------------------------------------------

/** Where a ribbon chip or the next-step button leads: a part tab, or one of the page's modes. */
export type Jump = { part: Part } | { mode: "questions" | "review" | "changes" };

export interface SettleItem {
  /** "decide" draws a diamond (the owner chooses), "warn" a triangle (something to fix). */
  kind: "decide" | "warn";
  /** A spec id shown in mono before the words, such as AC-05. */
  ref: string | null;
  label: string;
  to: Jump;
}

type SettleSpec = TraceSpec & Pick<SpecEntry, "questions" | "meta" | "status">;

const isOpenGap = (gap: SpecGap) => gap.decision === "owner" || gap.decision === null;

/**
 * Everything that still stands between the spec and done, each with where to fix it. Replaces the
 * Ready bar, the tile marks and the rail's coverage, which showed the same things three times.
 * Only points things out; nothing here ticks anything for you. Empty for done or cancelled specs.
 */
export function settleItems(spec: SettleSpec, linked: SpecLinked | null): SettleItem[] {
  if (spec.status === "done" || spec.status === "cancelled") return [];
  const out: SettleItem[] = [];
  const questions = spec.questions.length;
  if (questions > 0) out.push({ kind: "decide", ref: null, label: `${questions} open ${questions === 1 ? "question" : "questions"}`, to: { mode: "questions" } });
  for (const gap of (linked?.gaps ?? []).filter(isOpenGap)) out.push({ kind: "decide", ref: gap.ref, label: "gap to decide", to: { part: "gaps" } });
  const contract = linked?.contract ?? null;
  if (spec.meta.contract && linked) {
    if (!contract?.exists) out.push({ kind: "warn", ref: null, label: "Contract file missing", to: { part: "contract" } });
    else if (contractChanged(linked)) out.push({ kind: "warn", ref: null, label: "Contract changed after approval", to: { part: "contract" } });
  }
  const rows = traceRows(spec, linked);
  for (const row of rows.filter((entry) => entry.accept.length === 0)) out.push({ kind: "warn", ref: row.id, label: "has no acceptance", to: { part: "stories" } });
  for (const at of orphanAccept(spec)) out.push({ kind: "warn", ref: spec.acceptIds[at] || `Line ${at + 1}`, label: "serves no story", to: { part: "stories" } });
  if (spec.surfaces.length > 0) {
    const drawn = drawnSurfaces(spec, linked?.design ?? []);
    for (const surface of spec.surfaces.filter((entry) => !drawn.has(entry.id.toUpperCase()))) out.push({ kind: "warn", ref: surface.id, label: "not drawn", to: { part: "design" } });
  }
  return out;
}

export interface PartTab {
  key: Part;
  label: string;
  /** Shown quietly after the label; "" for none. */
  count: string;
  /** A shape after the count when the part has something to settle. */
  mark: "decide" | "warn" | null;
}

/** Spec, then the six parts, each with a count and at most one mark. */
export function partTabs(spec: SettleSpec, linked: SpecLinked | null): PartTab[] {
  const items = settleItems(spec, linked);
  const mark = (part: Part): PartTab["mark"] => {
    const mine = items.filter((item) => "part" in item.to && item.to.part === part);
    if (mine.some((item) => item.kind === "decide")) return "decide";
    return mine.length > 0 ? "warn" : null;
  };
  const drawn = drawnSurfaces(spec, linked?.design ?? []);
  const gaps = linked?.gaps ?? [];
  const n = (value: number) => (value > 0 ? String(value) : "");
  const orphans = orphanAccept(spec).length;
  return [
    { key: "doc", label: "Spec", count: "", mark: null },
    { key: "stories", label: "Stories", count: n(spec.stories.length), mark: traceRows(spec, linked).some((row) => row.accept.length === 0) ? "warn" : null },
    { key: "acceptance", label: "Acceptance", count: n(spec.acceptance.length), mark: orphans > 0 ? "warn" : null },
    { key: "contract", label: "Contract", count: n(linked?.contract?.ops.length ?? 0), mark: mark("contract") },
    { key: "design", label: "Design", count: spec.surfaces.length > 0 ? `${spec.surfaces.filter((surface) => drawn.has(surface.id.toUpperCase())).length}/${spec.surfaces.length}` : n(spec.meta.design.length), mark: mark("design") },
    { key: "gaps", label: "Gaps", count: n(gaps.length), mark: mark("gaps") },
    { key: "changelog", label: "Changelog", count: n(linked?.changelog.length ?? 0), mark: null },
  ];
}

export interface NextStep {
  label: string;
  icon: "message-square" | "diamond" | "eye" | "check" | "files";
  to: Jump;
}

/**
 * The one button in the header: the next thing only the owner can do. A pending proposal first,
 * then open questions, then gaps to decide, then reading or approving the spec. Null once there's
 * nothing for the owner to do (the ⋯ menu still has everything).
 */
export function nextStep(spec: SettleSpec, linked: SpecLinked | null, proposal: boolean): NextStep | null {
  if (proposal) return { label: "See proposed changes", icon: "files", to: { mode: "changes" } };
  if (spec.status === "done" || spec.status === "cancelled") return null;
  const questions = spec.questions.length;
  if (questions > 0) return { label: `Answer ${questions} ${questions === 1 ? "question" : "questions"}`, icon: "message-square", to: { mode: "questions" } };
  const deciding = (linked?.gaps ?? []).filter(isOpenGap).length;
  if (deciding > 0) return { label: `Decide ${deciding} ${deciding === 1 ? "gap" : "gaps"}`, icon: "diamond", to: { part: "gaps" } };
  if (spec.status === "draft") return { label: "Review spec", icon: "eye", to: { mode: "review" } };
  if (spec.status === "review") return { label: "Approve", icon: "check", to: { mode: "review" } };
  return null;
}
