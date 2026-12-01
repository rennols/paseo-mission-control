/**
 * Mission Control, Live tab as a board: every task in one of six columns that follow its life,
 * Queued → Working → Needs you → Review → Pull request → Done today. Each card has a title, its
 * project, one fact, and one picture of where it stands (activity bars, a file map, a CI → review
 * track). Needs you cards end in a decision bar. Approvals only ever happen on a click.
 *
 * Renders the three snapshots the server already pushes (live.watch, queue.watch, inbox.watch);
 * sorting is in ./board-model.ts. On a phone it shows one column at a time.
 */
import type { PluginTheme } from "@getpaseo/plugin";
import { useAgent, useRpc, useSubscription, type PluginScreenProps } from "@getpaseo/plugin/client";
import { ExternalLink, ScrollView, useToast } from "@getpaseo/plugin/client/ui";
import { useMemo, useState, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { dismissNeed, liveWatch, respondPermission, type ActionResult, type LiveSnapshot } from "../shared/live";
import { inboxWatch, queueWatch, retryTask, skipTask, type InboxSnapshot, type QueueSnapshot, type StepStatus } from "../shared/queue";
import { COLUMNS, buildBoard, count, filterBoard, needLine, projectSlot, type Bar, type Board, type BoardCard, type ColumnKey, type DoneRow, type NeedCard, type PrCard, type QueuedCard, type ReviewCard, type WorkingCard } from "./board-model";
import type { LineIconName } from "./line-icons";
import { FONT, LineIcon, MONO, ScreenState, formatElapsed, tint } from "./parts";
import { glyphSvg } from "./queue-art";
import { artPalette, SvgBox } from "./queue-board";
import { checkSvg } from "./review-art";
import { reviewPalette } from "./review-parts";
import { presentRequest, relativeToCwd } from "./ui-format";

export type BoardTarget = { tab: "queue" } | { tab: "inbox"; itemId: string };

interface Ctx {
  theme: PluginTheme;
  now: number;
  openChat: ((serverId: string, agentId: string) => void) | null;
  openTab: (target: BoardTarget) => void;
  projectColor: (name: string) => string;
}

/** Column shapes: the Queue board's status shapes, so the two tabs speak the same language. */
const COLUMN_SHAPE: Record<Exclude<ColumnKey, "pr">, StepStatus> = {
  queued: "waiting",
  working: "running",
  needs: "held",
  review: "review",
  done: "done",
};

function ColumnShape({ theme, column, size = 15 }: { theme: PluginTheme; column: ColumnKey; size?: number }) {
  if (column === "pr") return <LineIcon name="git-pull-request" size={size - 1} color={theme.colors.accent} />;
  return <SvgBox svg={glyphSvg(artPalette(theme), COLUMN_SHAPE[column], size)} width={size} height={size} color={theme.colors.foreground} />;
}

function Check({ theme, state, size = 14 }: { theme: PluginTheme; state: "pass" | "fail" | "none"; size?: number }) {
  return <SvgBox svg={checkSvg(reviewPalette(theme), state, size)} width={size} height={size} color={theme.colors.foreground} />;
}

function useRun() {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  async function run(key: string, action: () => Promise<ActionResult>): Promise<void> {
    setBusy(key);
    try {
      const result = await action();
      if (!result.ok) toast.error(result.message);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(null);
    }
  }
  return { busy, run };
}

// ---------------------------------------------------------------------------------------------
// Card pieces
// ---------------------------------------------------------------------------------------------

function CardFrame({ ctx, label, hint, onPress, tone, dashed, children }: { ctx: Ctx; label: string; hint?: string; onPress: (() => void) | null; tone?: "need"; dashed?: boolean; children: ReactNode }) {
  const c = ctx.theme.colors;
  const edge = tone === "need" ? tint(c.statusDanger, 0.55) : c.border;
  return (
    <Pressable
      accessibilityRole={onPress ? "button" : undefined}
      accessibilityLabel={label}
      accessibilityHint={hint}
      disabled={!onPress}
      onPress={onPress ?? undefined}
      style={({ pressed, hovered, focused }: { pressed: boolean; hovered?: boolean; focused?: boolean }) => ({
        borderWidth: 1,
        borderStyle: dashed ? "dashed" : "solid",
        borderColor: hovered || pressed ? (tone === "need" ? c.statusDanger : c.foregroundMuted) : edge,
        borderRadius: 10,
        backgroundColor: dashed ? "transparent" : c.surface0,
        overflow: "hidden",
        outlineStyle: focused ? "solid" : undefined,
        outlineWidth: focused ? 2 : 0,
        outlineColor: c.foreground,
        outlineOffset: 2,
      })}
    >
      {children}
    </Pressable>
  );
}

function Title({ ctx, children }: { ctx: Ctx; children: string }) {
  return (
    <Text numberOfLines={2} style={{ color: ctx.theme.colors.foreground, fontSize: FONT.row, fontWeight: "600", lineHeight: 18 }}>
      {children}
    </Text>
  );
}

/** The project as a thin colour bar and its name (the name is always there: colour is never alone), and one fact on the right. */
function ProjectLine({ ctx, project, fact, factIcon }: { ctx: Ctx; project: string | null; fact?: string | null; factIcon?: LineIconName }) {
  const muted = ctx.theme.colors.foregroundMuted;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6, minHeight: 16 }}>
      {project ? <View style={{ width: 3, height: 11, borderRadius: 2, backgroundColor: ctx.projectColor(project) }} /> : null}
      <Text numberOfLines={1} style={{ color: muted, fontSize: FONT.meta, flexShrink: 1 }}>
        {project ?? "No project"}
      </Text>
      {fact ? (
        <View style={{ marginLeft: "auto", flexDirection: "row", alignItems: "center", gap: 4, flexShrink: 0 }}>
          {factIcon ? <LineIcon name={factIcon} size={11} color={muted} /> : null}
          <Text style={{ color: muted, fontSize: FONT.meta, fontVariant: ["tabular-nums"] }}>{fact}</Text>
        </View>
      ) : null}
    </View>
  );
}

