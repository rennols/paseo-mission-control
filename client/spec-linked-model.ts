/**
 * Pure rules for the spec page's parts strip: how stories join up with acceptance, contract calls,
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

export interface ReadyCheck {
  key: Part;
  label: string;
  state: PartState;
}

export function contractChanged(linked: SpecLinked | null): boolean {
  const contract = linked?.contract;
  return Boolean(contract && (contract.commits.length > 0 || contract.uncommitted));
}

/** What the Ready to build bar shows. Each check only points; nothing is ticked for you. */
export function readyChecks(spec: TraceSpec & Pick<SpecEntry, "questions" | "meta">, linked: SpecLinked | null): ReadyCheck[] {
  const rows = traceRows(spec, linked);
  const out: ReadyCheck[] = [];
  if (rows.length > 0) {
    const missing = rows.filter((row) => row.accept.length === 0).length;
    out.push({ key: "stories", label: missing === 0 ? "Every story has acceptance" : `${missing} ${missing === 1 ? "story has" : "stories have"} no acceptance`, state: missing === 0 ? "ok" : "warn" });
  }
  const orphans = orphanAccept(spec);
  if (spec.acceptance.length > 0 && spec.storyIds.some(Boolean)) {
    out.push({ key: "acceptance", label: orphans.length === 0 ? "Every criterion serves a story" : `${orphans.map((at) => spec.acceptIds[at] || `Line ${at + 1}`).join(", ")} ${orphans.length === 1 ? "serves" : "serve"} no story`, state: orphans.length === 0 ? "ok" : "part" });
  }
  if (spec.meta.contract) {
    const contract = linked?.contract;
    const unused = (contract?.ops ?? []).filter((op) => op.uses.length === 0).length;
    out.push({
      key: "contract",
      label: !contract?.exists ? "Contract file missing" : contractChanged(linked) ? "Contract changed after approval" : unused > 0 ? `${unused} ${unused === 1 ? "call" : "calls"} with no story` : "Contract matches",
      state: !contract?.exists ? "warn" : contractChanged(linked) ? "warn" : unused > 0 ? "part" : "ok",
    });
  }
  if (spec.surfaces.length > 0) {
    const drawn = drawnSurfaces(spec, linked?.design ?? []);
    const missing = spec.surfaces.filter((surface) => !drawn.has(surface.id.toUpperCase()));
    out.push({ key: "design", label: missing.length === 0 ? "Every UI block is drawn" : `${missing.map((surface) => surface.id).join(", ")} not drawn`, state: missing.length === 0 ? "ok" : "part" });
  }
  out.push({ key: "doc", label: spec.questions.length === 0 ? "No open questions" : `${spec.questions.length} open ${spec.questions.length === 1 ? "question" : "questions"}`, state: spec.questions.length === 0 ? "ok" : "warn" });
  const deciding = (linked?.gaps ?? []).filter((gap) => gap.decision === "owner" || gap.decision === null).length;
  if ((linked?.gaps ?? []).length > 0) out.push({ key: "gaps", label: deciding === 0 ? "Every gap is decided" : `${deciding} ${deciding === 1 ? "gap needs" : "gaps need"} a decision`, state: deciding === 0 ? "ok" : "warn" });
  return out;
}

export interface PartTile {
  key: Part;
  label: string;
  value: string;
  detail: string;
  state: PartState | null;
  /** Little squares: filled for each thing that's there, hollow for each that isn't. */
  squares: boolean[];
}

const short = (n: number) => String(n);

export function partTiles(spec: TraceSpec & Pick<SpecEntry, "questions" | "meta">, linked: SpecLinked | null): PartTile[] {
  const rows = traceRows(spec, linked);
  const orphans = orphanAccept(spec);
  const checks = readyChecks(spec, linked);
  const state = (key: Part) => checks.find((check) => check.key === key)?.state ?? null;
  const contract = linked?.contract ?? null;
  const drawn = drawnSurfaces(spec, linked?.design ?? []);
  const gaps = linked?.gaps ?? [];
  const deciding = gaps.filter((gap) => gap.decision === "owner" || gap.decision === null).length;
  const latest = linked?.changelog[0] ?? null;
  return [
    { key: "stories", label: "Stories", value: short(spec.stories.length), detail: spec.stories.length === 0 ? "none yet" : "", state: spec.stories.length === 0 ? "none" : state("stories"), squares: rows.slice(0, 8).map((row) => row.accept.length > 0) },
    { key: "acceptance", label: "Acceptance", value: short(spec.acceptance.length), detail: spec.acceptance.length === 0 ? "none yet" : orphans.length > 0 ? `${spec.acceptance.length - orphans.length} linked` : "", state: spec.acceptance.length === 0 ? "none" : state("acceptance") ?? "ok", squares: spec.acceptance.slice(0, 8).map((_, at) => !orphans.includes(at)) },
    { key: "contract", label: "Contract", value: contract ? short(contract.ops.length) : "–", detail: !spec.meta.contract ? "not linked" : !contract?.exists ? "file missing" : contractChanged(linked) ? "changed" : contract.ops.length === 1 ? "call" : "calls", state: spec.meta.contract ? state("contract") : "none", squares: [] },
    { key: "design", label: "Design", value: short(spec.meta.design.length), detail: spec.surfaces.length > 0 ? `of ${spec.surfaces.length} UI ${spec.surfaces.length === 1 ? "block" : "blocks"}` : spec.meta.design.length === 1 ? "frame" : "frames", state: spec.surfaces.length === 0 && spec.meta.design.length === 0 ? "none" : spec.meta.designApproved && state("design") !== "part" ? "ok" : state("design") ?? "part", squares: spec.surfaces.slice(0, 8).map((surface) => drawn.has(surface.id.toUpperCase())) },
    { key: "gaps", label: "Known gaps", value: short(gaps.length), detail: gaps.length === 0 ? "none" : deciding > 0 ? `${deciding} to decide` : "all decided", state: gaps.length === 0 ? "ok" : deciding > 0 ? "warn" : "ok", squares: [] },
    { key: "changelog", label: "Changelog", value: short(linked?.changelog.length ?? 0), detail: latest ? `last ${latest.date}` : "no entries", state: null, squares: [] },
  ];
}
