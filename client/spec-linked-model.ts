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
  if (!contract) return false;
  // Only a change to what the contract promises (a call, table or error code) counts. When the
  // approved version could not be read, any edit after approval does.
  return contract.compared ? contract.changes.length > 0 : contract.commits.length > 0 || contract.uncommitted;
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
  for (const at of orphanAccept(spec)) out.push({ kind: "warn", ref: spec.acceptIds[at] || `Line ${at + 1}`, label: "serves no story", to: { part: "acceptance" } });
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
  /** How many things to settle the mark stands for; 0 with no mark. */
  issues: number;
}

/** Spec, then the six parts, each with a count and at most one mark. */
export function partTabs(spec: SettleSpec, linked: SpecLinked | null): PartTab[] {
  const items = settleItems(spec, linked);
  const mine = (part: Part) => items.filter((item) => "part" in item.to && item.to.part === part);
  const mark = (part: Part): PartTab["mark"] => {
    if (mine(part).some((item) => item.kind === "decide")) return "decide";
    return mine(part).length > 0 ? "warn" : null;
  };
  const drawn = drawnSurfaces(spec, linked?.design ?? []);
  const gaps = linked?.gaps ?? [];
  const n = (value: number) => (value > 0 ? String(value) : "");
  const orphans = orphanAccept(spec).length;
  const storyGaps = traceRows(spec, linked).filter((row) => row.accept.length === 0).length;
  const tab = (key: Part, label: string, count: string, issues = mine(key).length, shape = mark(key)): PartTab => ({ key, label, count, mark: issues > 0 ? shape : null, issues });
  return [
    tab("doc", "Spec", "", 0),
    tab("stories", "Stories", n(spec.stories.length), storyGaps, "warn"),
    tab("acceptance", "Acceptance", n(spec.acceptance.length), orphans, "warn"),
    tab("contract", "Contract", n(linked?.contract?.ops.length ?? 0)),
    tab("design", "Design", spec.surfaces.length > 0 ? `${spec.surfaces.filter((surface) => drawn.has(surface.id.toUpperCase())).length}/${spec.surfaces.length}` : n(spec.meta.design.length)),
    tab("gaps", "Gaps", n(gaps.length)),
    tab("changelog", "Changelog", n(linked?.changelog.length ?? 0), 0),
  ];
}

/** Settle items that say the same thing about several ids, folded into one line. */
export interface SettleGroup {
  kind: "decide" | "warn";
  /** Sentence case, such as "Has no acceptance". */
  label: string;
  refs: string[];
  to: Jump;
}

const jumpKey = (to: Jump) => ("part" in to ? `part:${to.part}` : `mode:${to.mode}`);

