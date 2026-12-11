/**
 * Mission Control as a Paseo sidebar view: the spec list in Paseo's own sidebar, next to your
 * workspaces. The project of the workspace you are in comes first and opens. Pressing a spec opens
 * the Mission Control screen on it. Reads the same `specs.watch` push as the Specs tab; no polling.
 */
import type { PluginOpenScreenInput, PluginSidebarViewProps } from "@getpaseo/plugin/client";
import { useSubscription, useWorkspace } from "@getpaseo/plugin/client";
import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { specsWatch, type SpecsSnapshot } from "../shared/specs";
import { FONT, LineIcon, tint } from "./parts";
import { SpecNav } from "./spec-nav";
import { LIVE_SCREEN_ID } from "./sidebar-item";

const hasWorkspace = typeof useWorkspace === "function";

/** The project of the workspace open in Paseo, or null. */
function useHereProject(active: PluginSidebarViewProps["active"]): string | null {
  if (!hasWorkspace) return null;
  // `hasWorkspace` is fixed for the app's life, so the hook order holds.
  // eslint-disable-next-line react-hooks/rules-of-hooks
  return useWorkspace(active.workspace ?? "", (workspace) => workspace.projectId) ?? null;
}

export function MissionControlSidebar({ theme, active, openScreen }: PluginSidebarViewProps & { openScreen: (input: PluginOpenScreenInput) => void }) {
  const c = theme.colors;
  const [snapshot, setSnapshot] = useState<SpecsSnapshot | null>(null);
  useSubscription(specsWatch, {}, setSnapshot);
  const [selected, setSelected] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const here = useHereProject(active);
  const open = (key: string | null) => {
    if (key) setSelected(key);
    openScreen({ screenId: LIVE_SCREEN_ID, params: key ? { spec: key } : {} });
  };
  return (
    <View style={{ flex: 1, backgroundColor: c.surface0 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 14, paddingTop: 12 }}>
        <LineIcon name="radar" size={15} color={c.foreground} />
        <Text style={{ flex: 1, color: c.foreground, fontSize: FONT.row, fontWeight: "700" }}>Specs</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Open Mission Control"
          onPress={() => open(selected)}
          style={({ hovered }: { pressed: boolean; hovered?: boolean }) => ({ flexDirection: "row", alignItems: "center", gap: 5, height: 26, paddingHorizontal: 8, borderRadius: 7, backgroundColor: hovered ? tint(c.foreground, 0.08) : tint(c.foreground, 0.04) })}
        >
          <LineIcon name="maximize-2" size={12} color={c.foregroundMuted} />
          <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta, fontWeight: "600" }}>Open</Text>
        </Pressable>
      </View>
      {snapshot ? (
        <SpecNav theme={theme} projects={snapshot.projects} selected={selected} onSelect={open} now={now} onShowMap={null} here={here} />
      ) : (
        <Text style={{ color: c.foregroundMuted, fontSize: FONT.body, padding: 14 }}>Reading specs…</Text>
      )}
    </View>
  );
}
