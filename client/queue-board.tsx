/**
 * Queue tab board: a project rail (grouped under this host, other hosts listed for switching), the
 * All projects view (Needs you strip, one card per project with a strip per plan) and the project
 * view (each plan as a metro map), with a side panel for the selected step or the slots.
 * On a desk the three panes sit side by side; compact layouts stack them and open the step panel
 * as a bottom sheet. Drawings come from ./queue-art.ts and are drawn by Paseo's Icon as inline SVG.
 */
import type { PluginTheme } from "@getpaseo/plugin";
import { useHosts, useRpc } from "@getpaseo/plugin/client";
import { Icon, Modal, ScrollView, useToast } from "@getpaseo/plugin/client/ui";
import { useMemo, useState, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { STATUS_LABEL } from "../shared/live";
import {
  STEP_STATUS_LABEL,
  moveTaskUp,
  removePlan,
  removeTask,
  retryTask,
  skipTask,
  startTaskNow,
  type PlanView,
  type QueueSnapshot,
  type StepStatus,
} from "../shared/queue";
import { OvernightReportCard } from "./overnight-report";
import { Button, FONT, MONO, formatElapsed, tint } from "./parts";
import { METRO, glyphSvg, layoutMetro, metroSvg, ringSvg, stripSvg, type ArtPalette, type MetroStop } from "./queue-art";
import {
  buildBoard,
  isOwnHold,
  itemLabel,
  matchesFilter,
  planFocus,
  planProgress,
  type Board,
  type BoardFilter,
  type BoardItem,
  type BoardProject,
} from "./queue-board-model";

const LEGEND: StepStatus[] = ["held", "running", "ready", "waiting", "blocked", "review", "done"];

export function artPalette(theme: PluginTheme): ArtPalette {
  const c = theme.colors;
  return {
    done: c.statusSuccess,
    review: c.statusWarning,
    held: c.statusDanger,
    blocked: c.foregroundMuted,
    running: c.accent,
    ready: c.accent,
    waiting: c.foregroundMuted,
    line: c.border,
    doneLine: tint(c.statusSuccess, 0.55),
    bg: c.surface1,
    fg: c.foreground,
    muted: c.foregroundMuted,
    select: c.surface2,
    onFill: c.surface0,
  };
}

type ActionResult = { ok: boolean; message: string };

function useAction() {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  async function run(key: string, action: () => Promise<ActionResult>): Promise<boolean> {
    setBusy(key);
    try {
      const result = await action();
      if (result.ok) toast.show(result.message);
      else toast.error(result.message);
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

// ---------------------------------------------------------------------------------------------
// Drawing helpers
// ---------------------------------------------------------------------------------------------

/**
 * Draws an SVG of any shape. Icon draws a square, fitting the SVG in its middle, so a wide drawing
 * gets a square as big as its long side, centred in a box of the drawing's size that crops the rest.
 */
export function SvgBox({ svg, width, height, color }: { svg: string; width: number; height: number; color: string }) {
  const side = Math.max(width, height);
  return (
    <View style={{ width, height, overflow: "hidden" }} pointerEvents="none">
      <View style={{ position: "absolute", left: (width - side) / 2, top: (height - side) / 2, width: side, height: side }}>
        <Icon icon={{ svg }} size={side} color={color} />
      </View>
    </View>
  );
}

function Glyph({ theme, palette, status, size = 18 }: { theme: PluginTheme; palette: ArtPalette; status: StepStatus; size?: number }) {
  return <SvgBox svg={glyphSvg(palette, status, size)} width={size} height={size} color={theme.colors.foreground} />;
}

function Ring({ theme, palette, done, total, size = 34 }: { theme: PluginTheme; palette: ArtPalette; done: number; total: number; size?: number }) {
  return (
    <View accessible accessibilityLabel={`${done} of ${total} done`}>
      <SvgBox svg={ringSvg(palette, done, total, size)} width={size} height={size} color={theme.colors.foreground} />
    </View>
  );
}

function Strip({ theme, palette, statuses }: { theme: PluginTheme; palette: ArtPalette; statuses: StepStatus[] }) {
  const strip = stripSvg(palette, statuses, 7, 21);
  return <SvgBox svg={strip.svg} width={strip.width} height={strip.height} color={theme.colors.foreground} />;
}

export function Avatar({ theme, name, size = 26 }: { theme: PluginTheme; name: string; size?: number }) {
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size * 0.27,
        backgroundColor: theme.colors.surface2,
        borderWidth: 1,
        borderColor: theme.colors.border,
        alignItems: "center",
        justifyContent: "center",
      }}
      accessibilityElementsHidden
      importantForAccessibility="no"
    >
      <Text style={{ color: theme.colors.foreground, fontSize: size * 0.46, fontWeight: "800" }}>{(name.trim()[0] ?? "?").toUpperCase()}</Text>
    </View>
  );
}

/** A count chip with a status shape: ◆ 1. Tinted with the status colour, never colour alone. */
function CountChip({ theme, palette, status, count, label }: { theme: PluginTheme; palette: ArtPalette; status: StepStatus; count: number | string; label?: string }) {
  return (
    <View
      accessible
      accessibilityLabel={label ?? `${count} ${STEP_STATUS_LABEL[status].toLowerCase()}`}
      style={{ flexDirection: "row", alignItems: "center", gap: 5, height: 24, paddingLeft: 5, paddingRight: 8, borderRadius: 999, backgroundColor: tint(palette[status], 0.14) }}
    >
      <Glyph theme={theme} palette={palette} status={status} size={14} />
      <Text style={{ color: theme.colors.foreground, fontSize: FONT.meta, fontWeight: "600" }}>{count}</Text>
    </View>
  );
}

function ProjectBadges({ theme, palette, project }: { theme: PluginTheme; palette: ArtPalette; project: BoardProject }) {
  const held = [...project.plans.flatMap((view) => view.steps.map((step) => ({ status: step.status, queued: step.task.state === "queued" }))), ...project.tasks.map((item) => ({ status: item.status, queued: item.task.state === "queued" }))].filter(
    (entry) => entry.status === "held" && !entry.queued,
  ).length;
  return (
    <View style={{ flexDirection: "row", gap: 4 }}>
      {held > 0 ? <CountChip theme={theme} palette={palette} status="held" count={held} label={`${held} need you`} /> : null}
      {project.counts.running > 0 ? <CountChip theme={theme} palette={palette} status="running" count={project.counts.running} /> : null}
    </View>
  );
}

function SlotMeter({ theme, busy, limit }: { theme: PluginTheme; busy: number; limit: number }) {
  return (
    <View style={{ flexDirection: "row", gap: 3 }} accessible accessibilityLabel={`${busy} of ${limit} slots busy`}>
      {Array.from({ length: Math.max(limit, busy) }, (_, index) => (
        <View
          key={index}
          style={{
            width: 14,
            height: 7,
            borderRadius: 3,
            backgroundColor: index < busy ? theme.colors.accent : "transparent",
            borderWidth: index < busy ? 0 : 1,
            borderStyle: "dashed",
            borderColor: theme.colors.foregroundMuted,
          }}
        />
      ))}
    </View>
  );
}

function Legend({ theme, palette }: { theme: PluginTheme; palette: ArtPalette }) {
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: 12, rowGap: 4 }} accessibilityLabel="What the shapes mean">
      {LEGEND.map((status) => (
        <View key={status} style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
          <Glyph theme={theme} palette={palette} status={status} size={13} />
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: FONT.meta }}>{STEP_STATUS_LABEL[status]}</Text>
        </View>
      ))}
    </View>
  );
}

