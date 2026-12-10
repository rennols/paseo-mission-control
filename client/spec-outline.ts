/**
 * What the spec page's side rail shows: the outline of the sections a spec has, and how well its
 * ids join up (stories served, requirements covered, criteria proven, UI drawn). Pure functions,
 * unit tested in test/spec-outline.test.ts.
 */
import type { SpecEntry } from "../shared/specs";

export interface OutlineItem {
  key: string;
  title: string;
  count: number | null;
}

type Extras = { scope: string | null; data: string | null; risks: string | null };

/** The sections the reading view draws, in order. */
export function outline(spec: SpecEntry, extras: Extras): OutlineItem[] {
  // Open questions come first: answering them is the next thing to do on a draft.
  const out: OutlineItem[] = [];
  if (spec.questions.length > 0) out.push({ key: "questions", title: "Open questions", count: spec.questions.length });
  out.push({ key: "goal", title: spec.template ? "Problem and outcome" : "Goal", count: null });
  if (extras.scope) out.push({ key: "scope", title: extras.scope, count: null });
  out.push({ key: "stories", title: "User stories", count: spec.stories.length });
  if (spec.requirements.length > 0) out.push({ key: "requirements", title: "Functional requirements", count: spec.requirements.length });
  if (extras.data) out.push({ key: "data", title: extras.data, count: null });
  if (spec.surfaces.length > 0) out.push({ key: "ui", title: "UI design", count: spec.surfaces.length });
  out.push({ key: "acceptance", title: "Acceptance criteria", count: spec.acceptance.length });
  if (extras.risks) out.push({ key: "risks", title: extras.risks, count: null });
  if (spec.decisions.length > 0) out.push({ key: "decisions", title: spec.template ? "Resolved" : "Decisions", count: spec.decisions.length });
  out.push({ key: "order", title: "Order", count: null });
  return out;
}

export interface CoverageCell {
  id: string;
  ok: boolean;
  /** What the cell means, for its accessibility label and tooltip. */
  why: string;
}

export interface CoverageRow {
  key: "stories" | "requirements" | "acceptance" | "ui";
  label: string;
  cells: CoverageCell[];
}

/** Only for specs with ids (the template); free-form specs have nothing to join up. */
export function coverage(spec: SpecEntry): CoverageRow[] {
  if (!spec.template) return [];
  const covered = new Set(spec.acceptCovers.flat());
  const served = new Set(spec.requirements.flatMap((fr) => fr.serves));
  const rows: CoverageRow[] = [];
  if (spec.storyIds.length > 0) {
    rows.push({
      key: "stories",
      label: "Stories served",
      cells: spec.storyIds.map((id) => {
        const ok = served.has(id) || covered.has(id);
        return { id, ok, why: ok ? `${id} is served by a requirement` : `${id} isn't served by any requirement` };
      }),
    });
  }
  if (spec.requirements.length > 0) {
    rows.push({
      key: "requirements",
      label: "Requirements covered",
      cells: spec.requirements.map((fr) => {
        const ok = covered.has(fr.id);
        return { id: fr.id, ok, why: ok ? `${fr.id} is covered by a criterion` : `No criterion covers ${fr.id}` };
      }),
    });
  }
  if (spec.acceptIds.length > 0) {
    rows.push({
      key: "acceptance",
      label: "Criteria proven",
      cells: spec.acceptIds.map((id, index) => {
        const ok = !!spec.acceptProof[index];
        return { id, ok, why: ok ? `${id} says how it is proven` : `${id} doesn't say how it is proven` };
      }),
    });
  }
  if (spec.surfaces.length > 0) {
    rows.push({
      key: "ui",
      label: "UI drawn",
      cells: spec.surfaces.map((ui) => ({ id: ui.id, ok: ui.mockup, why: ui.mockup ? `${ui.id} has a mockup` : `${ui.id} has no mockup yet` })),
    });
  }
  return rows;
}

/** The section the reader is in: the last one whose top is above the fold line. */
export function currentSection(positions: Record<string, number>, order: readonly string[], scrollY: number, offset = 80): string | null {
  let at: string | null = order[0] ?? null;
  for (const key of order) {
    const y = positions[key];
    if (y !== undefined && y <= scrollY + offset) at = key;
  }
  return at;
}
