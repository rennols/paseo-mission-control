import type { PluginClientContext } from "@getpaseo/plugin/client";
import { MissionControlScreen } from "./client/mission-control-screen";
import { QueueSettingsScreen } from "./client/queue-settings-screen";
import { ChatSettingsScreen } from "./client/chat-settings-screen";
import { LayoutSettingsScreen } from "./client/layout-settings-screen";
import { startComposerPills } from "./client/composer-pills";
import { startRowBadges } from "./client/row-badges";
import { SettingsScreen } from "./client/settings-screen";
import { LIVE_SCREEN_ID, MissionControlItem } from "./client/sidebar-item";
import { SummaryCard } from "./client/summary-card";
import { startToolCards } from "./client/tool-cards";
import { SUMMARY_KIND, SUMMARY_VERSION, TurnSummarySchema } from "./shared/chat";
import { layoutSettingsWatch } from "./shared/layout";
import { PLUGIN_NAME } from "./shared/plugin";

// The client only renders and calls RPCs; all state and logic live in the server entry.
export default function contribute(client: PluginClientContext) {
  const removers = [
    client.addScreen({ id: LIVE_SCREEN_ID, title: PLUGIN_NAME, Component: MissionControlScreen }),
    client.addSidebarFooterItem({ id: "mission-control", title: PLUGIN_NAME, Component: MissionControlItem }),
    client.addSettingsScreen({ id: "layout", title: "Layout", icon: "LayoutDashboard", Component: LayoutSettingsScreen }),
    client.addSettingsScreen({ id: "chat", title: "Chat", icon: "MessageSquare", Component: ChatSettingsScreen }),
    startHiddenSettings(client),
    client.addTimelineRenderer({ kind: SUMMARY_KIND, version: SUMMARY_VERSION, schema: TurnSummarySchema, Component: SummaryCard }),
    startComposerPills(client),
    startRowBadges(client),
    startToolCards(client),
  ];
  return () => {
    for (const remove of removers) remove();
  };
}

/**
 * The Watchdog and Queue settings pages show only when the Layout setting "Specs only" is off. They
 * start hidden (the default) and follow the setting the server pushes.
 */
function startHiddenSettings(client: PluginClientContext): () => void {
  let removers: (() => void)[] | null = null;
  const apply = (specsOnly: boolean) => {
    if (specsOnly && removers) {
      for (const remove of removers) remove();
      removers = null;
    } else if (!specsOnly && !removers) {
      removers = [
        client.addSettingsScreen({ id: "watchdog", title: "Watchdog", icon: "Radar", Component: SettingsScreen }),
        client.addSettingsScreen({ id: "queue", title: "Queue", icon: "ListOrdered", Component: QueueSettingsScreen }),
      ];
    }
  };
  const stop = client.subscribe(layoutSettingsWatch, {}, (event) => apply(event.specsOnly));
  return () => {
    stop();
    apply(true);
  };
}