function Body({ children }: { children: ReactNode }) {
  return <View style={{ paddingHorizontal: 12, paddingTop: 11, paddingBottom: 10, gap: 5 }}>{children}</View>;
}

function Strip({ children }: { children: ReactNode }) {
  return <View style={{ paddingHorizontal: 12, paddingBottom: 11, gap: 6 }}>{children}</View>;
}

/** 30 one-minute bars. Green: minutes with edits. Hatched-light: waiting on you. Red: the same error again. */
function ActivityBars({ ctx, bars, description }: { ctx: Ctx; bars: Bar[]; description: string }) {
  const c = ctx.theme.colors;
  const colorOf = (bar: Bar) =>
    bar.kind === "edit" ? c.statusSuccess : bar.kind === "error" ? c.statusDanger : bar.kind === "wait" ? tint(c.statusWarning, 0.28) : bar.kind === "call" ? tint(c.foregroundMuted, 0.75) : c.border;
  return (
    <View accessible accessibilityLabel={description} style={{ flexDirection: "row", alignItems: "flex-end", gap: 2, height: 20 }}>
      {bars.map((bar, index) => (
        <View key={index} style={{ flex: 1, height: bar.kind === "none" ? 2 : Math.max(3, Math.round(bar.height * 20)), borderRadius: 1.5, backgroundColor: colorOf(bar) }} />
      ))}
    </View>
  );
}

function Legend({ ctx, left, right }: { ctx: Ctx; left?: ReactNode; right?: ReactNode }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>{left}</View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>{right}</View>
    </View>
  );
}

function Meta({ ctx, children, color }: { ctx: Ctx; children: ReactNode; color?: string }) {
  return <Text style={{ color: color ?? ctx.theme.colors.foregroundMuted, fontSize: FONT.meta, fontVariant: ["tabular-nums"] }}>{children}</Text>;
}