export function Caps({ theme, children }: { theme: PluginTheme; children: ReactNode }) {
  return <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontWeight: "700", letterSpacing: 0.6 }}>{children}</Text>;
}

// ---------------------------------------------------------------------------------------------
// Rail
// ---------------------------------------------------------------------------------------------

export type BoardView = { kind: "all" } | { kind: "project"; key: string };

function RailRow({ theme, active, onPress, label, children, accessibilityLabel }: { theme: PluginTheme; active: boolean; onPress: () => void; label: string; children: ReactNode; accessibilityLabel?: string }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      accessibilityLabel={accessibilityLabel ?? label}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        paddingHorizontal: 8,
        paddingVertical: 7,
        borderRadius: 9,
        backgroundColor: active ? theme.colors.surface2 : pressed ? tint(theme.colors.foreground, 0.06) : "transparent",
      })}
    >
      {children}
    </Pressable>
  );
}

function Rail({
  theme,
  palette,
  snapshot,
  board,
  view,
  onView,
  hostId,
  onAdd,
}: {
  theme: PluginTheme;
  palette: ArtPalette;
  snapshot: QueueSnapshot;
  board: Board;
  view: BoardView;
  onView: (view: BoardView) => void;
  hostId: string;
  onAdd: (what: "task" | "plan") => void;
}) {
  const hosts = useHosts();
  const others = hosts.filter((host) => host.serverId !== hostId);
  const sub = { color: theme.colors.foregroundMuted, fontSize: FONT.meta };
  return (
    <View style={{ width: 250, borderRightWidth: 1, borderRightColor: theme.colors.border, backgroundColor: theme.colors.surface1, padding: 12, gap: 4 }}>
      <View style={{ flexDirection: "row", gap: 6, paddingBottom: 10 }}>
        <Button theme={theme} primary label="＋ Task" onPress={() => onAdd("task")} accessibilityLabel="Add a task" />
        <Button theme={theme} label="＋ Plan" onPress={() => onAdd("plan")} accessibilityLabel="Queue a plan from a folder of spec files" />
      </View>
      <RailRow theme={theme} active={view.kind === "all"} onPress={() => onView({ kind: "all" })} label="All projects">
        <View style={{ width: 26, height: 26, borderRadius: 7, backgroundColor: theme.colors.foreground, alignItems: "center", justifyContent: "center" }}>
          <Text style={{ color: theme.colors.surface0, fontWeight: "800", fontSize: 13 }}>∗</Text>
        </View>
        <Text style={{ color: theme.colors.foreground, fontSize: FONT.row, fontWeight: "600", flex: 1 }}>All projects</Text>
        {board.needsYou.length > 0 ? <CountChip theme={theme} palette={palette} status="held" count={board.needsYou.length} label={`${board.needsYou.length} need you`} /> : null}
      </RailRow>

      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 8, paddingTop: 14, paddingBottom: 6 }}>
        <Caps theme={theme}>{snapshot.hostLabel.toUpperCase()} · THIS HOST</Caps>
        <SlotMeter theme={theme} busy={snapshot.holders.length} limit={snapshot.slotLimit} />
      </View>
      {board.projects.length === 0 ? <Text style={[sub, { paddingHorizontal: 8 }]}>No queued work yet.</Text> : null}
      {board.projects.map((project) => {
        const active = view.kind === "project" && view.key === project.key;
        return (
          <RailRow key={project.key} theme={theme} active={active} onPress={() => onView({ kind: "project", key: project.key })} label={project.name}>
            <Avatar theme={theme} name={project.name} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={{ color: theme.colors.foreground, fontSize: FONT.row, fontWeight: "600" }} numberOfLines={1}>
                {project.name}
              </Text>
              <Text style={sub} numberOfLines={1}>
                {project.plans.length} plan{project.plans.length === 1 ? "" : "s"} · {project.tasks.length} task{project.tasks.length === 1 ? "" : "s"}
              </Text>
            </View>
            <ProjectBadges theme={theme} palette={palette} project={project} />
          </RailRow>
        );
      })}

      {others.length > 0 ? (
        <>
          <View style={{ paddingHorizontal: 8, paddingTop: 14, paddingBottom: 6 }}>
            <Caps theme={theme}>OTHER HOSTS</Caps>
          </View>
          {others.map((host) => (
            <View key={host.serverId} style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 8, paddingVertical: 6 }} accessible accessibilityLabel={`${host.label}, ${host.status}. Switch host to manage its queue.`}>
              <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: host.status === "online" ? theme.colors.statusSuccess : theme.colors.foregroundMuted }} />
              <View style={{ flex: 1 }}>
                <Text style={{ color: theme.colors.foreground, fontSize: FONT.body, fontWeight: "600" }} numberOfLines={1}>
                  {host.label}
                </Text>
                <Text style={sub} numberOfLines={1}>
                  {host.status === "online" ? "Switch host to manage" : host.status}
                </Text>
              </View>
            </View>
          ))}
        </>
      ) : null}

      <View style={{ marginTop: "auto", paddingTop: 16, paddingHorizontal: 4 }}>
        <Legend theme={theme} palette={palette} />
      </View>
    </View>
  );
}

