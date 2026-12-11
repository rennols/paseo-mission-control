/**
 * Specs tab drawings as inline SVG strings for Paseo's `Icon`: one shape per spec status, a
 * problem triangle, story dots and the map's links. Pure functions of plain data and theme colours,
 * unit tested in test/specs-art.test.ts.
 *
 * Status is never colour alone: draft is a dashed ring, approved a plain ring, implementing a
 * spinner arc, review a ring with an eye, done a filled disc with a tick, cancelled a struck ring,
 * a problem a triangle with "!". The UI puts words beside them.
 */
import type { SpecStatus } from "../shared/specs";

export interface SpecPalette {
  draft: string;
  approved: string;
  implementing: string;
  review: string;
  done: string;
  cancelled: string;
  warn: string;
  line: string;
  doneLine: string;
  bg: string;
  onFill: string;
}

function n(value: number): string {
  return Number(value.toFixed(2)).toString();
}

function doc(width: number, height: number, body: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${n(width)}" height="${n(height)}" viewBox="0 0 ${n(width)} ${n(height)}">${body}</svg>`;
}

export function specShape(palette: SpecPalette, status: SpecStatus, r: number, cx: number, cy: number): string {
  switch (status) {
    case "draft":
      return `<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(r - 1)}" fill="none" stroke="${palette.draft}" stroke-width="1.6" stroke-dasharray="${n(r * 0.28)} ${n(r * 0.42)}"/>`;
    case "approved":
      return `<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(r - 1)}" fill="none" stroke="${palette.approved}" stroke-width="1.6"/>`;
    case "review":
      return `<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(r - 1)}" fill="none" stroke="${palette.review}" stroke-width="1.6"/><path d="M${n(cx - r * 0.62)} ${n(cy)} Q${n(cx)} ${n(cy - r * 0.62)} ${n(cx + r * 0.62)} ${n(cy)} Q${n(cx)} ${n(cy + r * 0.62)} ${n(cx - r * 0.62)} ${n(cy)} Z" fill="none" stroke="${palette.review}" stroke-width="1.2"/><circle cx="${n(cx)}" cy="${n(cy)}" r="${n(r * 0.2)}" fill="${palette.review}"/>`;
    case "cancelled":
      return `<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(r - 1)}" fill="none" stroke="${palette.cancelled}" stroke-width="1.6"/><path d="M${n(cx - r * 0.55)} ${n(cy + r * 0.55)} L${n(cx + r * 0.55)} ${n(cy - r * 0.55)}" stroke="${palette.cancelled}" stroke-width="1.6" stroke-linecap="round"/>`;
    case "implementing":
      return `<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(r - 1.2)}" fill="none" stroke="${palette.implementing}" stroke-opacity="0.22" stroke-width="2"/><path d="M${n(cx)} ${n(cy - r + 1.2)} A${n(r - 1.2)} ${n(r - 1.2)} 0 0 1 ${n(cx + r - 1.2)} ${n(cy)}" fill="none" stroke="${palette.implementing}" stroke-width="2" stroke-linecap="round"/>`;
    case "done":
      return `<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(r)}" fill="${palette.done}"/><path d="M${n(cx - r * 0.42)} ${n(cy + r * 0.02)} l${n(r * 0.3)} ${n(r * 0.3)} l${n(r * 0.56)} ${n(-r * 0.6)}" stroke="${palette.onFill}" stroke-width="${n(Math.max(1.4, r * 0.24))}" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`;
  }
}

/** One status shape, `size` px square. */
export function specGlyphSvg(palette: SpecPalette, status: SpecStatus, size: number): string {
  return doc(size, size, specShape(palette, status, size / 2 - 1.5, size / 2, size / 2));
}

/** A triangle with "!", for a spec with something to fix. */
export function warnSvg(palette: SpecPalette, size: number): string {
  const s = size;
  return doc(
    s,
    s,
    `<path d="M${n(s / 2)} ${n(s * 0.1)} L${n(s * 0.94)} ${n(s * 0.86)} L${n(s * 0.06)} ${n(s * 0.86)} Z" fill="${palette.warn}" stroke="${palette.warn}" stroke-linejoin="round"/><path d="M${n(s / 2)} ${n(s * 0.38)} V${n(s * 0.6)}" stroke="${palette.onFill}" stroke-width="${n(Math.max(1.3, s * 0.11))}" stroke-linecap="round"/><circle cx="${n(s / 2)}" cy="${n(s * 0.73)}" r="${n(Math.max(0.8, s * 0.065))}" fill="${palette.onFill}"/>`,
  );
}

/**
 * One dot per story. The spec's status fills them: done fills all, in progress the first one as
 * active, the rest hollow. Stories have no stage of their own yet (one agent does the spec).
 */
