/**
 * Pieces shared by the Review list and the review screen: the check shape, +/- counts, the age,
 * a chip and the Open PR panel (Commit → Push → Open PR, run only from a click).
 */
import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useState, type ReactNode } from "react";
import { Text, View } from "react-native";
import { commitAndOpenPr, type InboxItem } from "../shared/queue";
import type { LineIconName } from "./line-icons";
import { Button, FONT, LineIcon, MONO, tint } from "./parts";
import { Avatar, SvgBox } from "./queue-board";
import { checkSvg, type ReviewPalette } from "./review-art";
import { CHECK_LABEL, headline, isOld, prSteps, shortAge, type CheckState } from "./review-model";

export function reviewPalette(theme: PluginTheme): ReviewPalette {
  const c = theme.colors;
  return {
    pass: c.statusSuccess,
    fail: c.statusDanger,
    none: c.foregroundMuted,
    dirty: c.statusWarning,
    fg: c.foreground,
    muted: c.foregroundMuted,
    line: c.border,
    bg: c.surface1,
    onFill: c.surface0,
  };
}

export function CheckGlyph({ theme, palette, state, size = 20 }: { theme: PluginTheme; palette: ReviewPalette; state: CheckState; size?: number }) {
  return (
    <View accessible accessibilityLabel={CHECK_LABEL[state]}>
      <SvgBox svg={checkSvg(palette, state, size)} width={size} height={size} color={theme.colors.foreground} />
    </View>
  );
}

export function Delta({ theme, added, removed }: { theme: PluginTheme; added: number | null; removed: number | null }) {
  if (added === null) return <Text style={{ color: theme.colors.foregroundMuted, fontSize: FONT.meta, fontFamily: MONO }}>binary</Text>;
  return (
    <Text style={{ fontSize: FONT.meta, fontFamily: MONO }} numberOfLines={1}>
      <Text style={{ color: theme.colors.statusSuccess }}>+{added}</Text>
      <Text style={{ color: theme.colors.statusDanger }}>{` −${removed ?? 0}`}</Text>
    </Text>
  );
}

/** Age with a clock; past a day an hourglass in the warning colour, so old work stands out by shape too. */
export function Age({ theme, item, now, strong = false }: { theme: PluginTheme; item: InboxItem; now: number; strong?: boolean }) {
  const old = isOld(item, now);
  const color = old ? theme.colors.statusWarning : theme.colors.foregroundMuted;
  const age = shortAge(now - item.finishedAt);
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }} accessible accessibilityLabel={old ? `Waiting ${age}, over a day` : `Finished ${age} ago`}>
      <LineIcon name={old ? "hourglass" : "clock"} size={13} color={color} />
      <Text style={{ color, fontSize: FONT.meta, fontWeight: old || strong ? "700" : "400" }}>{age}</Text>
    </View>
  );
}

export function Chip({ theme, children, tone }: { theme: PluginTheme; children: ReactNode; tone?: string }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6, minHeight: 28, paddingLeft: 7, paddingRight: 10, borderRadius: 999, backgroundColor: tone ? tint(tone, 0.12) : theme.colors.surface2 }}>
      {children}
    </View>
  );
}

/** Commit → Push → Open PR, drawn before anything runs. Commit is greyed when there is nothing to commit. */
export function PrPanel({ theme, item, onDone, onCancel }: { theme: PluginTheme; item: InboxItem; onDone: () => void; onCancel: () => void }) {
  const toast = useToast();
  const openPr = useRpc(commitAndOpenPr);
  const steps = prSteps(item);
  const [title, setTitle] = useState(headline(item).title);
  const [busy, setBusy] = useState(false);
  const stop = (icon: LineIconName, label: string, sub: string, color: string, skipped = false, mono = false) => (
    <View style={{ alignItems: "center", gap: 5, width: 112 }} accessible accessibilityLabel={`${label}: ${sub}`}>
      <View style={{ width: 34, height: 34, borderRadius: 17, borderWidth: 2, borderStyle: skipped ? "dashed" : "solid", borderColor: color, alignItems: "center", justifyContent: "center" }}>
        <LineIcon name={icon} size={16} color={color} />
      </View>
      <Text style={{ color: skipped ? theme.colors.foregroundMuted : theme.colors.foreground, fontSize: FONT.body, fontWeight: "600" }}>{label}</Text>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11.5, fontFamily: mono ? MONO : undefined, textAlign: "center" }} numberOfLines={1}>
        {sub}
      </Text>
    </View>
  );
  const arrow = <LineIcon name="arrow-right" size={18} color={theme.colors.border} />;

  async function go(): Promise<void> {
    setBusy(true);
    try {
      const result = await openPr({ itemId: item.id, title: title.trim() || item.title });
      if (result.ok) {
        toast.show(result.prUrl ? `PR opened: ${result.prUrl}` : result.message);
        onDone();
      } else toast.error(result.message);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={{ borderWidth: 1.5, borderColor: theme.colors.accent, borderRadius: 14, padding: 14, gap: 12, backgroundColor: theme.colors.surface1 }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", flexWrap: "wrap", rowGap: 8 }}>
        {stop("git-commit-horizontal", "Commit", steps.commit ? "uncommitted files" : "nothing to commit", steps.commit ? theme.colors.statusWarning : theme.colors.foregroundMuted, !steps.commit)}
        {arrow}
        {stop("arrow-up", "Push", item.branch ?? steps.pushLabel, theme.colors.foreground, false, true)}
        {arrow}
        {stop("git-pull-request", "Open PR", `→ ${steps.base}`, theme.colors.accent)}
      </View>
      <TextInput accessibilityLabel={steps.commit ? "Commit message and PR title" : "PR title"} autoFocus value={title} onChangeText={setTitle} style={{ borderWidth: 1, borderColor: theme.colors.border, borderRadius: 9, paddingHorizontal: 10, paddingVertical: 8, fontSize: FONT.body, color: theme.colors.foreground, backgroundColor: theme.colors.surface0 }} />
      <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
        <Button theme={theme} primary icon="git-pull-request" label={steps.commit ? "Commit, push, open PR" : "Push and open PR"} busy={busy} disabled={busy || title.trim().length === 0} onPress={() => void go()} />
        <Button theme={theme} label="Cancel" disabled={busy} onPress={onCancel} />
      </View>
    </View>
  );
}


/** The project an item belongs to: a letter badge and the name, so the list needs no project navigation. */
export function ProjectTag({ theme, name, compact = false }: { theme: PluginTheme; name: string | null; compact?: boolean }) {
  const label = name?.trim() || "Other";
  return (
    <View accessible accessibilityLabel={`Project ${label}`} style={{ flexDirection: "row", alignItems: "center", gap: 5, height: 22, paddingLeft: 3, paddingRight: 8, borderRadius: 6, backgroundColor: theme.colors.surface2, maxWidth: compact ? 120 : 170 }}>
      <Avatar theme={theme} name={label} size={16} />
      <Text style={{ color: theme.colors.foreground, fontSize: FONT.meta, fontWeight: "600", flexShrink: 1 }} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}