/** The decision bar on a Needs you card: equal buttons side by side, flush with the card's edges. */
function DecisionBar({ ctx, actions }: { ctx: Ctx; actions: { key: string; label: string; icon?: LineIconName; tone?: "yes" | "no" | "quiet"; busy?: boolean; onPress: () => void }[] }) {
  const c = ctx.theme.colors;
  return (
    <View style={{ flexDirection: "row", borderTopWidth: 1, borderTopColor: c.border }}>
      {actions.map((action, index) => {
        const color = action.tone === "yes" ? c.statusSuccess : action.tone === "no" ? c.statusDanger : action.tone === "quiet" ? c.foregroundMuted : c.foreground;
        return (
          <Pressable
            key={action.key}
            accessibilityRole="button"
            accessibilityLabel={action.label}
            disabled={action.busy}
            onPress={action.onPress}
            style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => ({
              flex: 1,
              minHeight: 38,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: 6,
              borderLeftWidth: index === 0 ? 0 : 1,
              borderLeftColor: c.border,
              backgroundColor: pressed || hovered ? tint(c.foreground, 0.05) : "transparent",
              opacity: action.busy ? 0.5 : 1,
            })}
          >
            {action.icon ? <LineIcon name={action.icon} size={14} color={color} /> : null}
            <Text style={{ color, fontSize: FONT.body, fontWeight: "600" }}>{action.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

// ---------------------------------------------------------------------------------------------
// Cards
// ---------------------------------------------------------------------------------------------

function QueuedView({ ctx, card }: { ctx: Ctx; card: QueuedCard }) {
  const fact = card.after.length > 0 ? `after ${card.after.join(", ")}` : card.place === 1 ? "starts next" : card.place ? `${ordinal(card.place)} in line` : "waiting";
  return (
    <CardFrame ctx={ctx} label={`${card.title}, queued, ${fact}`} hint="Opens the Queue tab" onPress={() => ctx.openTab({ tab: "queue" })}>
      <Body>
        <Title ctx={ctx}>{card.title}</Title>
        <ProjectLine ctx={ctx} project={card.project} fact={fact} factIcon={card.after.length > 0 ? "lock" : undefined} />
      </Body>
    </CardFrame>
  );
}

function WorkingView({ ctx, card }: { ctx: Ctx; card: WorkingCard }) {
  const age = formatElapsed(ctx.now - card.since);
  const open = ctx.openChat && !card.away ? () => ctx.openChat!(card.serverId, card.agentId) : null;
  return (
    <CardFrame ctx={ctx} label={`${card.title}, working for ${age}`} hint={open ? "Opens the agent's chat" : undefined} onPress={open} dashed={card.away !== null}>
      <Body>
        <Title ctx={ctx}>{card.title}</Title>
        <ProjectLine ctx={ctx} project={card.project} fact={card.away ? `on ${card.away}` : card.workers > 0 ? `+${card.workers} worker${card.workers === 1 ? "" : "s"}` : null} />
      </Body>
      <Strip>
        <ActivityBars ctx={ctx} bars={card.bars} description={card.laneDescription} />
        <Legend ctx={ctx} right={<Meta ctx={ctx}>{age}</Meta>} />
      </Strip>
    </CardFrame>
  );
}

const NEED_ICON: Record<NeedCard["item"]["kind"], LineIconName> = {
  permission: "shield",
  question: "message-square",
  stuck: "repeat",
  overtime: "hourglass",
  collision: "arrow-left-right",
  held: "pause",
};

function NeedView({ ctx, card }: { ctx: Ctx; card: NeedCard }) {
  const c = ctx.theme.colors;
  const { busy, run } = useRun();
  const respond = useRpc(respondPermission);
  const dismiss = useRpc(dismissNeed);
  const retry = useRpc(retryTask);
  const skip = useRpc(skipTask);
  const { item } = card;
  const open = ctx.openChat && card.agentId ? () => ctx.openChat!(card.serverId, card.agentId!) : null;
  const age = formatElapsed(ctx.now - item.openedAt);
  const request = item.requests[0] ?? null;
  const cwd = useAgent(card.agentId ?? "", (agent) => agent.cwd);
  const presented = request ? presentRequest(request.title, request.detail) : null;
  const shown = presented ? { title: relativeToCwd(presented.title, cwd), detail: presented.detail ? relativeToCwd(presented.detail, cwd) : null } : null;

  let say: ReactNode = null;
  if (item.kind === "permission" && shown) {
    say = (
      <Text numberOfLines={2} style={{ color: c.foreground, fontSize: FONT.body, lineHeight: 18 }}>
        {shown.title}
        {shown.detail ? (
          <Text style={{ fontFamily: MONO, fontSize: FONT.meta, backgroundColor: c.surface2 }}>{`  ${shown.detail}  `}</Text>
        ) : null}
      </Text>
    );
  } else if (item.kind !== "stuck") {
    say = (
      <Text numberOfLines={3} style={{ color: c.foreground, fontSize: FONT.body, lineHeight: 18 }}>
        {item.title}
      </Text>
    );
  } else {
    say = (
      <Text numberOfLines={2} style={{ color: c.foregroundMuted, fontSize: FONT.meta, lineHeight: 16 }}>
        {item.title}
      </Text>
    );
  }

  const actions =
    item.kind === "permission" && request
      ? [
          { key: "allow", label: "Allow once", tone: "yes" as const, busy: busy === "allow", onPress: () => void run("allow", () => respond({ itemId: item.id, requestId: request.requestId, decision: "allow" })) },
          { key: "deny", label: "Deny", tone: "no" as const, busy: busy === "deny", onPress: () => void run("deny", () => respond({ itemId: item.id, requestId: request.requestId, decision: "deny" })) },
        ]
      : item.kind === "question"
        ? open
          ? [{ key: "answer", label: "Answer in chat", icon: "message-square" as LineIconName, onPress: open }]
          : []
        : item.kind === "held" && card.taskId
          ? [
              { key: "retry", label: "Retry", busy: busy === "retry", onPress: () => void run("retry", () => retry({ taskId: card.taskId! })) },
              { key: "skip", label: "Mark done", tone: "quiet" as const, busy: busy === "skip", onPress: () => void run("skip", () => skip({ taskId: card.taskId! })) },
            ]
          : [
              ...(open ? [{ key: "chat", label: "Open chat", icon: "message-square" as LineIconName, onPress: open }] : []),
              { key: "dismiss", label: "Dismiss", tone: "quiet" as const, busy: busy === "dismiss", onPress: () => void run("dismiss", () => dismiss({ itemId: item.id })) },
            ];

  return (
    <CardFrame ctx={ctx} tone="need" label={`${card.title}: ${needLine(item)}. ${item.title}`} hint={open ? "Opens the agent's chat" : undefined} onPress={open}>
      <Body>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <LineIcon name={NEED_ICON[item.kind]} size={13} color={c.statusDanger} />
          <Text style={{ color: c.statusDanger, fontSize: FONT.meta, fontWeight: "600" }}>{needLine(item)}</Text>
        </View>
        <Title ctx={ctx}>{card.title}</Title>
        <ProjectLine ctx={ctx} project={card.project} fact={age} />
        <View style={{ marginTop: 3 }}>{say}</View>
      </Body>
      {card.bars ? (
        <Strip>
          <ActivityBars ctx={ctx} bars={card.bars} description="Last 30 minutes, with the repeated errors marked" />
        </Strip>
      ) : null}
      {actions.length > 0 ? <DecisionBar ctx={ctx} actions={actions} /> : null}
    </CardFrame>
  );
}

function ReviewView({ ctx, card }: { ctx: Ctx; card: ReviewCard }) {
  const c = ctx.theme.colors;
  const round = card.item.round > 1 ? `round ${card.item.round}` : formatElapsed(ctx.now - card.item.finishedAt);
  return (
    <CardFrame ctx={ctx} label={`${card.title}, ready for review, ${card.checkLine}, ${card.fileCount} files, ${card.added} lines added, ${card.removed} removed`} hint="Opens it in the Review inbox" onPress={() => ctx.openTab({ tab: "inbox", itemId: card.item.id })}>
      <Body>
        <Title ctx={ctx}>{card.title}</Title>
        <ProjectLine ctx={ctx} project={card.project} fact={round} />
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginTop: 2 }}>
          <Check theme={ctx.theme} state={card.check} />
          <Text style={{ color: c.foregroundMuted, fontSize: FONT.body }}>{card.checkLine}</Text>
        </View>
      </Body>
      <Strip>
        <View style={{ flexDirection: "row", gap: 2, height: 20 }}>
          {card.files.map(([added, removed], index) => (
            <View key={index} style={{ flex: added + removed, minWidth: 3, borderRadius: 2, overflow: "hidden" }}>
              <View style={{ flex: added, backgroundColor: c.statusSuccess }} />
              <View style={{ flex: removed, backgroundColor: c.statusDanger }} />
            </View>
          ))}
        </View>
        <Legend
          ctx={ctx}
          left={<Meta ctx={ctx}>{`${card.fileCount} file${card.fileCount === 1 ? "" : "s"}`}</Meta>}
          right={
            <>
              <Meta ctx={ctx} color={c.statusSuccess}>{`+${card.added}`}</Meta>
              <Meta ctx={ctx} color={c.statusDanger}>{`−${card.removed}`}</Meta>
            </>
          }
        />
      </Strip>
    </CardFrame>
  );
}

function PrView({ ctx, card }: { ctx: Ctx; card: PrCard }) {
  const c = ctx.theme.colors;
  const { pr } = card;
  const ci = pr.checks === "passing" ? "pass" : pr.checks === "failing" ? "fail" : "none";
  const ciText = "CI";
  const ciSaid = pr.checks === "passing" ? "CI passes" : pr.checks === "failing" ? "CI fails" : pr.checks === "pending" ? "CI running" : "No CI";
  const rv = pr.review === "approved" ? "pass" : pr.review === "changes_requested" ? "fail" : "none";
  const rvText = pr.review === "approved" ? "Approved" : pr.review === "changes_requested" ? "Changes" : "Review";
  const open = ctx.openChat ? () => ctx.openChat!("", pr.agentId) : null;
  return (
    <CardFrame ctx={ctx} label={`${card.title}, pull request ${pr.number ?? ""}, ${ciSaid}, ${pr.review === "approved" ? "approved" : pr.review === "changes_requested" ? "changes requested" : "waiting for review"}`} hint={open ? "Opens the agent's chat" : undefined} onPress={open}>
      <Body>
        <Title ctx={ctx}>{card.title}</Title>
        <ProjectLine ctx={ctx} project={card.project} />
      </Body>
      <Strip>
        <View style={{ flexDirection: "row", alignItems: "center", minHeight: 20 }}>
          <Check theme={ctx.theme} state={ci} />
          <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta, marginLeft: 5 }}>{ciText}</Text>
          <View style={{ flex: 1, height: 1.5, backgroundColor: c.border, marginHorizontal: 7, minWidth: 8 }} />
          <Check theme={ctx.theme} state={rv} />
          <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta, marginLeft: 5 }}>{rvText}</Text>
        </View>
        <Legend
          ctx={ctx}
          right={
            <ExternalLink href={pr.url} accessibilityLabel={`Open pull request ${pr.number ?? ""} on GitHub`}>
              <Text style={{ color: c.foreground, fontSize: FONT.meta, fontWeight: "600", fontVariant: ["tabular-nums"] }}>{pr.number ? `#${pr.number}` : "Open PR"}</Text>
            </ExternalLink>
          }
        />
      </Strip>
    </CardFrame>
  );
}