/** Compact layouts: the rail as a row of chips. */
function RailChips({ theme, palette, board, view, onView }: { theme: PluginTheme; palette: ArtPalette; board: Board; view: BoardView; onView: (view: BoardView) => void }) {
  const chip = (key: string, active: boolean, label: string, onPress: () => void, trailing?: ReactNode) => (
    <Pressable
      key={key}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      accessibilityLabel={label}
      onPress={onPress}
      style={{ flexDirection: "row", alignItems: "center", gap: 6, height: 32, paddingHorizontal: 12, borderRadius: 999, backgroundColor: active ? theme.colors.foreground : theme.colors.surface2 }}
    >
      <Text style={{ color: active ? theme.colors.surface0 : theme.colors.foreground, fontSize: FONT.body, fontWeight: "600" }}>{label}</Text>
      {trailing}
    </Pressable>
  );
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
      {chip("all", view.kind === "all", "All", () => onView({ kind: "all" }), board.needsYou.length > 0 ? <Glyph theme={theme} palette={palette} status="held" size={14} /> : undefined)}
      {board.projects.map((project) => chip(project.key, view.kind === "project" && view.key === project.key, project.name, () => onView({ kind: "project", key: project.key })))}
    </ScrollView>
  );
}

// ---------------------------------------------------------------------------------------------
// Actions on one step or task
// ---------------------------------------------------------------------------------------------

function ItemActions({ theme, item, onOpenChat, compact = false }: { theme: PluginTheme; item: BoardItem; onOpenChat: ((agentId: string) => void) | null; compact?: boolean }) {
  const start = useRpc(startTaskNow);
  const remove = useRpc(removeTask);
  const retry = useRpc(retryTask);
  const skip = useRpc(skipTask);
  const up = useRpc(moveTaskUp);
  const { busy, run } = useAction();
  const { task } = item;
  const label = itemLabel(task);
  const own = isOwnHold(item);
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
      {own ? (
        <Button theme={theme} primary label="Retry" busy={busy === "retry"} onPress={() => void run("retry", () => retry({ taskId: task.id }))} accessibilityLabel={`Retry ${label} in a new worktree`} />
      ) : null}
      {own && item.plan ? (
        <Button theme={theme} label="Mark done" busy={busy === "skip"} onPress={() => void run("skip", () => skip({ taskId: task.id }))} accessibilityLabel={`Mark ${label} done so the steps after it can start`} />
      ) : null}
      {item.status === "ready" || (task.state === "queued" && !item.plan) ? (
        <Button theme={theme} label="Start now" busy={busy === "start"} onPress={() => void run("start", () => start({ taskId: task.id }))} accessibilityLabel={`Start ${label} now`} />
      ) : null}
      {task.state === "queued" && !item.plan ? (
        <Button theme={theme} label="Move up" busy={busy === "up"} onPress={() => void run("up", () => up({ taskId: task.id }))} accessibilityLabel={`Move ${label} up the queue`} />
      ) : null}
      {task.agentId && onOpenChat ? <Button theme={theme} label={compact ? "Chat" : "Open chat"} onPress={() => onOpenChat(task.agentId as string)} accessibilityLabel={`Open chat for ${label}`} /> : null}
      {task.state === "queued" ? (
        <Button theme={theme} danger label="Remove" busy={busy === "remove"} onPress={() => void run("remove", () => remove({ taskId: task.id }))} accessibilityLabel={`Remove ${label}`} />
      ) : null}
      {!item.plan && (task.state === "finished" || task.state === "failed" || task.state === "stopped") ? (
        <Button theme={theme} label="Clear" busy={busy === "remove"} onPress={() => void run("remove", () => remove({ taskId: task.id }))} accessibilityLabel={`Clear ${label} from the list`} />
      ) : null}
    </View>
  );
}

// ---------------------------------------------------------------------------------------------
// Needs you strip
// ---------------------------------------------------------------------------------------------

