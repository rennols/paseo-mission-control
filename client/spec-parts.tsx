/**
 * Small pieces shared by the Specs tab's navigator, spec page, chat and review: status shapes,
 * project colours, the action runner and the story reader. Colours come from the Paseo theme, and
 * every shape has words beside it or in its accessibility label.
 */
import type { PluginTheme } from "@getpaseo/plugin";
import { useToast } from "@getpaseo/plugin/client/ui";
import { useState, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import type { StepStatus } from "../shared/queue";
import type { SpecStage, SpecStatus } from "../shared/specs";
import { projectSlot } from "./board-model";
import { FONT, LineIcon, tint } from "./parts";
import { glyphSvg } from "./queue-art";
import { SvgBox, artPalette } from "./queue-board";
import { specGlyphSvg, warnSvg, type SpecPalette } from "./specs-art";

export const PROJECT_COLORS = ["#2f8a57", "#3a6ad0", "#8a5fd0", "#c27a1a", "#c4486a", "#1f8f9a", "#7a8a2a", "#9a6a4a"];

export type ActionResult = { ok: boolean; message: string };

export function specPalette(theme: PluginTheme): SpecPalette {
  const c = theme.colors;
  return {
    draft: c.foregroundMuted,
    approved: c.foreground,
    implementing: c.accent,
    review: c.statusWarning,
    done: c.statusSuccess,
    cancelled: c.foregroundMuted,
    warn: c.statusWarning,
    line: c.border,
    doneLine: tint(c.statusSuccess, 0.6),
    bg: c.surface1,
    onFill: c.surface0,
  };
}

export function projectColor(name: string): string {
  return PROJECT_COLORS[projectSlot(name, PROJECT_COLORS.length)] as string;
}

/** Runs an RPC, shows its message as a toast and tracks which button is busy. */
export function useAction() {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  async function run(key: string, action: () => Promise<ActionResult>, quiet = false): Promise<boolean> {
    setBusy(key);
    try {
      const result = await action();
      if (!result.ok) toast.error(result.message);
      else if (!quiet && result.message) toast.show(result.message);
      return result.ok;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
      return false;
    } finally {
      setBusy(null);
    }
  }
  return { busy, run };
}

export function ago(now: number, at: number): string {
  const ms = now - at;
  if (ms < 60_000) return "just now";
  if (ms < 3_600_000) return `${Math.floor(ms / 60_000)}m ago`;
  if (ms < 86_400_000) return `${Math.floor(ms / 3_600_000)}h ago`;
  return `${Math.floor(ms / 86_400_000)}d ago`;
}

export function stageStep(stage: SpecStage): StepStatus | null {
  switch (stage) {
    case "queued":
      return "waiting";
    case "blocked":
      return "blocked";
    case "running":
      return "running";
    case "needs":
      return "held";
    case "review":
      return "review";
    case "merged":
    case "finished":
      return "done";
    case "pr":
      return null;
  }
}

export function SpecGlyph({ theme, status, size = 15 }: { theme: PluginTheme; status: SpecStatus; size?: number }) {
  return <SvgBox svg={specGlyphSvg(specPalette(theme), status, size)} width={size} height={size} color={theme.colors.foreground} />;
}

export function Warn({ theme, size = 14 }: { theme: PluginTheme; size?: number }) {
  return <SvgBox svg={warnSvg(specPalette(theme), size)} width={size} height={size} color={theme.colors.statusWarning} />;
}

export function StageGlyph({ theme, stage, size = 16 }: { theme: PluginTheme; stage: SpecStage; size?: number }) {
  const step = stageStep(stage);
  if (!step) return <LineIcon name="git-pull-request" size={size} color={theme.colors.accent} />;
  return <SvgBox svg={glyphSvg(artPalette(theme), step, size)} width={size} height={size} color={theme.colors.foreground} />;
}

/** A project as a coloured square with its first letter: projects are tags, not a switcher. */
export function ProjectTag({ name, size = 18 }: { name: string; size?: number }) {
  return (
    <View style={{ width: size, height: size, borderRadius: Math.round(size * 0.28), backgroundColor: projectColor(name), alignItems: "center", justifyContent: "center" }}>
      <Text style={{ color: "#fff", fontSize: Math.round(size * 0.55), fontWeight: "700" }}>{name.slice(0, 1).toUpperCase()}</Text>
    </View>
  );
}

export function ProjectDot({ name, size = 7 }: { name: string; size?: number }) {
  return <View style={{ width: size, height: size, borderRadius: 2, backgroundColor: projectColor(name) }} />;
}

/** "As a lead, I want to filter…, so that…" → its three parts. Null when the story isn't in that form. */
export function storyParts(text: string): { who: string; want: string; why: string | null } | null {
  const match = /^\s*as an?\s+(.+?),?\s+i\s+(?:want|need|can)\s+(?:to\s+)?(.+?)(?:,?\s+so\s+that\s+(.+?))?\.?\s*$/i.exec(text);
  if (!match) return null;
  return { who: (match[1] ?? "").trim(), want: (match[2] ?? "").trim(), why: match[3] ? match[3].trim() : null };
}

/** A story written out with "As a / I want / so that" muted, else as written. */
export function StoryText({ theme, text, size = 14 }: { theme: PluginTheme; text: string; size?: number }) {
  const c = theme.colors;
  const parts = storyParts(text);
  if (!parts) return <Text style={{ color: c.foreground, fontSize: size, lineHeight: size * 1.55 }}>{text}</Text>;
  const muted = { color: c.foregroundMuted };
  return (
    <Text style={{ color: c.foreground, fontSize: size, lineHeight: size * 1.55 }}>
      <Text style={muted}>As a </Text>
      {parts.who}
      <Text style={muted}>, I want </Text>
      {parts.want}
      {parts.why ? (
        <>
          <Text style={muted}>, so that </Text>
          {parts.why}
        </>
      ) : null}
    </Text>
  );
}

/** A plain text button with an optional line icon, for toolbars and menus. */
export function TextButton({
  theme,
  label,
  icon,
  onPress,
  on = false,
  disabled = false,
  strong = false,
  badge,
  accessibilityLabel,
  children,
}: {
  theme: PluginTheme;
  label: string;
  icon?: Parameters<typeof LineIcon>[0]["name"];
  onPress: () => void;
  on?: boolean;
  disabled?: boolean;
  /** Filled: the main action on a surface. */
  strong?: boolean;
  badge?: number;
  accessibilityLabel?: string;
  children?: ReactNode;
}) {
  const c = theme.colors;
  const fg = strong ? c.surface0 : on ? c.foreground : c.foreground;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ selected: on, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ hovered }: { pressed: boolean; hovered?: boolean }) => ({
        height: 32,
        paddingHorizontal: 12,
        borderRadius: 8,
        flexDirection: "row",
        alignItems: "center",
        gap: 7,
        borderWidth: strong ? 0 : 1,
        borderColor: on ? c.foreground : c.border,
        backgroundColor: strong ? c.foreground : on ? c.surface2 : hovered ? tint(c.foreground, 0.05) : c.surface0,
        opacity: disabled ? 0.45 : 1,
      })}
    >
      {icon ? <LineIcon name={icon} size={14} color={fg} /> : null}
      <Text style={{ color: fg, fontSize: FONT.body, fontWeight: "600" }}>{label}</Text>
      {badge ? (
        <View style={{ minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 5, backgroundColor: c.statusDanger, alignItems: "center", justifyContent: "center" }}>
          <Text style={{ color: "#fff", fontSize: 11, fontWeight: "700" }}>{badge}</Text>
        </View>
      ) : null}
      {children}
    </Pressable>
  );
}

