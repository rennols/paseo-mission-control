/**
 * Review tab drawings as inline SVG strings, drawn by Paseo's `Icon`: the check shapes, a branch
 * glyph for list rows and the branch diagram in the detail pane. Pure functions of plain data and
 * theme colours, so they are unit tested without React.
 *
 * Never colour alone: passed is a shield with a tick, failed a diamond with a cross, none a dashed
 * shield. Commits are filled dots, uncommitted work a dashed hollow dot. Text labels sit beside
 * every drawing in the UI.
 */
import type { CheckState } from "./review-model";

export interface ReviewPalette {
  pass: string;
  fail: string;
  none: string;
  /** Uncommitted work. */
  dirty: string;
  fg: string;
  muted: string;
  line: string;
  bg: string;
  onFill: string;
}

const FONT_FAMILY = "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";

function n(value: number): string {
  return Number(value.toFixed(2)).toString();
}

function esc(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function svgDoc(width: number, height: number, body: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${n(width)}" height="${n(height)}" viewBox="0 0 ${n(width)} ${n(height)}">${body}</svg>`;
}

function shieldPath(cx: number, cy: number, r: number): string {
  return `M${n(cx)} ${n(cy - r)} L${n(cx + r * 0.9)} ${n(cy - r * 0.62)} V${n(cy + r * 0.05)} C${n(cx + r * 0.9)} ${n(cy + r * 0.6)} ${n(cx + r * 0.45)} ${n(cy + r * 0.9)} ${n(cx)} ${n(cy + r)} C${n(cx - r * 0.45)} ${n(cy + r * 0.9)} ${n(cx - r * 0.9)} ${n(cy + r * 0.6)} ${n(cx - r * 0.9)} ${n(cy + r * 0.05)} V${n(cy - r * 0.62)} Z`;
}

/** One check shape of radius `r` centred on (cx, cy). */
export function checkShape(palette: ReviewPalette, state: CheckState, r: number, cx: number, cy: number): string {
  const w = n(Math.max(1.6, r * 0.2));
  if (state === "pass") {
    return `<path d="${shieldPath(cx, cy, r)}" fill="${palette.pass}"/><path d="M${n(cx - r * 0.4)} ${n(cy)} l${n(r * 0.3)} ${n(r * 0.3)} l${n(r * 0.52)} ${n(-r * 0.56)}" stroke="${palette.onFill}" stroke-width="${w}" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`;
  }
  if (state === "fail") {
    const d = r * 1.04;
    return `<path d="M${n(cx)} ${n(cy - d)} L${n(cx + d)} ${n(cy)} L${n(cx)} ${n(cy + d)} L${n(cx - d)} ${n(cy)} Z" fill="${palette.fail}" stroke="${palette.fail}" stroke-width="${n(r * 0.18)}" stroke-linejoin="round"/><path d="M${n(cx - r * 0.3)} ${n(cy - r * 0.3)} l${n(r * 0.6)} ${n(r * 0.6)} M${n(cx + r * 0.3)} ${n(cy - r * 0.3)} l${n(-r * 0.6)} ${n(r * 0.6)}" stroke="${palette.onFill}" stroke-width="${w}" stroke-linecap="round"/>`;
  }
  return `<path d="${shieldPath(cx, cy, r - 1)}" fill="${palette.bg}" stroke="${palette.none}" stroke-width="1.6" stroke-dasharray="2.6 2"/><circle cx="${n(cx)}" cy="${n(cy + r * 0.05)}" r="${n(Math.max(1.2, r * 0.14))}" fill="${palette.none}"/>`;
}

export function checkSvg(palette: ReviewPalette, state: CheckState, size: number): string {
  return svgDoc(size, size, checkShape(palette, state, size / 2 - 1.5, size / 2, size / 2));
}

/** Row glyph: a branch lifting off, then up to 3 commit dots and a dashed dot for uncommitted work. */
export function branchGlyphSvg(palette: ReviewPalette, ahead: number, dirty: boolean): { svg: string; width: number; height: number } {
  const dots: ("c" | "u")[] = [...Array<"c">(Math.min(Math.max(ahead, 0), 3)).fill("c"), ...(dirty ? (["u"] as const) : [])];
  const height = 14;
  const width = 16 + Math.max(dots.length, 1) * 10;
  const body = [
    `<path d="M1 11.5 H4.5 Q8 11.5 8 7 H${n(width - 3)}" stroke="${palette.muted}" stroke-width="1.4" fill="none" stroke-linecap="round"/>`,
    ...dots.map((dot, index) => {
      const cx = 15 + index * 10;
      return dot === "c"
        ? `<circle cx="${cx}" cy="7" r="3.3" fill="${palette.fg}"/>`
        : `<circle cx="${cx}" cy="7" r="3.1" fill="${palette.bg}" stroke="${palette.dirty}" stroke-width="1.4" stroke-dasharray="2 1.4"/>`;
    }),
  ].join("");
  return { svg: svgDoc(width, height, body), width, height };
}

/**
 * Detail diagram: the base branch as a grey track, the work branch lifting off it with one dot per
 * commit (up to 8, then "+N") and a dashed dot for uncommitted work, the branch name at the end.
 */
export function branchDiagramSvg(
  palette: ReviewPalette,
  input: { base: string; branch: string; ahead: number; dirty: boolean },
  maxWidth: number,
): { svg: string; width: number; height: number } {
  const shown = Math.min(Math.max(input.ahead, 0), 8);
  const extra = Math.max(input.ahead, 0) - shown;
  const stops: ("c" | "u")[] = [...Array<"c">(shown).fill("c"), ...(input.dirty ? (["u"] as const) : [])];
  const gap = 26;
  const x0 = 64;
  const lift = x0 + 44;
  const lastStop = lift + 12 + Math.max(stops.length - 1, 0) * gap;
  const tail = lastStop + (extra > 0 ? 34 : 16);
  const label = input.branch.length > 34 ? `${input.branch.slice(0, 33)}…` : input.branch;
  const width = Math.min(maxWidth, Math.max(tail + 10 + label.length * 7.4, x0 + 120));
  const height = 60;
  const yBase = 46;
  const yBranch = 16;
  const baseLabel = input.base.length > 14 ? `${input.base.slice(0, 13)}…` : input.base;
  const body = [
    `<line x1="4" y1="${yBase}" x2="${n(Math.max(lastStop + 20, x0 + 80))}" y2="${yBase}" stroke="${palette.line}" stroke-width="3" stroke-linecap="round"/>`,
    `<text x="4" y="${yBase - 9}" font-size="11" font-weight="600" fill="${palette.muted}" font-family="${FONT_FAMILY}">${esc(baseLabel)}</text>`,
    `<path d="M${x0} ${yBase} C${x0 + 24} ${yBase} ${x0 + 20} ${yBranch} ${lift} ${yBranch} H${n(tail)}" stroke="${palette.fg}" stroke-width="3" fill="none" stroke-linecap="round"/>`,
    `<circle cx="${x0}" cy="${yBase}" r="4.5" fill="${palette.bg}" stroke="${palette.muted}" stroke-width="2"/>`,
    ...stops.map((stop, index) => {
      const cx = lift + 12 + index * gap;
      return stop === "c"
        ? `<circle cx="${cx}" cy="${yBranch}" r="6.5" fill="${palette.fg}"/>`
        : `<circle cx="${cx}" cy="${yBranch}" r="6" fill="${palette.bg}" stroke="${palette.dirty}" stroke-width="2" stroke-dasharray="3 2.2"/>`;
    }),
    extra > 0 ? `<text x="${n(lastStop + 12)}" y="${yBranch + 4}" font-size="11" font-weight="700" fill="${palette.muted}" font-family="${FONT_FAMILY}">+${extra}</text>` : "",
    `<text x="${n(tail + 10)}" y="${yBranch + 4}" font-size="12" font-weight="700" fill="${palette.fg}" font-family="${FONT_FAMILY}">${esc(label)}</text>`,
  ].join("");
  return { svg: svgDoc(width, height, body), width, height };
}