function NeedsYouCard({ theme, palette, item, onSelect, onOpenChat }: { theme: PluginTheme; palette: ArtPalette; item: BoardItem; onSelect: () => void; onOpenChat: ((agentId: string) => void) | null }) {
  const { task } = item;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 14, flexWrap: "wrap", padding: 14, borderRadius: 12, borderWidth: 1, borderColor: tint(palette.held, 0.5), backgroundColor: theme.colors.surface1 }}>
      <Pressable accessibilityRole="button" accessibilityLabel={`${itemLabel(task)}, needs you. Show details`} onPress={onSelect} style={{ flexDirection: "row", alignItems: "center", gap: 12, flexGrow: 1, flexShrink: 1, minWidth: 240 }}>
        <Glyph theme={theme} palette={palette} status="held" size={26} />
        <Avatar theme={theme} name={task.projectName} />
        <View style={{ flexShrink: 1, gap: 4 }}>
          <Text style={{ color: theme.colors.foreground, fontSize: FONT.row, fontWeight: "700" }} numberOfLines={1}>
            {itemLabel(task)}
            <Text style={{ color: theme.colors.foregroundMuted, fontWeight: "400", fontSize: FONT.meta }}>
              {"  "}
              {[task.projectName, item.plan?.plan.name].filter(Boolean).join(" · ")}
            </Text>
          </Text>
          <View style={{ flexDirection: "row", gap: 6, flexWrap: "wrap" }}>
            {item.note ? (
              <Text style={{ color: theme.colors.foreground, fontSize: FONT.meta, backgroundColor: theme.colors.surface2, paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999 }} numberOfLines={1}>
                {item.note}
              </Text>
            ) : null}
            {item.blocks > 0 ? <CountChip theme={theme} palette={palette} status="blocked" count={`blocks ${item.blocks}`} label={`blocks ${item.blocks} steps`} /> : null}
          </View>
        </View>
      </Pressable>
      <ItemActions theme={theme} item={item} onOpenChat={onOpenChat} />
    </View>
  );
}

// ---------------------------------------------------------------------------------------------
// All projects
// ---------------------------------------------------------------------------------------------

function PlanRow({ theme, palette, view, onPress }: { theme: PluginTheme; palette: ArtPalette; view: PlanView; onPress: () => void }) {
  const focus = planFocus(view);
  const { done, total } = planProgress(view);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Plan ${view.plan.name}, ${done} of ${total} done${focus ? `, ${itemLabel(focus.task)} ${STEP_STATUS_LABEL[focus.status].toLowerCase()}` : ""}. Open`}
      onPress={onPress}
      style={{ flexDirection: "row", alignItems: "center", gap: 14, paddingVertical: 8, borderTopWidth: 1, borderTopColor: theme.colors.border }}
    >
      <Text style={{ width: 110, color: theme.colors.foreground, fontSize: FONT.body, fontWeight: "600" }} numberOfLines={1}>
        {view.plan.name}
      </Text>
      <View style={{ flex: 1, overflow: "hidden" }}>
        <Strip theme={theme} palette={palette} statuses={view.steps.map((step) => step.status)} />
      </View>
      <View style={{ width: 120, flexDirection: "row", alignItems: "center", gap: 6 }}>
        {focus ? (
          <>
            <Glyph theme={theme} palette={palette} status={focus.status} size={14} />
            <Text style={{ color: theme.colors.foreground, fontSize: FONT.meta, fontWeight: "600" }}>{focus.task.step ?? ""}</Text>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: FONT.meta }} numberOfLines={1}>
              {STEP_STATUS_LABEL[focus.status].toLowerCase()}
            </Text>
          </>
        ) : (
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: FONT.meta }}>all done</Text>
        )}
      </View>
      <Ring theme={theme} palette={palette} done={done} total={total} />
    </Pressable>
  );
}

function TaskChips({ theme, palette, items, selectedId, onSelect }: { theme: PluginTheme; palette: ArtPalette; items: BoardItem[]; selectedId: string | null; onSelect: (id: string) => void }) {
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, flex: 1 }}>
      {items.map((item) => (
        <Pressable
          key={item.task.id}
          accessibilityRole="button"
          accessibilityState={{ selected: selectedId === item.task.id }}
          accessibilityLabel={`${item.task.title}, ${STEP_STATUS_LABEL[item.status]}`}
          onPress={() => onSelect(item.task.id)}
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
            minHeight: 30,
            paddingLeft: 7,
            paddingRight: 10,
            borderRadius: 999,
            maxWidth: 320,
            backgroundColor: theme.colors.surface2,
            borderWidth: 1,
            borderColor: selectedId === item.task.id ? theme.colors.foregroundMuted : "transparent",
          }}
        >
          <Glyph theme={theme} palette={palette} status={item.status} size={15} />
          <Text style={{ color: theme.colors.foreground, fontSize: FONT.meta, flexShrink: 1 }} numberOfLines={1}>
            {item.task.title}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

const FILTERS: { key: BoardFilter; label: string; status: StepStatus | null }[] = [
  { key: "all", label: "All", status: null },
  { key: "held", label: "Needs you", status: "held" },
  { key: "running", label: "Running", status: "running" },
  { key: "ready", label: "Up next", status: "ready" },
];

function FilterBar({ theme, palette, value, onChange }: { theme: PluginTheme; palette: ArtPalette; value: BoardFilter; onChange: (filter: BoardFilter) => void }) {
  return (
    <View style={{ flexDirection: "row", backgroundColor: theme.colors.surface2, borderRadius: 9, padding: 3, gap: 2 }} accessibilityRole="tablist">
      {FILTERS.map((filter) => {
        const active = filter.key === value;
        return (
          <Pressable
            key={filter.key}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            accessibilityLabel={`Show ${filter.label.toLowerCase()}`}
            onPress={() => onChange(filter.key)}
            style={{ flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 7, backgroundColor: active ? theme.colors.surface0 : "transparent" }}
          >
            {filter.status ? <Glyph theme={theme} palette={palette} status={filter.status} size={13} /> : null}
            <Text style={{ color: active ? theme.colors.foreground : theme.colors.foregroundMuted, fontSize: FONT.body, fontWeight: "600" }}>{filter.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function card(theme: PluginTheme) {
  return { borderWidth: 1, borderColor: theme.colors.border, borderRadius: 12, backgroundColor: theme.colors.surface1 };
}

function AllProjects({
  theme,
  palette,
  board,
  filter,
  selectedId,
  onView,
  onSelect,
}: {
  theme: PluginTheme;
  palette: ArtPalette;
  board: Board;
  filter: BoardFilter;
  selectedId: string | null;
  onView: (view: BoardView) => void;
  onSelect: (id: string) => void;
}) {
  const shown = board.projects
    .map((project) => ({
      project,
      plans: project.plans.filter((view) => matchesFilter(view.steps.map((step) => (step.status === "held" && step.task.state === "queued" ? "blocked" : step.status)), filter)),
      tasks: project.tasks.filter((item) => filter === "all" || item.status === filter),
    }))
    .filter((entry) => filter === "all" || entry.plans.length > 0 || entry.tasks.length > 0);
  if (shown.length === 0) {
    return (
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: FONT.body, paddingVertical: 8 }}>
        {filter === "all" ? "Nothing queued on this host. Add a task, or queue a plan from a folder of specs." : "Nothing here right now."}
      </Text>
    );
  }
  return (
    <>
      {shown.map(({ project, plans, tasks }) => (
        <View key={project.key} style={{ ...card(theme), paddingHorizontal: 16, paddingBottom: 6 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Open ${project.name}`}
            onPress={() => onView({ kind: "project", key: project.key })}
            style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 10 }}
          >
            <Avatar theme={theme} name={project.name} />
            <Text style={{ color: theme.colors.foreground, fontSize: FONT.row, fontWeight: "700", flex: 1 }} numberOfLines={1}>
              {project.name}
            </Text>
            <ProjectBadges theme={theme} palette={palette} project={project} />
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 18 }}>›</Text>
          </Pressable>
          {plans.map((view) => (
            <PlanRow key={view.plan.id} theme={theme} palette={palette} view={view} onPress={() => onView({ kind: "project", key: project.key })} />
          ))}
          {tasks.length > 0 ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 14, paddingVertical: 8, borderTopWidth: 1, borderTopColor: theme.colors.border }}>
              <Text style={{ width: 110, color: theme.colors.foregroundMuted, fontSize: FONT.body, fontWeight: "600" }}>Tasks</Text>
              <TaskChips theme={theme} palette={palette} items={tasks} selectedId={selectedId} onSelect={onSelect} />
            </View>
          ) : null}
        </View>
      ))}
    </>
  );
}