const DONE_ICON: Record<DoneRow["kind"], { icon: LineIconName | null; label: string }> = {
  merged: { icon: "git-merge", label: "merged" },
  closed: { icon: "git-pull-request-closed", label: "closed" },
  finished: { icon: null, label: "finished" },
  error: { icon: "x", label: "ended with an error" },
};

function DoneView({ ctx, row }: { ctx: Ctx; row: DoneRow }) {
  const c = ctx.theme.colors;
  const look = DONE_ICON[row.kind];
  const open = ctx.openChat && row.agentId ? () => ctx.openChat!(row.serverId ?? "", row.agentId!) : null;
  return (
    <Pressable
      accessibilityRole={open ? "button" : undefined}
      accessibilityLabel={`${row.title}, ${look.label}`}
      onPress={open ?? undefined}
      disabled={!open}
      style={({ hovered }: { pressed: boolean; hovered?: boolean }) => ({ flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 6, paddingHorizontal: 4, borderRadius: 6, backgroundColor: hovered ? tint(c.foreground, 0.05) : "transparent" })}
    >
      {look.icon ? <LineIcon name={look.icon} size={14} color={row.kind === "merged" ? c.accent : row.kind === "error" ? c.statusDanger : c.foregroundMuted} /> : <Check theme={ctx.theme} state="pass" />}
      <Text numberOfLines={1} style={{ flex: 1, color: c.foregroundMuted, fontSize: FONT.body }}>
        {row.title}
      </Text>
    </Pressable>
  );
}