/** A small id or reference chip: "US-01", "FR-02", "covers FR-01". */
export function IdChip({ theme, id, tone = "plain" }: { theme: PluginTheme; id: string; tone?: "plain" | "strong" | "warn" }) {
  const c = theme.colors;
  const color = tone === "warn" ? c.statusWarning : tone === "strong" ? c.foreground : c.foregroundMuted;
  return (
    <View style={{ height: 19, paddingHorizontal: 6, borderRadius: 5, justifyContent: "center", borderWidth: 1, borderColor: tone === "warn" ? tint(c.statusWarning, 0.45) : c.border, backgroundColor: tone === "strong" ? c.surface2 : "transparent" }}>
      <Text style={{ color, fontSize: 11, fontWeight: "600", fontVariant: ["tabular-nums"] }}>{id}</Text>
    </View>
  );
}

const plain = (text: string) =>
  text
    .replace(/`([^`]*)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*|__([^_]+)__/g, "$1$2")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\\\|/g, "|")
    .trim();

function splitRow(line: string): string[] {
  return line.trim().replace(/^\|/, "").replace(/\|$/, "").split(/(?<!\\)\|/).map((cell) => plain(cell));
}

/**
 * A spec section's own Markdown, read only: paragraphs, bullets and tables as rows. Enough for the
 * template's Scope, Data and Risks sections; the file is the source, open Edit for the rest.
 */