// ---------------------------------------------------------------------------------------------
// One project
// ---------------------------------------------------------------------------------------------

function MetroMap({ theme, palette, view, selectedId, onSelect }: { theme: PluginTheme; palette: ArtPalette; view: PlanView; selectedId: string | null; onSelect: (id: string) => void }) {
  const stops: MetroStop[] = view.steps.map((step) => ({
    id: step.task.id,
    label: step.task.step ?? "",
    title: step.task.title,
    status: step.status,
    dependsOn: step.task.dependsOn,
  }));
  // Columns stretch to fill the card, between 112 and 170 px, then the map scrolls sideways.
  const [avail, setAvail] = useState(0);
  const cols = Math.max(1, ...layoutMetro(stops).map((place) => place.col));
  const W = avail > 0 ? Math.max(112, Math.min(170, (avail - 2 * METRO.x0) / cols)) : METRO.W;
  const map = metroSvg(palette, stops, selectedId, { ...METRO, W });
  const byId = new Map(view.steps.map((step) => [step.task.id, step]));
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator contentContainerStyle={{ paddingBottom: 4 }} onLayout={(event) => setAvail(event.nativeEvent.layout.width)}>
      <View style={{ width: map.width, height: map.height }}>
        <SvgBox svg={map.svg} width={map.width} height={map.height} color={theme.colors.foreground} />
        {map.points.map((point) => {
          const step = byId.get(point.id);
          if (!step) return null;
          return (
            <Pressable
              key={point.id}
              accessibilityRole="button"
              accessibilityState={{ selected: selectedId === point.id }}
              accessibilityLabel={`${itemLabel(step.task)}, ${STEP_STATUS_LABEL[step.status]}${step.note ? `. ${step.note}` : ""}`}
              onPress={() => onSelect(point.id)}
              style={{ position: "absolute", left: point.x - 60, top: point.y - 22, width: 120, height: 76, borderRadius: 12 }}
            />
          );
        })}
      </View>
    </ScrollView>
  );
}

function PlanPanel({ theme, palette, view, selectedId, onSelect }: { theme: PluginTheme; palette: ArtPalette; view: PlanView; selectedId: string | null; onSelect: (id: string) => void }) {
  const remove = useRpc(removePlan);
  const { busy, run } = useAction();
  const { done, total } = planProgress(view);
  const queued = view.steps.filter((step) => step.task.state === "queued").length;
  const base = view.steps[0]?.task.baseRef;
  return (
    <View style={{ ...card(theme), paddingHorizontal: 18, paddingTop: 14, paddingBottom: 6, gap: 6 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <Ring theme={theme} palette={palette} done={done} total={total} size={38} />
        <View style={{ flex: 1, minWidth: 160 }}>
          <Text style={{ color: theme.colors.foreground, fontSize: FONT.title, fontWeight: "700" }} numberOfLines={1}>
            {view.plan.name}
          </Text>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: FONT.meta }} numberOfLines={1}>
            {[`${view.plan.folder}/`, base ? `off ${base}` : null, "stacked branches"].filter(Boolean).join(" · ")}
          </Text>
        </View>
        {queued > 0 ? (
          <Button theme={theme} danger label={`Remove ${queued} queued`} busy={busy === "plan"} onPress={() => void run("plan", () => remove({ planId: view.plan.id }))} accessibilityLabel={`Remove the ${queued} queued steps of ${view.plan.name}`} />
        ) : null}
      </View>
      <MetroMap theme={theme} palette={palette} view={view} selectedId={selectedId} onSelect={onSelect} />
    </View>
  );
}