function CardView({ ctx, card }: { ctx: Ctx; card: BoardCard }) {
  switch (card.kind) {
    case "queued":
      return <QueuedView ctx={ctx} card={card} />;
    case "working":
      return <WorkingView ctx={ctx} card={card} />;
    case "need":
      return <NeedView ctx={ctx} card={card} />;
    case "review":
      return <ReviewView ctx={ctx} card={card} />;
    case "pr":
      return <PrView ctx={ctx} card={card} />;
  }
}

function ordinal(n: number): string {
  const tail = n % 10 === 1 && n % 100 !== 11 ? "st" : n % 10 === 2 && n % 100 !== 12 ? "nd" : n % 10 === 3 && n % 100 !== 13 ? "rd" : "th";
  return `${n}${tail}`;
}

// ---------------------------------------------------------------------------------------------
// Columns and screen
// ---------------------------------------------------------------------------------------------

const EMPTY: Record<ColumnKey, string> = {
  queued: "Nothing queued.",
  working: "No agent is working.",
  needs: "Nothing needs you.",
  review: "Nothing to review.",
  pr: "No open pull requests.",
  done: "Nothing finished today.",
};

const DONE_SHOWN = 8;

function ColumnBody({ ctx, board, column, showAllDone, onShowAllDone }: { ctx: Ctx; board: Board; column: ColumnKey; showAllDone: boolean; onShowAllDone: () => void }) {
  const c = ctx.theme.colors;
  if (count(board, column) === 0) {
    return <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta, paddingVertical: 6 }}>{EMPTY[column]}</Text>;
  }
  if (column === "done") {
    const rows = showAllDone ? board.done : board.done.slice(0, DONE_SHOWN);
    return (
      <View>
        {rows.map((row) => (
          <DoneView key={row.key} ctx={ctx} row={row} />
        ))}
        {board.done.length > rows.length ? (
          <Pressable accessibilityRole="button" onPress={onShowAllDone} style={{ paddingVertical: 6, paddingHorizontal: 4 }}>
            <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta }}>{`${board.done.length - rows.length} more`}</Text>
          </Pressable>
        ) : null}
      </View>
    );
  }
  const cards: BoardCard[] = board[column];
  return (
    <View style={{ gap: 10 }}>
      {cards.map((card) => (
        <CardView key={card.key} ctx={ctx} card={card} />
      ))}
    </View>
  );
}

