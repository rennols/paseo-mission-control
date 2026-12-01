/**
 * Queue tab drawings as inline SVG strings, drawn by Paseo's `Icon` (no react-native-svg import):
 * one shape per step status, a plan's stops as a strip, a progress ring and the metro map of a
 * plan. Pure functions of plain data and theme colours, so they are unit tested without React.
 *
 * Status is never colour alone: every status has its own shape (tick, eye, diamond, padlock,
 * spinner ring, play, dashed clock), and every drawing has a text label next to it in the UI.
 */
import type { StepStatus } from "../shared/queue";

/** Colours the drawings use, taken from the Paseo theme by the caller. */
export interface ArtPalette {
  done: string;
  review: string;
  held: string;
  blocked: string;
  running: string;
  ready: string;
  waiting: string;
  /** Unfinished track. */
  line: string;
  /** Track after a finished stop. */
  doneLine: string;
  /** Background inside hollow shapes. */
  bg: string;
  fg: string;
  muted: string;
  /** Selected stop's highlight. */
  select: string;
  /** Text inside filled shapes. */
  onFill: string;
}

const FONT_FAMILY = "system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial, sans-serif";

function n(value: number): string {
  return Number(value.toFixed(2)).toString();
}

function esc(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function colorOf(palette: ArtPalette, status: StepStatus): string {
  return palette[status];
}

/** One status shape of radius `r` centred on (cx, cy), as SVG elements. */
export function glyphShape(palette: ArtPalette, status: StepStatus, r: number, cx: number, cy: number): string {
  const c = colorOf(palette, status);
  const on = palette.onFill;
  const w = (k: number, min: number) => n(Math.max(min, r * k));
  switch (status) {
    case "done":
      return `<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(r)}" fill="${c}"/><path d="M${n(cx - r * 0.42)} ${n(cy + r * 0.02)} l${n(r * 0.3)} ${n(r * 0.3)} l${n(r * 0.56)} ${n(-r * 0.6)}" stroke="${on}" stroke-width="${w(0.2, 1.6)}" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`;
    case "review":
      return `<rect x="${n(cx - r)}" y="${n(cy - r)}" width="${n(2 * r)}" height="${n(2 * r)}" rx="${n(r * 0.38)}" fill="${c}"/><circle cx="${n(cx)}" cy="${n(cy)}" r="${n(r * 0.26)}" fill="${on}"/><path d="M${n(cx - r * 0.66)} ${n(cy)} q${n(r * 0.66)} ${n(-r * 0.7)} ${n(r * 1.32)} 0 q${n(-r * 0.66)} ${n(r * 0.7)} ${n(-r * 1.32)} 0" stroke="${on}" stroke-width="${w(0.13, 1.2)}" fill="none"/>`;
    case "held":
      return `<path d="M${n(cx)} ${n(cy - r * 1.12)} L${n(cx + r * 1.12)} ${n(cy)} L${n(cx)} ${n(cy + r * 1.12)} L${n(cx - r * 1.12)} ${n(cy)} Z" fill="${c}" stroke="${c}" stroke-width="${n(r * 0.2)}" stroke-linejoin="round"/><rect x="${n(cx - r * 0.1)}" y="${n(cy - r * 0.52)}" width="${n(r * 0.2)}" height="${n(r * 0.62)}" rx="${n(r * 0.1)}" fill="${on}"/><circle cx="${n(cx)}" cy="${n(cy + r * 0.4)}" r="${n(r * 0.12)}" fill="${on}"/>`;
    case "blocked":
      return `<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(r - 1)}" fill="${palette.bg}" stroke="${c}" stroke-width="2"/><rect x="${n(cx - r * 0.4)}" y="${n(cy - r * 0.04)}" width="${n(r * 0.8)}" height="${n(r * 0.56)}" rx="${n(r * 0.12)}" fill="${c}"/><path d="M${n(cx - r * 0.24)} ${n(cy)} v${n(-r * 0.2)} a${n(r * 0.24)} ${n(r * 0.24)} 0 0 1 ${n(r * 0.48)} 0 v${n(r * 0.2)}" stroke="${c}" stroke-width="${w(0.13, 1.2)}" fill="none"/>`;
    case "running":
      return `<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(r - 1.5)}" fill="${palette.bg}" stroke="${c}" stroke-opacity="0.25" stroke-width="3"/><path d="M${n(cx)} ${n(cy - r + 1.5)} A${n(r - 1.5)} ${n(r - 1.5)} 0 1 1 ${n(cx - r + 1.5)} ${n(cy)}" fill="none" stroke="${c}" stroke-width="3" stroke-linecap="round"/><circle cx="${n(cx)}" cy="${n(cy)}" r="${n(r * 0.26)}" fill="${c}"/>`;
    case "ready":
      return `<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(r - 1)}" fill="${palette.bg}" stroke="${c}" stroke-width="2"/><path d="M${n(cx - r * 0.24)} ${n(cy - r * 0.38)} L${n(cx + r * 0.42)} ${n(cy)} L${n(cx - r * 0.24)} ${n(cy + r * 0.38)} Z" fill="${c}" stroke="${c}" stroke-linejoin="round"/>`;
    case "waiting":
      return `<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(r - 1)}" fill="${palette.bg}" stroke="${c}" stroke-width="2" stroke-dasharray="2.6 2.2"/><path d="M${n(cx)} ${n(cy - r * 0.42)} V${n(cy)} L${n(cx + r * 0.32)} ${n(cy + r * 0.22)}" stroke="${c}" stroke-width="${w(0.15, 1.3)}" fill="none" stroke-linecap="round"/>`;
  }
}

function svgDoc(width: number, height: number, body: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${n(width)}" height="${n(height)}" viewBox="0 0 ${n(width)} ${n(height)}">${body}</svg>`;
}

/** A single status shape, square, `size` px wide. */
export function glyphSvg(palette: ArtPalette, status: StepStatus, size: number): string {
  const r = size / 2 - 2;
  return svgDoc(size, size, glyphShape(palette, status, r, size / 2, size / 2));
}

/** A plan at a glance: its stops in file order on one track. */
export function stripSvg(palette: ArtPalette, statuses: readonly StepStatus[], r = 8, gap = 26): { svg: string; width: number; height: number } {
  const width = Math.max(1, statuses.length) * gap + 4;
  const height = 2 * r + 6;
  const y = height / 2;
  let body = "";
  for (let i = 1; i < statuses.length; i++) {
    const prev = statuses[i - 1];
    const finished = prev === "done" || prev === "review";
    const dash = statuses[i] === "blocked" ? ` stroke-dasharray="1 6"` : "";
    body += `<line x1="${n(2 + r + (i - 1) * gap)}" y1="${n(y)}" x2="${n(2 + r + i * gap)}" y2="${n(y)}" stroke="${finished ? palette.doneLine : palette.line}" stroke-width="4" stroke-linecap="round"${dash}/>`;
  }
  statuses.forEach((status, i) => {
    body += glyphShape(palette, status, r, 2 + r + i * gap, y);
  });
  return { svg: svgDoc(width, height, body), width, height };
}

/** A progress ring with "done/total" in the middle. */
export function ringSvg(palette: ArtPalette, done: number, total: number, size: number): string {
  const r = size / 2 - 3;
  const c = 2 * Math.PI * r;
  const f = total > 0 ? Math.min(1, done / total) : 0;
  const mid = size / 2;
  const arc =
    f > 0
      ? `<circle cx="${n(mid)}" cy="${n(mid)}" r="${n(r)}" fill="none" stroke="${palette.done}" stroke-width="3.5" stroke-dasharray="${n(c * f)} ${n(c)}" stroke-linecap="round" transform="rotate(-90 ${n(mid)} ${n(mid)})"/>`
      : "";
  const label = `${done}/${total}`;
  const fontSize = label.length > 4 ? size * 0.25 : size * 0.3;
  return svgDoc(
    size,
    size,
    `<circle cx="${n(mid)}" cy="${n(mid)}" r="${n(r)}" fill="none" stroke="${palette.line}" stroke-width="3.5"/>${arc}<text x="${n(mid)}" y="${n(mid + fontSize * 0.36)}" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="${n(fontSize)}" font-weight="700" fill="${palette.fg}">${esc(label)}</text>`,
  );
}

// ---------------------------------------------------------------------------------------------
// Metro map
// ---------------------------------------------------------------------------------------------

export interface MetroStop {
  id: string;
  /** Short label, e.g. "03". */
  label: string;
  title: string;
  status: StepStatus;
  /** Ids of stops in the same plan this one waits for. Unknown ids are ignored. */
  dependsOn: readonly string[];
}

export interface MetroPlace {
  id: string;
  /** Column: how many stops lead up to it on its longest path. */
  col: number;
  /** Row: its line. A stop continues its first parent's line when it is that line's last stop. */
  row: number;
}

/**
 * Places a plan's stops on lines. Stops stay in file order: a stop with no parent starts a new
 * line, and a stop continues the line of its first parent when that parent is the line's end;
 * otherwise it branches onto a new line. Columns are the longest path from a start.
 */
export function layoutMetro(stops: readonly MetroStop[]): MetroPlace[] {
  const known = new Set(stops.map((stop) => stop.id));
  const col = new Map<string, number>();
  const colOf = (id: string, seen: Set<string>): number => {
    const cached = col.get(id);
    if (cached !== undefined) return cached;
    const stop = stops.find((candidate) => candidate.id === id);
    if (!stop || seen.has(id)) return 0;
    seen.add(id);
    const parents = stop.dependsOn.filter((parent) => known.has(parent) && parent !== id);
    const value = parents.length === 0 ? 0 : 1 + Math.max(...parents.map((parent) => colOf(parent, seen)));
    col.set(id, value);
    return value;
  };
  const rowOf = new Map<string, number>();
  const tails: string[] = [];
  const places: MetroPlace[] = [];
  for (const stop of stops) {
    const c = colOf(stop.id, new Set());
    const parents = stop.dependsOn.filter((parent) => rowOf.has(parent));
    let row = -1;
    for (const parent of parents) {
      const parentRow = rowOf.get(parent) as number;
      if (tails[parentRow] === parent) {
        row = parentRow;
        break;
      }
    }
    if (row < 0) {
      row = tails.length;
      tails.push(stop.id);
    } else tails[row] = stop.id;
    rowOf.set(stop.id, row);
    places.push({ id: stop.id, col: c, row });
  }
  return places;
}

export interface MetroGeometry {
  W: number;
  H: number;
  x0: number;
  y0: number;
}

export const METRO: MetroGeometry = { W: 150, H: 88, x0: 66, y0: 28 };
export const METRO_STOP_R = 14;

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

/** The metro map of one plan, plus where each stop is, for the press targets laid over it. */
export function metroSvg(
  palette: ArtPalette,
  stops: readonly MetroStop[],
  selectedId: string | null,
  geometry: MetroGeometry = METRO,
): { svg: string; width: number; height: number; points: { id: string; x: number; y: number }[] } {
  const { W, H, x0, y0 } = geometry;
  const places = layoutMetro(stops);
  const at = new Map(places.map((place) => [place.id, [x0 + place.col * W, y0 + place.row * H] as const]));
  const byId = new Map(stops.map((stop) => [stop.id, stop]));
  const cols = Math.max(0, ...places.map((place) => place.col));
  const rows = Math.max(0, ...places.map((place) => place.row));
  const width = x0 * 2 + cols * W;
  const height = y0 + rows * H + 62;
  let lines = "";
  let marks = "";
  for (const stop of stops) {
    const to = at.get(stop.id);
    if (!to) continue;
    for (const parentId of stop.dependsOn) {
      const from = at.get(parentId);
      const parent = byId.get(parentId);
      if (!from || !parent) continue;
      const [x1, y1] = from;
      const [x2, y2] = to;
      const finished = parent.status === "done" || parent.status === "review";
      const dash = stop.status === "blocked" ? ` stroke-dasharray="1 10"` : "";
      let d: string;
      if (y1 === y2) d = `M${n(x1)} ${n(y1)} H${n(x2)}`;
      else {
        const xb = x2 - W * 0.3;
        const xa = Math.max(x1, x2 - W * 0.95);
        const xm = (xa + xb) / 2;
        d = `M${n(x1)} ${n(y1)} H${n(xa)} C${n(xm)} ${n(y1)} ${n(xm)} ${n(y2)} ${n(xb)} ${n(y2)} H${n(x2)}`;
      }
      lines += `<path d="${d}" fill="none" stroke="${finished ? palette.doneLine : palette.line}" stroke-width="6" stroke-linecap="round"${dash}/>`;
    }
  }
  const points: { id: string; x: number; y: number }[] = [];
  for (const stop of stops) {
    const p = at.get(stop.id);
    if (!p) continue;
    const [x, y] = p;
    points.push({ id: stop.id, x, y });
    if (stop.id === selectedId) {
      marks += `<rect x="${n(x - 62)}" y="${n(y - 24)}" width="124" height="80" rx="12" fill="${palette.select}" stroke="${palette.fg}" stroke-opacity="0.35" stroke-width="1.5"/>`;
    }
    const quiet = stop.status === "waiting" || stop.status === "blocked";
    marks += glyphShape(palette, stop.status, METRO_STOP_R, x, y);
    marks += `<text x="${n(x)}" y="${n(y + 33)}" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="12.5" font-weight="700" fill="${palette.fg}">${esc(clip(stop.label, 10))}</text>`;
    marks += `<text x="${n(x)}" y="${n(y + 49)}" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="12" fill="${quiet ? palette.muted : palette.fg}">${esc(clip(stop.title, 19))}</text>`;
  }
  return { svg: svgDoc(width, height, lines + marks), width, height, points };
}