function ProjectPage({
  theme,
  palette,
  project,
  selectedId,
  onSelect,
}: {
  theme: PluginTheme;
  palette: ArtPalette;
  project: BoardProject;
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const remove = useRpc(removeTask);
  const toast = useToast();
  const [clearing, setClearing] = useState(false);
  const finished = project.tasks.filter((item) => item.task.state === "finished");
  async function clearFinished(): Promise<void> {
    setClearing(true);
    let cleared = 0;
    try {
      for (const item of finished) if ((await remove({ taskId: item.task.id })).ok) cleared += 1;
      toast.show(`Cleared ${cleared} finished task${cleared === 1 ? "" : "s"}.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setClearing(false);
    }
  }
  return (
    <>
      {project.plans.map((view) => (
        <PlanPanel key={view.plan.id} theme={theme} palette={palette} view={view} selectedId={selectedId} onSelect={onSelect} />
      ))}
      {project.tasks.length > 0 ? (
        <View style={{ ...card(theme), padding: 14, flexDirection: "row", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
          <Text style={{ color: theme.colors.foreground, fontSize: FONT.title, fontWeight: "700", width: 90 }}>Tasks</Text>
          <TaskChips theme={theme} palette={palette} items={project.tasks} selectedId={selectedId} onSelect={onSelect} />
          {finished.length > 1 ? <Button theme={theme} label={`Clear ${finished.length} finished`} busy={clearing} onPress={() => void clearFinished()} /> : null}
        </View>
      ) : null}
    </>
  );
}

// ---------------------------------------------------------------------------------------------
// Side panel: the selected step, or the slots
// ---------------------------------------------------------------------------------------------

function MiniStop({ theme, palette, board, id, onSelect, strong = false }: { theme: PluginTheme; palette: ArtPalette; board: Board; id: string; onSelect: (id: string) => void; strong?: boolean }) {
  const item = board.items.get(id);
  if (!item) return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${itemLabel(item.task)}, ${STEP_STATUS_LABEL[item.status]}`}
      onPress={() => onSelect(id)}
      style={{ flexDirection: "row", alignItems: "center", gap: 5, paddingVertical: 2 }}
    >
      <Glyph theme={theme} palette={palette} status={item.status} size={15} />
      <Text style={{ color: theme.colors.foreground, fontSize: FONT.meta, fontWeight: strong ? "700" : "500" }}>{item.task.step ?? item.task.title}</Text>
    </Pressable>
  );
}

function KeyValue({ theme, label, children }: { theme: PluginTheme; label: string; children: ReactNode }) {
  return (
    <View style={{ flexDirection: "row", gap: 10, alignItems: "flex-start" }}>
      <Text style={{ width: 84, color: theme.colors.foregroundMuted, fontSize: FONT.body }}>{label}</Text>
      <View style={{ flex: 1, flexDirection: "row", flexWrap: "wrap", gap: 6, alignItems: "center" }}>{children}</View>
    </View>
  );
}

export function StepDetail({
  theme,
  palette,
  board,
  item,
  now,
  onSelect,
  onOpenChat,
  onClose,
}: {
  theme: PluginTheme;
  palette: ArtPalette;
  board: Board;
  item: BoardItem;
  now: number;
  onSelect: (id: string) => void;
  onOpenChat: ((agentId: string) => void) | null;
  onClose: (() => void) | null;
}) {
  const { task } = item;
  const value = { color: theme.colors.foreground, fontSize: FONT.body };
  const when = task.finishedAt
    ? `${task.state === "finished" ? "finished" : "stopped"} ${formatElapsed(now - task.finishedAt)} ago`
    : task.startedAt
      ? `for ${formatElapsed(now - task.startedAt)}`
      : `queued ${formatElapsed(now - task.createdAt)} ago`;
  const after = board.dependents.get(task.id) ?? [];
  return (
    <View style={{ gap: 14 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <Glyph theme={theme} palette={palette} status={item.status} size={30} />
        <View style={{ flex: 1 }}>
          <Text style={{ color: theme.colors.foreground, fontSize: 17, fontWeight: "700" }} numberOfLines={2}>
            {itemLabel(task)}
          </Text>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: FONT.meta }}>
            {STEP_STATUS_LABEL[item.status]} · {when}
          </Text>
        </View>
        {onClose ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Close details" onPress={onClose} hitSlop={8} style={{ padding: 4 }}>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 18 }}>×</Text>
          </Pressable>
        ) : null}
      </View>
      <ItemActions theme={theme} item={item} onOpenChat={onOpenChat} compact />
      {item.plan && (task.dependsOn.length > 0 || after.length > 0) ? (
        <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 6, padding: 10, borderRadius: 10, borderWidth: 1, borderColor: theme.colors.border }} accessibilityLabel="Where it sits in the plan">
          {task.dependsOn.map((id) => (
            <MiniStop key={id} theme={theme} palette={palette} board={board} id={id} onSelect={onSelect} />
          ))}
          {task.dependsOn.length > 0 ? <Text style={{ color: theme.colors.foregroundMuted }}>›</Text> : null}
          <MiniStop theme={theme} palette={palette} board={board} id={task.id} onSelect={onSelect} strong />
          {after.length > 0 ? <Text style={{ color: theme.colors.foregroundMuted }}>›</Text> : null}
          {after.map((id) => (
            <MiniStop key={id} theme={theme} palette={palette} board={board} id={id} onSelect={onSelect} />
          ))}
        </View>
      ) : null}
      <View style={{ gap: 8 }}>
        {item.note ? (
          <KeyValue theme={theme} label="Why">
            <Text style={value}>{item.note}</Text>
          </KeyValue>
        ) : null}
        {item.note !== task.outcome && task.outcome ? (
          <KeyValue theme={theme} label="Outcome">
            <Text style={value}>{task.outcome}</Text>
          </KeyValue>
        ) : null}
        {item.blocks > 0 ? (
          <KeyValue theme={theme} label="Blocks">
            <Text style={value}>
              {item.blocks} step{item.blocks === 1 ? "" : "s"}
            </Text>
          </KeyValue>
        ) : null}
        {task.branch ? (
          <KeyValue theme={theme} label="Branch">
            <Text style={[value, { fontFamily: MONO, fontSize: FONT.meta }]}>{task.branch}</Text>
          </KeyValue>
        ) : null}
        {task.baseRef ? (
          <KeyValue theme={theme} label="Branches off">
            <Text style={[value, { fontFamily: MONO, fontSize: FONT.meta }]}>{task.baseRef}</Text>
          </KeyValue>
        ) : null}
        {task.specPath ? (
          <KeyValue theme={theme} label="Spec">
            <Text style={[value, { fontFamily: MONO, fontSize: FONT.meta }]}>{task.specPath}</Text>
          </KeyValue>
        ) : null}
        <KeyValue theme={theme} label="Project">
          <Text style={value}>{task.projectName}</Text>
        </KeyValue>
        <KeyValue theme={theme} label="Agent">
          <Text style={value}>{task.profileLabel}</Text>
        </KeyValue>
      </View>
    </View>
  );
}

