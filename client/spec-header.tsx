/**
 * The spec page's head: the stage line (Draft to Done), the one "to settle" ribbon, and the slim
 * part tabs. Shapes carry the meaning, never colour alone: a diamond is a choice for the owner, a
 * triangle is something to fix, a filled ring is where the spec is now.
 */
import type { PluginTheme } from "@getpaseo/plugin";
import { ScrollView } from "@getpaseo/plugin/client/ui";
import type { ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { SPEC_STATUS_LABEL, type SpecStatus } from "../shared/specs";
import { FONT, LineIcon, MONO, tint } from "./parts";
import type { Part, PartTab, SettleItem } from "./spec-linked-model";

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

/** The one place that lists what's left. Each chip jumps to where it's fixed. */
export function SettleRibbon({ theme, items, compact, onJump, action }: { theme: PluginTheme; items: SettleItem[]; compact: boolean; onJump: (item: SettleItem) => void; action: ReactNode }) {
  const c = theme.colors;
  if (items.length === 0) return null;
  const decide = items.some((item) => item.kind === "decide");
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8, paddingVertical: 8, paddingLeft: 12, paddingRight: 8, borderRadius: 11, backgroundColor: tint(c.statusWarning, 0.1) }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 7, marginRight: 2 }}>
        <SettleMark theme={theme} kind={decide ? "decide" : "warn"} size={13} />
        <Text style={{ color: c.foreground, fontSize: FONT.body, fontWeight: "700" }}>{items.length} to settle</Text>
      </View>
      {items.map((item, index) => (
        <Pressable
          key={`${item.ref ?? ""}${item.label}${index}`}
          accessibilityRole="link"
          accessibilityLabel={`${item.ref ? `${item.ref} ` : ""}${item.label}`}
          onPress={() => onJump(item)}
          style={({ hovered }: Hover) => ({ flexDirection: "row", alignItems: "center", gap: 6, height: 28, paddingHorizontal: 10, borderRadius: 14, borderWidth: 1, borderColor: hovered ? c.foregroundMuted : c.border, backgroundColor: c.surface0 })}
        >
          <SettleMark theme={theme} kind={item.kind} size={11} />
          {item.ref ? <Text style={{ color: c.foregroundMuted, fontFamily: MONO, fontSize: 11.5, fontWeight: "600" }}>{item.ref}</Text> : null}
          {!compact || !item.ref ? <Text style={{ color: c.foreground, fontSize: FONT.meta }}>{item.label}</Text> : null}
        </Pressable>
      ))}
      {action ? <View style={{ marginLeft: "auto" }}>{action}</View> : null}
    </View>
  );
}

/** Spec, then the six parts as slim tabs. On a narrow pane only the open tab keeps its word. */
export function PartTabs({ theme, tabs, part, onPart, iconsOnly, compact }: { theme: PluginTheme; tabs: PartTab[]; part: Part; onPart: (part: Part) => void; iconsOnly: boolean; compact: boolean }) {
  const c = theme.colors;
  const row = (
    <View accessibilityRole="tablist" style={{ flexDirection: "row", gap: 2, borderBottomWidth: 1, borderBottomColor: c.border }}>
      {tabs.map((tab) => {
        const on = tab.key === part;
        const word = !iconsOnly || on;
        return (
          <Pressable
            key={tab.key}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            accessibilityLabel={`${tab.label}${tab.count ? `, ${tab.count}` : ""}${tab.mark === "decide" ? ", to decide" : tab.mark === "warn" ? ", to fix" : ""}`}
            onPress={() => onPart(tab.key)}
            style={({ hovered }: Hover) => ({ flexDirection: "row", alignItems: "center", gap: 7, height: 40, paddingHorizontal: word ? 11 : 9, marginBottom: -1, borderBottomWidth: 2, borderBottomColor: on ? c.foreground : "transparent", backgroundColor: hovered && !on ? tint(c.foreground, 0.03) : "transparent" })}
          >
            <LineIcon name={PART_ICON[tab.key]} size={14} color={on ? c.foreground : c.foregroundMuted} />
            {word ? <Text style={{ color: on ? c.foreground : c.foregroundMuted, fontSize: FONT.body + 0.5, fontWeight: on ? "700" : "500" }}>{tab.label}</Text> : null}
            {word && tab.count ? <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta, fontVariant: ["tabular-nums"] }}>{tab.count}</Text> : null}
            {tab.mark ? <SettleMark theme={theme} kind={tab.mark} size={10} /> : null}
          </Pressable>
        );
      })}
    </View>
  );
  return compact ? (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }}>
      {row}
    </ScrollView>
  ) : (
    row
  );
}