function ColumnHeader({ ctx, column, n }: { ctx: Ctx; column: (typeof COLUMNS)[number]; n: number }) {
  const c = ctx.theme.colors;
  const hot = column.key === "needs" && n > 0;
  return (
    <View
      accessibilityRole="header"
      style={{ flexDirection: "row", alignItems: "center", gap: 8, height: 32, borderBottomWidth: 2, borderBottomColor: hot ? c.statusDanger : c.border, marginBottom: 10 }}
    >
      <ColumnShape theme={ctx.theme} column={column.key} />
      <Text style={{ color: hot ? c.foreground : c.foregroundMuted, fontSize: FONT.body, fontWeight: "600" }}>{column.label}</Text>
      <Text style={{ marginLeft: "auto", color: hot ? c.statusDanger : c.foregroundMuted, fontSize: FONT.meta, fontWeight: "600", fontVariant: ["tabular-nums"] }}>{n}</Text>
    </View>
  );
}

/** Project colours: mid tones that read on light and dark surfaces. The name always shows beside it. */
const PROJECT_COLORS = ["#2f8a57", "#3a6ad0", "#8a5fd0", "#c27a1a", "#c4486a", "#1f8f9a", "#7a8a2a", "#9a6a4a"];

export function LiveBoard({
  props,
  view,
  onView,
  onOpenTab,
}: {
  props: PluginScreenProps;
  view: "board" | "tree";
  onView: (view: "board" | "tree") => void;
  onOpenTab: (target: BoardTarget) => void;
}) {
  const { theme, layout, navigation, host } = props;
  const c = theme.colors;
  const compact = layout.compact;
  const [live, setLive] = useState<LiveSnapshot | null>(null);
  const [queue, setQueue] = useState<QueueSnapshot | null>(null);
  const [inbox, setInbox] = useState<InboxSnapshot | null>(null);
  const subscription = useSubscription(liveWatch, {}, setLive);
  useSubscription(queueWatch, {}, setQueue);
  useSubscription(inboxWatch, {}, setInbox);
  const [project, setProject] = useState<string | null>(null);
  const [phoneColumn, setPhoneColumn] = useState<ColumnKey | null>(null);
  const [showAllDone, setShowAllDone] = useState(false);

  const full = useMemo(() => buildBoard(live, queue, inbox), [live, queue, inbox]);
  const board = useMemo(() => filterBoard(full, project), [full, project]);

  if (!live) {
    return <ScreenState theme={theme} hostLabel={host.label} error={subscription.status === "error" ? subscription.error.message : null} />;
  }

  const ctx: Ctx = {
    theme,
    now: live.generatedAt,
    openChat: navigation ? (serverId, agentId) => navigation.openAgent(serverId ? { agentId, serverId } : { agentId }) : null,
    openTab: onOpenTab,
    projectColor: (name) => PROJECT_COLORS[projectSlot(name, PROJECT_COLORS.length)]!,
  };

  const filters = (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: compact ? 10 : 18, paddingTop: compact ? 10 : 14, paddingBottom: compact ? 6 : 10 }}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flex: 1 }} contentContainerStyle={{ gap: 4, alignItems: "center" }}>
        {[null, ...full.projects].map((name) => {
          const on = project === name;
          return (
            <Pressable
              key={name ?? "all"}
              accessibilityRole="radio"
              accessibilityState={{ selected: on }}
              onPress={() => setProject(name)}
              style={({ hovered }: { pressed: boolean; hovered?: boolean }) => ({
                height: 28,
                paddingHorizontal: 10,
                borderRadius: 7,
                flexDirection: "row",
                alignItems: "center",
                gap: 7,
                backgroundColor: on ? c.surface2 : hovered ? tint(c.foreground, 0.05) : "transparent",
              })}
            >
              {name ? <View style={{ width: 8, height: 8, borderRadius: 2, backgroundColor: ctx.projectColor(name) }} /> : null}
              <Text style={{ color: on ? c.foreground : c.foregroundMuted, fontSize: FONT.body, fontWeight: on ? "600" : "500" }}>{name ?? "All projects"}</Text>
            </Pressable>
          );
        })}
      </ScrollView>
      <ViewSwitch theme={theme} view={view} onView={onView} />
    </View>
  );

  if (compact) {
    const firstBusy = (["needs", "working", "review", "pr", "queued", "done"] as ColumnKey[]).find((key) => count(board, key) > 0) ?? "working";
    const column = phoneColumn ?? firstBusy;
    const meta = COLUMNS.find((item) => item.key === column)!;
    return (
      <View style={{ flex: 1, backgroundColor: c.surface0 }}>
        {filters}
        <View accessibilityRole="tablist" style={{ flexDirection: "row", gap: 4, paddingHorizontal: 10, paddingBottom: 8, borderBottomWidth: 1, borderBottomColor: c.border }}>
          {(["needs", "working", "review", "pr", "queued", "done"] as ColumnKey[]).map((key) => {
            const on = key === column;
            const n = count(board, key);
            const label = COLUMNS.find((item) => item.key === key)!.label;
            return (
              <Pressable
                key={key}
                accessibilityRole="tab"
                accessibilityState={{ selected: on }}
                accessibilityLabel={`${label}, ${n}`}
                onPress={() => setPhoneColumn(key)}
                style={{ flex: 1, height: 34, borderRadius: 8, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4, backgroundColor: on ? c.surface2 : "transparent" }}
              >
                <ColumnShape theme={theme} column={key} size={14} />
                {key === "done" ? null : <Text style={{ color: on ? c.foreground : c.foregroundMuted, fontSize: FONT.meta, fontWeight: "600", fontVariant: ["tabular-nums"] }}>{n}</Text>}
              </Pressable>
            );
          })}
        </View>
        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 12 }}>
          <ColumnHeader ctx={ctx} column={meta} n={count(board, column)} />
          <ColumnBody ctx={ctx} board={board} column={column} showAllDone={showAllDone} onShowAllDone={() => setShowAllDone(true)} />
        </ScrollView>
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: c.surface0 }}>
      {filters}
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ flexDirection: "row", alignItems: "flex-start", gap: 14, paddingHorizontal: 18, paddingBottom: 18 }}>
        {COLUMNS.map((column) => (
          <View key={column.key} style={column.key === "done" ? { width: 140 } : { flex: column.key === "needs" ? 1.2 : column.key === "working" ? 1.1 : 1, minWidth: 0 }}>
            <ColumnHeader ctx={ctx} column={column} n={count(board, column.key)} />
            <ColumnBody ctx={ctx} board={board} column={column.key} showAllDone={showAllDone} onShowAllDone={() => setShowAllDone(true)} />
          </View>
        ))}
      </ScrollView>
    </View>
  );
}

/** Board or the agent tree (the PRD's P0 tree with activity lanes, kept as a view). */
export function ViewSwitch({ theme, view, onView }: { theme: PluginTheme; view: "board" | "tree"; onView: (view: "board" | "tree") => void }) {
  const c = theme.colors;
  const options: { key: "board" | "tree"; icon: LineIconName; label: string }[] = [
    { key: "board", icon: "columns-3", label: "Board" },
    { key: "tree", icon: "list-tree", label: "Agent tree" },
  ];
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel="Live view" style={{ flexDirection: "row", backgroundColor: c.surface2, borderRadius: 8, padding: 2, gap: 2 }}>
      {options.map((option) => {
        const on = option.key === view;
        return (
          <Pressable
            key={option.key}
            accessibilityRole="radio"
            accessibilityState={{ selected: on }}
            accessibilityLabel={option.label}
            onPress={() => onView(option.key)}
            style={{ width: 30, height: 26, borderRadius: 6, alignItems: "center", justifyContent: "center", backgroundColor: on ? c.surface0 : "transparent" }}
          >
            <LineIcon name={option.icon} size={15} color={on ? c.foreground : c.foregroundMuted} />
          </Pressable>
        );
      })}
    </View>
  );
}