function SlotsPanel({ theme, palette, snapshot, board, onSelect }: { theme: PluginTheme; palette: ArtPalette; snapshot: QueueSnapshot; board: Board; onSelect: (id: string) => void }) {
  const free = Math.max(0, snapshot.slotLimit - snapshot.holders.length);
  const now = snapshot.generatedAt;
  const next = snapshot.readyOrder.map((id) => board.items.get(id)).filter((item): item is BoardItem => item !== undefined);
  const row = { flexDirection: "row" as const, alignItems: "center" as const, gap: 10, minHeight: 30 };
  return (
    <View style={{ gap: 10 }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
        <Text style={{ color: theme.colors.foreground, fontSize: FONT.title, fontWeight: "700" }}>Slots on {snapshot.hostLabel}</Text>
        <SlotMeter theme={theme} busy={snapshot.holders.length} limit={snapshot.slotLimit} />
      </View>
      {snapshot.holders.map((holder) => {
        const item = holder.taskId ? board.items.get(holder.taskId) : undefined;
        const status: StepStatus = holder.status === "working" ? "running" : holder.status === "stuck" || holder.status === "error" || holder.status === "waiting" ? "held" : "running";
        const body = (
          <>
            <Glyph theme={theme} palette={palette} status={status} size={18} />
            {item ? <Avatar theme={theme} name={item.task.projectName} size={20} /> : null}
            <Text style={{ color: theme.colors.foreground, fontSize: FONT.body, flex: 1 }} numberOfLines={1}>
              {item ? itemLabel(item.task) : holder.title}
            </Text>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: FONT.meta }}>
              {item?.task.startedAt ? formatElapsed(now - item.task.startedAt) : STATUS_LABEL[holder.status]}
            </Text>
          </>
        );
        return item ? (
          <Pressable key={holder.agentId} accessibilityRole="button" accessibilityLabel={`${itemLabel(item.task)}, ${STATUS_LABEL[holder.status]}`} onPress={() => onSelect(item.task.id)} style={row}>
            {body}
          </Pressable>
        ) : (
          <View key={holder.agentId} style={row} accessible accessibilityLabel={`${holder.title}, ${STATUS_LABEL[holder.status]}`}>
            {body}
          </View>
        );
      })}
      {Array.from({ length: free }, (_, index) => (
        <View key={`free-${index}`} style={[row, { opacity: 0.7 }]}>
          <View style={{ width: 18, height: 18, borderRadius: 9, borderWidth: 1, borderStyle: "dashed", borderColor: theme.colors.foregroundMuted }} />
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: FONT.body }}>Free slot</Text>
        </View>
      ))}
      <Text style={{ color: theme.colors.foreground, fontSize: FONT.title, fontWeight: "700", marginTop: 10 }}>Up next</Text>
      {next.length === 0 ? <Text style={{ color: theme.colors.foregroundMuted, fontSize: FONT.body }}>Nothing ready to start.</Text> : null}
      {next.slice(0, 8).map((item, index) => (
        <Pressable key={item.task.id} accessibilityRole="button" accessibilityLabel={`${index + 1}, ${itemLabel(item.task)}`} onPress={() => onSelect(item.task.id)} style={row}>
          <Text style={{ width: 14, color: theme.colors.foregroundMuted, fontSize: FONT.meta }}>{index + 1}</Text>
          <Glyph theme={theme} palette={palette} status="ready" size={18} />
          <Avatar theme={theme} name={item.task.projectName} size={20} />
          <Text style={{ color: theme.colors.foreground, fontSize: FONT.body, flex: 1 }} numberOfLines={1}>
            {itemLabel(item.task)}
          </Text>
        </Pressable>
      ))}
      {next.length > 0 ? <Text style={{ color: theme.colors.foregroundMuted, fontSize: FONT.meta }}>{free > 0 ? "Starting now." : "Starts when a slot frees."}</Text> : null}
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: FONT.meta, lineHeight: 17, marginTop: 8 }}>
        Working, waiting and stuck agents hold a slot. A queue run that changes no files for {snapshot.unattendedStopMinutes} min is stopped to free its slot.
      </Text>
      {!snapshot.dispatcherReady ? (
        <Text style={{ color: theme.colors.foreground, fontSize: FONT.meta }}>⏳ Starting up: queued work starts once Mission Control has connected to Paseo on this host.</Text>
      ) : null}
    </View>
  );
}

// ---------------------------------------------------------------------------------------------
// The board
// ---------------------------------------------------------------------------------------------