export function storyDotsSvg(palette: SpecPalette, count: number, status: SpecStatus): { svg: string; width: number; height: number } {
  const shown = Math.min(count, 8);
  const r = 3.4;
  const gap = 4;
  const width = shown * (2 * r) + Math.max(0, shown - 1) * gap + 2;
  const height = 2 * r + 2;
  let body = "";
  for (let i = 0; i < shown; i++) {
    const cx = 1 + r + i * (2 * r + gap);
    const cy = height / 2;
    if (status === "done" || status === "cancelled") body += `<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(r)}" fill="${status === "done" ? palette.done : palette.cancelled}"/>`;
    else if (status === "implementing" || status === "review") body += `<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(r - 0.7)}" fill="${palette.bg}" stroke="${palette.implementing}" stroke-width="1.4"/>`;
    else body += `<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(r - 0.7)}" fill="none" stroke="${status === "draft" ? palette.draft : palette.approved}" stroke-width="1.3"${status === "draft" ? ' stroke-dasharray="1.6 1.4"' : ""}/>`;
  }
  return { svg: doc(width, height, body), width, height };
}

// ---------------------------------------------------------------------------------------------
// Map
// ---------------------------------------------------------------------------------------------

export const MAP_NODE = { W: 212, H: 44, gapX: 52, gapY: 14 } as const;

export interface MapNode {
  key: string;
  waitsFor: readonly string[];
}

export interface MapPlace {
  key: string;
  col: number;
  row: number;
  x: number;
  y: number;
}

/**
 * Columns by depth (longest chain of waits before it; a cycle stops counting), rows in file order
 * within a column. Specs that wait for nothing and unblock nothing sit in the first column.
 */
export function layoutMap(nodes: readonly MapNode[]): { places: MapPlace[]; width: number; height: number } {
  const byKey = new Map(nodes.map((node) => [node.key, node]));
  const depth = new Map<string, number>();
  const visiting = new Set<string>();
  function depthOf(key: string): number {
    const known = depth.get(key);
    if (known !== undefined) return known;
    if (visiting.has(key)) return 0;
    visiting.add(key);
    const node = byKey.get(key);
    let d = 0;
    for (const parent of node?.waitsFor ?? []) if (byKey.has(parent)) d = Math.max(d, depthOf(parent) + 1);
    visiting.delete(key);
    depth.set(key, d);
    return d;
  }
  const rows = new Map<number, number>();
  const places = nodes.map((node) => {
    const col = depthOf(node.key);
    const row = rows.get(col) ?? 0;
    rows.set(col, row + 1);
    return { key: node.key, col, row, x: col * (MAP_NODE.W + MAP_NODE.gapX), y: row * (MAP_NODE.H + MAP_NODE.gapY) };
  });
  const cols = Math.max(0, ...places.map((place) => place.col)) + 1;
  const maxRows = Math.max(1, ...rows.values());
  return { places, width: cols * MAP_NODE.W + (cols - 1) * MAP_NODE.gapX, height: maxRows * MAP_NODE.H + (maxRows - 1) * MAP_NODE.gapY };
}

/** The links between placed nodes: from a spec's right edge to the left edge of each spec that waits for it. */
export function mapEdgesSvg(
  palette: SpecPalette,
  nodes: readonly MapNode[],
  places: readonly MapPlace[],
  width: number,
  height: number,
  doneKeys: ReadonlySet<string>,
): string {
  const at = new Map(places.map((place) => [place.key, place]));
  let body = "";
  for (const node of nodes) {
    const to = at.get(node.key);
    if (!to) continue;
    for (const parent of node.waitsFor) {
      const from = at.get(parent);
      if (!from) continue;
      const x1 = from.x + MAP_NODE.W;
      const y1 = from.y + MAP_NODE.H / 2;
      const x2 = to.x;
      const y2 = to.y + MAP_NODE.H / 2;
      const bend = Math.max(18, (x2 - x1) / 2);
      const done = doneKeys.has(parent);
      const back = x2 <= x1;
      const d = back
        ? `M${n(x1)} ${n(y1)} C${n(x1 + 30)} ${n(y1)},${n(x2 - 30)} ${n(y2)},${n(x2)} ${n(y2)}`
        : `M${n(x1)} ${n(y1)} C${n(x1 + bend)} ${n(y1)},${n(x2 - bend)} ${n(y2)},${n(x2)} ${n(y2)}`;
      body += `<path d="${d}" fill="none" stroke="${done ? palette.doneLine : palette.line}" stroke-width="1.6"${back ? ' stroke-dasharray="4 3"' : ""}/>`;
    }
  }
  return doc(Math.max(1, width), Math.max(1, height), body);
}

/** A progress ring: the share finished, drawn clockwise from the top over a faint full circle. */
export function ringSvg(track: string, fill: string, share: number, size: number): string {
  const r = size / 2 - 1.75;
  const c = size / 2;
  const part = Math.max(0, Math.min(1, share));
  const circle = `<circle cx="${n(c)}" cy="${n(c)}" r="${n(r)}" fill="none" stroke="${track}" stroke-width="2.5"/>`;
  if (part <= 0) return doc(size, size, circle);
  if (part >= 1) return doc(size, size, `<circle cx="${n(c)}" cy="${n(c)}" r="${n(r)}" fill="none" stroke="${fill}" stroke-width="2.5"/>`);
  const angle = part * 2 * Math.PI;
  const x = c + r * Math.sin(angle);
  const y = c - r * Math.cos(angle);
  const arc = `<path d="M ${n(c)} ${n(c - r)} A ${n(r)} ${n(r)} 0 ${part > 0.5 ? 1 : 0} 1 ${n(x)} ${n(y)}" fill="none" stroke="${fill}" stroke-width="2.5" stroke-linecap="round"/>`;
  return doc(size, size, circle + arc);
}
