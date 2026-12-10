/**
 * The spec page's head: the stage line (Draft to Done), the "N to settle" button with its folded
 * list, and the slim part tabs with a shape and a count where something is left. Shapes carry the meaning, never colour alone: a diamond is a choice for the owner, a
 * triangle is something to fix, a filled ring is where the spec is now.
 */
import type { PluginTheme } from "@getpaseo/plugin";
import type { ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { SPEC_STATUS_LABEL, type SpecStatus } from "../shared/specs";
import { FONT, LineIcon, MONO, tint } from "./parts";
import type { Part, PartTab, SettleGroup } from "./spec-linked-model";

type IconName = Parameters<typeof LineIcon>[0]["name"];
type Hover = { pressed: boolean; hovered?: boolean };

export const PART_ICON: Record<Part, IconName> = {
  doc: "file-text",
  stories: "user-round",
  acceptance: "square-check",
  contract: "code-xml",
  design: "panels-top-left",
  gaps: "triangle-alert",
  changelog: "history",
};

/** A choice for the owner: a small filled diamond. */
export function DecideMark({ color, size = 12 }: { color: string; size?: number }) {
  const side = Math.round(size * 0.7);
  return (
    <View accessible accessibilityLabel="to decide" style={{ width: size, height: size, alignItems: "center", justifyContent: "center" }}>
      <View style={{ width: side, height: side, backgroundColor: color, borderRadius: 1.5, transform: [{ rotate: "45deg" }] }} />
    </View>
  );
}

/** Something to fix: the warning triangle. */
export function WarnMark({ theme, size = 13 }: { theme: PluginTheme; size?: number }) {
  return (
    <View accessible accessibilityLabel="to fix">
      <LineIcon name="triangle-alert" size={size} color={theme.colors.statusWarning} />
    </View>
  );
}

export function SettleMark({ theme, kind, size = 12 }: { theme: PluginTheme; kind: "decide" | "warn"; size?: number }) {
  return kind === "decide" ? <DecideMark color={theme.colors.statusWarning} size={size} /> : <WarnMark theme={theme} size={size + 1} />;
}

const STAGES: SpecStatus[] = ["draft", "review", "approved", "implementing", "done"];
const STAGE_WORD: Record<SpecStatus, string> = { draft: "Draft", review: "Review", approved: "Approved", implementing: "Building", done: "Done", cancelled: "Cancelled" };

/** Draft, Review, Approved, Building, Done on one line. Pressing it opens the status menu. */
export function StageLine({ theme, status, compact, onPress }: { theme: PluginTheme; status: SpecStatus; compact: boolean; onPress: () => void }) {
  const c = theme.colors;
  const at = STAGES.indexOf(status);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Status ${SPEC_STATUS_LABEL[status]}${at >= 0 ? `, step ${at + 1} of ${STAGES.length}` : ""}. Change`}
      onPress={onPress}
      style={({ hovered }: Hover) => ({ flexDirection: "row", alignItems: "center", alignSelf: "flex-start", paddingVertical: 4, paddingHorizontal: 6, marginLeft: -6, borderRadius: 8, backgroundColor: hovered ? tint(c.foreground, 0.04) : "transparent" })}
    >
      {status === "cancelled" ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 7 }}>
          <LineIcon name="x" size={13} color={c.foregroundMuted} />
          <Text style={{ color: c.foreground, fontSize: FONT.meta, fontWeight: "700" }}>Cancelled</Text>
        </View>
      ) : (
        STAGES.map((stage, index) => {
          const past = index < at;
          const now = index === at;
          // On a phone only the current step keeps its word; the others are dots.
          const word = !compact || now;
          return (
            <View key={stage} style={{ flexDirection: "row", alignItems: "center" }}>
              {index > 0 ? <View style={{ width: compact ? 12 : 34, height: 1.5, marginHorizontal: compact ? 4 : 8, backgroundColor: index <= at ? c.foregroundMuted : c.border }} /> : null}
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <View style={{ width: now ? 13 : 9, height: now ? 13 : 9, borderRadius: 7, borderWidth: now ? 3.5 : 1.5, borderColor: now ? c.foreground : past ? c.foregroundMuted : c.border, backgroundColor: past ? c.foregroundMuted : c.surface0 }} />
                {word ? <Text style={{ color: now ? c.foreground : c.foregroundMuted, fontSize: FONT.meta, fontWeight: now ? "700" : "500" }}>{STAGE_WORD[stage]}</Text> : null}
              </View>
            </View>
          );
        })
      )}
      <View style={{ marginLeft: 8 }}>
        <LineIcon name="chevron-down" size={12} color={c.foregroundMuted} />
      </View>
    </Pressable>
  );
}

/** The header's "N to settle" button: amber, a shape for what kind, the count. Opens the list. */
export function SettleButton({ theme, count, decide, open, wide = false, onPress }: { theme: PluginTheme; count: number; decide: boolean; open: boolean; wide?: boolean; onPress: () => void }) {
  const c = theme.colors;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: open }}
      accessibilityLabel={`${count} to settle. Show the list`}
      onPress={onPress}
      style={({ hovered }: Hover) => ({ flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, height: wide ? 40 : 34, paddingHorizontal: 12, borderRadius: 9, borderWidth: 1, borderColor: open ? c.statusWarning : "transparent", backgroundColor: tint(c.statusWarning, hovered ? 0.16 : 0.11), flexGrow: wide ? 1 : 0 })}
    >
      <SettleMark theme={theme} kind={decide ? "decide" : "warn"} size={12} />
      <Text style={{ color: c.foreground, fontSize: FONT.body + 0.5, fontWeight: "700", fontVariant: ["tabular-nums"] }}>{count} to settle</Text>
      <LineIcon name={open ? "chevron-up" : "chevron-down"} size={12} color={c.foregroundMuted} />
    </Pressable>
  );
}

const PART_WORD: Record<Part, string> = { doc: "Spec", stories: "Stories", acceptance: "Acceptance", contract: "Contract", design: "Design", gaps: "Gaps", changelog: "Changelog" };

/** The folded list: one line per kind of problem with its ids, and where it's fixed. */
export function SettleList({ theme, groups, onJump, action }: { theme: PluginTheme; groups: SettleGroup[]; onJump: (group: SettleGroup) => void; action: ReactNode }) {
  const c = theme.colors;
  return (
    <View style={{ gap: 2 }}>
      {groups.map((group, index) => {
        const where = "part" in group.to ? PART_WORD[group.to.part] : group.to.mode === "questions" ? "Questions" : group.to.mode === "review" ? "Review" : "Changes";
        return (
          <Pressable
            key={`${group.label}${index}`}
            accessibilityRole="link"
            accessibilityLabel={`${group.label}${group.refs.length ? `: ${group.refs.join(", ")}` : ""}. Open ${where}`}
            onPress={() => onJump(group)}
            style={({ hovered }: Hover) => ({ flexDirection: "row", alignItems: "flex-start", gap: 10, paddingVertical: 9, paddingHorizontal: 10, borderRadius: 8, backgroundColor: hovered ? tint(c.foreground, 0.05) : "transparent" })}
          >
            <View style={{ paddingTop: 2 }}>
              <SettleMark theme={theme} kind={group.kind} size={12} />
            </View>
            <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
              <Text style={{ color: c.foreground, fontSize: FONT.body + 0.5, fontWeight: "600" }}>{group.label}</Text>
              {group.refs.length > 0 ? (
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 5 }}>
                  {group.refs.map((ref) => (
                    <View key={ref} style={{ height: 22, paddingHorizontal: 7, borderRadius: 6, justifyContent: "center", backgroundColor: c.surface2 }}>
                      <Text style={{ color: c.foregroundMuted, fontFamily: MONO, fontSize: 11.5, fontWeight: "600" }}>{ref}</Text>
                    </View>
                  ))}
                </View>
              ) : null}
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 3, paddingTop: 2 }}>
              <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta }}>{where}</Text>
              <LineIcon name="chevron-right" size={12} color={c.foregroundMuted} />
            </View>
          </Pressable>
        );
      })}
      {action ? <View style={{ borderTopWidth: 1, borderTopColor: c.border, marginTop: 4, paddingTop: 8, paddingHorizontal: 4, paddingBottom: 2 }}>{action}</View> : null}
    </View>
  );
}

/**
 * Spec, then the six parts as slim tabs. On a narrow pane only the open tab keeps its word; on a
 * phone all seven are icons spread across the width, so none scroll away. `right` sits at the far
 * end of the row on a desk (the spec's linked files).
 */
export function PartTabs({ theme, tabs, part, onPart, iconsOnly, compact, right = null }: { theme: PluginTheme; tabs: PartTab[]; part: Part; onPart: (part: Part) => void; iconsOnly: boolean; compact: boolean; right?: ReactNode }) {
  const c = theme.colors;
  return (
    <View accessibilityRole="tablist" style={{ flexDirection: "row", alignItems: "flex-end", gap: 2, justifyContent: compact ? "space-between" : "flex-start", borderBottomWidth: 1, borderBottomColor: c.border }}>
      {tabs.map((tab) => {
        const on = tab.key === part;
        const word = compact ? false : !iconsOnly || on;
        return (
          <Pressable
            key={tab.key}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            accessibilityLabel={`${tab.label}${tab.count ? `, ${tab.count}` : ""}${tab.mark === "decide" ? `, ${tab.issues} to decide` : tab.mark === "warn" ? `, ${tab.issues} to fix` : ""}`}
            onPress={() => onPart(tab.key)}
            style={({ hovered }: Hover) => ({ flexDirection: "row", alignItems: "center", gap: 7, height: compact ? 44 : 40, paddingHorizontal: word ? 11 : compact ? 8 : 9, marginBottom: -1, borderBottomWidth: 2, borderBottomColor: on ? c.foreground : "transparent", backgroundColor: hovered && !on ? tint(c.foreground, 0.03) : "transparent" })}
          >
            <LineIcon name={PART_ICON[tab.key]} size={compact ? 17 : 14} color={on ? c.foreground : c.foregroundMuted} />
            {word ? <Text style={{ color: on ? c.foreground : c.foregroundMuted, fontSize: FONT.body + 0.5, fontWeight: on ? "700" : "500" }}>{tab.label}</Text> : null}
            {word && tab.count ? <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta, fontVariant: ["tabular-nums"] }}>{tab.count}</Text> : null}
            {tab.mark ? (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 4, height: 18, paddingHorizontal: word ? 6 : 0, borderRadius: 9, backgroundColor: word ? tint(c.statusWarning, 0.12) : "transparent" }}>
                <SettleMark theme={theme} kind={tab.mark} size={9} />
                {word ? <Text style={{ color: c.statusWarning, fontSize: 11, fontWeight: "700", fontVariant: ["tabular-nums"] }}>{tab.issues}</Text> : null}
              </View>
            ) : null}
          </Pressable>
        );
      })}
      {right && !compact ? <View style={{ marginLeft: "auto", alignSelf: "center", flexShrink: 1 }}>{right}</View> : null}
    </View>
  );
}