export function QueueBoard({
  theme,
  compact,
  snapshot,
  hostId,
  onOpenChat,
  onOpenInbox,
  onAdd,
  form,
}: {
  theme: PluginTheme;
  compact: boolean;
  snapshot: QueueSnapshot;
  hostId: string;
  onOpenChat: ((agentId: string) => void) | null;
  onOpenInbox: (() => void) | null;
  onAdd: (what: "task" | "plan") => void;
  /** The Add task or Queue a plan form, shown in place of the main view while open. */
  form: ReactNode;
}) {
  const palette = useMemo(() => artPalette(theme), [theme]);
  const board = useMemo(() => buildBoard(snapshot), [snapshot]);
  const [view, setView] = useState<BoardView>({ kind: "all" });
  const [filter, setFilter] = useState<BoardFilter>("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const project = view.kind === "project" ? board.projects.find((candidate) => candidate.key === view.key) : undefined;
  const current: BoardView = view.kind === "project" && !project ? { kind: "all" } : view;
  const selected = selectedId ? board.items.get(selectedId) : undefined;
  const select = (id: string) => setSelectedId((was) => (was === id ? null : id));
  const go = (next: BoardView) => {
    setView(next);
    setSelectedId(null);
  };
  const pad = compact ? 12 : 24;

  const header =
    current.kind === "project" && project ? (
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <Avatar theme={theme} name={project.name} size={34} />
        <View style={{ flex: 1, minWidth: 140 }}>
          <Text style={{ color: theme.colors.foreground, fontSize: 20, fontWeight: "700" }} numberOfLines={1}>
            {project.name}
          </Text>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: FONT.meta }}>
            {snapshot.hostLabel} · {project.plans.length} plan{project.plans.length === 1 ? "" : "s"} · {project.tasks.length} task{project.tasks.length === 1 ? "" : "s"}
          </Text>
        </View>
        <ProjectBadges theme={theme} palette={palette} project={project} />
        {compact ? null : (
          <>
            <Button theme={theme} label="＋ Plan" onPress={() => onAdd("plan")} accessibilityLabel="Queue a plan from a folder of spec files" />
            <Button theme={theme} label="＋ Task" onPress={() => onAdd("task")} accessibilityLabel="Add a task" />
          </>
        )}
      </View>
    ) : (
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <Text style={{ color: theme.colors.foreground, fontSize: 20, fontWeight: "700", flex: 1 }}>All projects</Text>
        <FilterBar theme={theme} palette={palette} value={filter} onChange={setFilter} />
      </View>
    );

  const main = (
    <>
      {compact ? (
        <>
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Button theme={theme} primary label="＋ Task" onPress={() => onAdd("task")} accessibilityLabel="Add a task" />
            <Button theme={theme} label="＋ Plan" onPress={() => onAdd("plan")} accessibilityLabel="Queue a plan from a folder of spec files" />
          </View>
          <RailChips theme={theme} palette={palette} board={board} view={current} onView={go} />
        </>
      ) : null}
      {form ?? (
        <>
          {header}
          {snapshot.catalogError ? (
            <Text style={{ color: theme.colors.statusDanger, fontSize: FONT.meta }} accessibilityRole="alert">
              ⚠ {snapshot.catalogError}
            </Text>
          ) : null}
          {current.kind === "all" ? (
            <>
              {(filter === "all" || filter === "held") &&
                board.needsYou.map((item) => <NeedsYouCard key={item.task.id} theme={theme} palette={palette} item={item} onSelect={() => select(item.task.id)} onOpenChat={onOpenChat} />)}
              <AllProjects theme={theme} palette={palette} board={board} filter={filter} selectedId={selectedId} onView={go} onSelect={select} />
              <OvernightReportCard theme={theme} onOpenChat={onOpenChat} onOpenInbox={onOpenInbox} />
            </>
          ) : project ? (
            <ProjectPage theme={theme} palette={palette} project={project} selectedId={selectedId} onSelect={select} />
          ) : null}
          {compact ? (
            <View style={{ ...card(theme), padding: 14 }}>
              <SlotsPanel theme={theme} palette={palette} snapshot={snapshot} board={board} onSelect={select} />
            </View>
          ) : null}
          {compact ? <Legend theme={theme} palette={palette} /> : null}
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: FONT.meta }}>The queue is per host. Switch host to manage another host's queue.</Text>
        </>
      )}
    </>
  );

  if (compact) {
    return (
      <>
        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: pad, gap: 14 }}>
          {main}
        </ScrollView>
        <Modal title={selected ? itemLabel(selected.task) : "Step"} open={selected !== undefined} onOpenChange={(open) => (open ? null : setSelectedId(null))}>
          <Modal.Content>
            {selected ? <StepDetail theme={theme} palette={palette} board={board} item={selected} now={snapshot.generatedAt} onSelect={select} onOpenChat={onOpenChat} onClose={null} /> : null}
          </Modal.Content>
        </Modal>
      </>
    );
  }

  return (
    <View style={{ flex: 1, flexDirection: "row" }}>
      <Rail theme={theme} palette={palette} snapshot={snapshot} board={board} view={current} onView={go} hostId={hostId} onAdd={onAdd} />
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: pad, gap: 16 }}>
        {main}
      </ScrollView>
      <ScrollView style={{ width: 320, flexGrow: 0, borderLeftWidth: 1, borderLeftColor: theme.colors.border, backgroundColor: theme.colors.surface1 }} contentContainerStyle={{ padding: 18 }}>
        {selected ? (
          <StepDetail theme={theme} palette={palette} board={board} item={selected} now={snapshot.generatedAt} onSelect={select} onOpenChat={onOpenChat} onClose={() => setSelectedId(null)} />
        ) : (
          <SlotsPanel theme={theme} palette={palette} snapshot={snapshot} board={board} onSelect={select} />
        )}
      </ScrollView>
    </View>
  );
}