/** "US-01 has no acceptance" ×4 → one "Has no acceptance: US-01 US-02 US-03 US-04". Order kept. */
export function settleGroups(items: readonly SettleItem[]): SettleGroup[] {
  const out: SettleGroup[] = [];
  const byKey = new Map<string, SettleGroup>();
  for (const item of items) {
    const label = item.label.charAt(0).toUpperCase() + item.label.slice(1);
    if (!item.ref) {
      out.push({ kind: item.kind, label, refs: [], to: item.to });
      continue;
    }
    const key = `${item.kind}|${item.label}|${jumpKey(item.to)}`;
    const group = byKey.get(key);
    if (group) group.refs.push(item.ref);
    else {
      const fresh: SettleGroup = { kind: item.kind, label, refs: [item.ref], to: item.to };
      byKey.set(key, fresh);
      out.push(fresh);
    }
  }
  return out;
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

// ---------------------------------------------------------------------------------------------
// Contract tab
// ---------------------------------------------------------------------------------------------

/** "/api/auth/setup" → "/api/auth", "/api/session" → "/api/session": the first two segments. "/labels" → "". */
export function callGroup(path: string): string {
  const segments = path.split("/").filter(Boolean);
  return segments.length < 2 ? "" : `/${segments.slice(0, 2).join("/")}`;
}

/** Calls in contract order, gathered under their path group when that helps (more than 5 calls, 2+ groups). */
export function callGroups(ops: readonly ContractOp[]): { group: string; ops: ContractOp[] }[] {
  const groups: { group: string; ops: ContractOp[] }[] = [];
  for (const op of ops) {
    const key = callGroup(op.path);
    const found = groups.find((entry) => entry.group === key);
    if (found) found.ops.push(op);
    else groups.push({ group: key, ops: [op] });
  }
  return ops.length > 5 && groups.length > 1 ? groups : [{ group: "", ops: [...ops] }];
}

/** Each FR of the spec with how many calls name it; FRs no call names count 0. */
export function ruleCounts(spec: Pick<SpecEntry, "requirements">, ops: readonly ContractOp[]): { id: string; calls: number }[] {
  return spec.requirements.map((fr) => ({ id: fr.id, calls: ops.filter((op) => op.uses.includes(fr.id.toUpperCase())).length }));
}

/** The stories a call serves: the US ids it names, plus those its FRs serve. */
export function callStories(spec: Pick<SpecEntry, "requirements">, uses: readonly string[]): string[] {
  const out = new Set(uses.filter((id) => id.startsWith("US-")));
  for (const fr of spec.requirements) if (uses.includes(fr.id.toUpperCase())) for (const us of fr.serves) out.add(us.toUpperCase());
  return [...out].sort((a, b) => Number(a.split("-")[1]) - Number(b.split("-")[1]));
}

export interface OutlineRow {
  title: string;
  line: number;
  sub: boolean;
  tag: "new" | "changed" | null;
  /** Calls defined under a top section, when any. */
  calls: number;
}

/**
 * The contract's outline for the side rail: its top sections (the file's own title left out), and
 * under them only the entries worth a row: tables and types (one code-like name) or anything
 * marked new or changed.
 */
export function contractOutline(sections: readonly { title: string; line: number; depth: number; tag: "new" | "changed" | null }[], ops: readonly ContractOp[]): OutlineRow[] {
  const deeper = sections.filter((section) => section.depth > 1);
  const list = deeper.length > 0 ? deeper : [...sections];
  if (list.length === 0) return [];
  const top = Math.min(...list.map((section) => section.depth));
  const tops = list.filter((section) => section.depth === top);
  const out: OutlineRow[] = [];
  for (const section of list) {
    if (section.depth === top) {
      const next = tops.find((entry) => entry.line > section.line)?.line ?? Number.POSITIVE_INFINITY;
      out.push({ title: section.title, line: section.line, sub: false, tag: section.tag, calls: ops.filter((op) => op.line > section.line && op.line < next).length });
    } else if (section.depth === top + 1 && (section.tag !== null || /^[a-z_][\w.]*$/.test(section.title))) {
      out.push({ title: section.title, line: section.line, sub: true, tag: section.tag, calls: 0 });
    }
  }
  return out;
}

/** "/api/admin/users/:userId" → parts with the path parameters marked. */
export function pathParts(path: string): { text: string; param: boolean }[] {
  return path.split(/(:[A-Za-z_]\w*|\{[^}]+\})/).filter((text) => text !== "").map((text) => ({ text, param: /^(:|\{)/.test(text) }));
}

/** A Request line split into its leading `{…}` shape, shown as code, and the words after it. */
export function requestParts(text: string): { shape: string | null; rest: string } {
  if (!text.startsWith("{")) return { shape: null, rest: text };
  let depth = 0;
  for (let at = 0; at < text.length; at++) {
    const ch = text[at];
    if (ch === "{") depth++;
    else if (ch === "}" && --depth === 0) {
      const rest = text.slice(at + 1).replace(/^[\s,;.]+/, "");
      return { shape: text.slice(0, at + 1), rest: rest ? rest.charAt(0).toUpperCase() + rest.slice(1) : "" };
    }
  }
  return { shape: null, rest: text };
}

/** "tell UI-01 …" → "Tell UI-01 …". */
export function sentence(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
