/**
 * The Mission Control screen. With the Layout setting "Specs only" on (the default) it is the Specs
 * tab alone, with no tab bar. Otherwise five tabs, Live, Specs, Office, Queue and Review inbox (PRD: Mission
 * Control screen; Office added 2026-11-26, Specs 2026-12-01). The tab labels carry the queued and ready-for-review counts the server pushes on
 * `work.count.watch`. Open on a tab with the screen param `tab` ("live", "specs", "office", "queue" or "inbox").
 */
import { useActionHandler, useSettings, useSubscription, type PluginScreenProps } from "@getpaseo/plugin/client";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { layoutSettings } from "../shared/layout";
import { needsCountWatch } from "../shared/live";
import { workCountWatch } from "../shared/queue";
import { InboxScreen } from "./inbox-screen";
import { LiveBoard, ViewSwitch, type BoardTarget } from "./live-board";
import { LiveScreen } from "./live-screen";
import { OfficeScreen } from "./office-screen";
import { FONT, Pill, tint } from "./parts";
import { QueueScreen } from "./queue-screen";
import { SpecsScreen, useLastWorkspace } from "./specs-screen";

export const TOGGLE_ACTION = "toggle";
const hasActions = typeof useActionHandler === "function";

/**
 * The Mission Control toggle (Mod+Shift+M) while this screen is open: back to the workspace you used
 * last. Elsewhere the action's own `run` opens this screen.
 */
function useToggleBack(props: PluginScreenProps): void {
  const last = useLastWorkspace(props.host.id);
  const navigation = props.navigation;
  if (!hasActions) return;
  // `hasActions` is fixed for the app's life, so the hook order holds.
  // eslint-disable-next-line react-hooks/rules-of-hooks
  useActionHandler(
    TOGGLE_ACTION,
    () => {
      if (last && navigation) navigation.openWorkspace({ workspaceId: last.id, serverId: props.host.id });
      else return { handled: false };
    },
    { enabled: Boolean(last && navigation) },
  );
}

type Tab = "live" | "specs" | "office" | "queue" | "inbox";

export function MissionControlScreen(props: PluginScreenProps) {
  useToggleBack(props);
  const layoutState = useSettings(layoutSettings);
  // Until the setting loads, show Specs alone (the default) rather than flash the other tabs.
  const specsOnly = layoutState.status === "ready" ? layoutState.values.specsOnly : true;
  if (specsOnly) {
    return (
      <View style={{ flex: 1, backgroundColor: props.theme.colors.surface0 }}>
        <SpecsScreen {...props} onShowBoard={() => undefined} />
      </View>
    );
  }
  return <AllTabs {...props} />;
}

function AllTabs(props: PluginScreenProps) {
  const { theme, layout, params } = props;
  const initial: Tab = params.tab === "specs" || params.tab === "office" || params.tab === "queue" || params.tab === "inbox" ? params.tab : "live";
  const [tab, setTab] = useState<Tab>(initial);
  const [liveView, setLiveView] = useState<"board" | "tree">("board");
  // A Review card opens its item in the Review inbox; the key remounts the inbox on it.
  const [inboxFocus, setInboxFocus] = useState<string | null>(null);
  const openTab = (target: BoardTarget) => {
    setInboxFocus(target.tab === "inbox" ? target.itemId : null);
    setTab(target.tab);
  };
  const [counts, setCounts] = useState<{ queued: number; review: number } | null>(null);
  useSubscription(workCountWatch, {}, setCounts);
  const [needsOpen, setNeedsOpen] = useState<number | null>(null);
  useSubscription(needsCountWatch, {}, (event) => setNeedsOpen(event.open));

  // Each tab carries the count that asks for you: Live the open Needs you cards (so they show from
  // the Queue or Review tab too), Queue the waiting tasks, Review inbox the worktrees to review.
  const tabs: { key: Tab; label: string; count: number | null; spoken: string }[] = [
    { key: "live", label: "Live", count: needsOpen, spoken: "need you" },
    { key: "specs", label: "Specs", count: null, spoken: "" },
    { key: "office", label: "Office", count: null, spoken: "" },
    { key: "queue", label: "Queue", count: counts ? counts.queued : null, spoken: "queued" },
    // "Review" on a phone, so the three tabs and the need-you badge fit one line at 360 px.
    { key: "inbox", label: layout.compact ? "Review" : "Review inbox", count: counts ? counts.review : null, spoken: "to review" },
  ];

  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.surface0 }}>
      <View
        accessibilityRole="tablist"
        style={{
          flexDirection: "row",
          flexWrap: "wrap",
          alignItems: "center",
          gap: 4,
          paddingHorizontal: layout.compact ? 8 : 12,
          paddingVertical: 6,
          borderBottomWidth: 1,
          borderBottomColor: theme.colors.border,
        }}
      >
        {tabs.map((item) => {
          const active = item.key === tab;
          return (
            <Pressable
              key={item.key}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              accessibilityLabel={item.count === null ? item.label : `${item.label}, ${item.count} ${item.spoken}`}
              onPress={() => setTab(item.key)}
              style={({ pressed }) => ({
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
                minHeight: 32,
                paddingHorizontal: layout.compact ? 9 : 11,
                borderRadius: 7,
                backgroundColor: active ? theme.colors.surface2 : pressed ? tint(theme.colors.foreground, 0.06) : "transparent",
              })}
            >
              <Text style={{ color: active ? theme.colors.foreground : theme.colors.foregroundMuted, fontSize: FONT.body, fontWeight: active ? "600" : "500" }}>
                {item.label}
              </Text>
              {item.count === null || (item.key === "live" && item.count === 0) ? null : item.key === "live" ? (
                <Pill theme={theme} square label={layout.compact ? `? ${item.count}` : `${item.count} need you`} color={theme.colors.statusWarning} />
              ) : (
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: FONT.meta, fontVariant: ["tabular-nums"] }}>{item.count}</Text>
              )}
            </Pressable>
          );
        })}
      </View>
      <View style={{ flex: 1 }}>
        {tab === "live" ? (
          liveView === "board" ? (
            <LiveBoard props={props} view={liveView} onView={setLiveView} onOpenTab={openTab} />
          ) : (
            <View style={{ flex: 1 }}>
              <View style={{ position: "absolute", top: 10, right: layout.compact ? 10 : 18, zIndex: 1 }}>
                <ViewSwitch theme={theme} view={liveView} onView={setLiveView} />
              </View>
              <LiveScreen {...props} />
            </View>
          )
        ) : tab === "specs" ? (
          <SpecsScreen {...props} onShowBoard={() => setTab("live")} />
        ) : tab === "office" ? (
          <OfficeScreen {...props} onOpenLive={() => setTab("live")} />
        ) : tab === "queue" ? (
          <QueueScreen {...props} onOpenInbox={() => setTab("inbox")} />
        ) : (
          <InboxScreen key={inboxFocus ?? "inbox"} {...props} focusId={inboxFocus} />
        )}
      </View>
    </View>
  );
}