export function MarkdownBlock({ theme, lines, compact }: { theme: PluginTheme; lines: readonly string[]; compact: boolean }) {
  const c = theme.colors;
  const out: ReactNode[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? "";
    if (/^\s*\|/.test(line) && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1] ?? "")) {
      const header = splitRow(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && /^\s*\|/.test(lines[i] ?? "")) rows.push(splitRow(lines[i++] as string));
      out.push(
        <View key={`t${i}`} style={{ borderWidth: 1, borderColor: c.border, borderRadius: 9, overflow: "hidden" }}>
          {compact ? null : (
            <View style={{ flexDirection: "row", backgroundColor: c.surface1, borderBottomWidth: 1, borderBottomColor: c.border }}>
              {header.map((cell, n) => (
                <Text key={n} style={{ flex: 1, padding: 8, color: c.foregroundMuted, fontSize: FONT.meta, fontWeight: "600" }}>
                  {cell}
                </Text>
              ))}
            </View>
          )}
          {rows.map((row, r) => (
            <View key={r} style={{ flexDirection: compact ? "column" : "row", borderTopWidth: r === 0 ? 0 : 1, borderTopColor: c.border, padding: compact ? 8 : 0, gap: compact ? 3 : 0 }}>
              {header.map((name, n) =>
                compact ? (
                  <Text key={n} style={{ color: n === 0 ? c.foreground : c.foregroundMuted, fontSize: 13, lineHeight: 18, fontWeight: n === 0 ? "600" : "400" }}>
                    {n === 0 ? row[n] : `${name}: ${row[n] ?? ""}`}
                  </Text>
                ) : (
                  <Text key={n} style={{ flex: 1, paddingHorizontal: 10, paddingVertical: 9, color: c.foreground, fontSize: 13.5, lineHeight: 19 }}>
                    {row[n] ?? ""}
                  </Text>
                ),
              )}
            </View>
          ))}
        </View>,
      );
      continue;
    }
    if (line.trim() === "") {
      i += 1;
      continue;
    }
    const heading = /^#{3,6}\s+(.+)$/.exec(line);
    const bullet = /^(\s*)(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?(.+)$/.exec(line);
    if (heading) out.push(<Text key={`h${i}`} style={{ color: c.foreground, fontSize: 13.5, fontWeight: "600", marginTop: 4 }}>{plain(heading[1] ?? "")}</Text>);
    else if (bullet) {
      // A hard-wrapped bullet: indented lines that follow belong to it.
      let text = bullet[2] ?? "";
      while (i + 1 < lines.length && isContinuation(lines[i + 1] ?? "") && /^\s+\S/.test(lines[i + 1] ?? "")) text += ` ${(lines[++i] ?? "").trim()}`;
      out.push(
        <View key={`b${i}`} style={{ flexDirection: "row", gap: 8, paddingLeft: Math.min(4, Math.floor((bullet[1] ?? "").length / 2)) * 14 }}>
          <View style={{ width: 4, height: 4, borderRadius: 2, marginTop: 10, backgroundColor: c.foregroundMuted }} />
          <Text style={{ flex: 1, color: c.foreground, fontSize: 15, lineHeight: 24 }}>{plain(text)}</Text>
        </View>,
      );
    } else {
      // Source files wrap at 80 or 100 columns: lines up to the next blank, bullet or table are one paragraph.
      let text = line.trim();
      while (i + 1 < lines.length && isContinuation(lines[i + 1] ?? "")) text += ` ${(lines[++i] ?? "").trim()}`;
      out.push(<Text key={`p${i}`} style={{ color: c.foreground, fontSize: 15, lineHeight: 24 }}>{plain(text)}</Text>);
    }
    i += 1;
  }
  return <View style={{ gap: 10 }}>{out}</View>;
}

/** A line that carries on the paragraph above: not blank, not a bullet, heading, table or fence. */
export function isContinuation(line: string): boolean {
  if (line.trim() === "") return false;
  return !/^\s*(?:[-*+]|\d+[.)])\s+/.test(line) && !/^#{1,6}\s/.test(line) && !/^\s*\|/.test(line) && !/^\s*(```|~~~)/.test(line);
}

/** The template's extra sections by kind. */
export function extraFor(spec: { extras: { title: string; lines: string[] }[] }, kind: "scope" | "data" | "risks"): { title: string; lines: string[] } | null {
  const test = kind === "scope" ? /scope|non-goals/i : kind === "data" ? /data|integration/i : /risk|rollback/i;
  return spec.extras.find((extra) => test.test(extra.title)) ?? null;
}
