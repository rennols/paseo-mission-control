/**
 * The spec page: a title row with the one next-step button and a ⋯ menu (Open questions, Review
 * spec, Refactor, Edit), the stage line, the "to settle" ribbon and the part tabs; then the spec
 * itself (open questions first, goal, user stories, acceptance, decisions, order), a part, or one
 * of its modes: answering questions, reviewing it, the agent's proposed changes, or the raw file.
 *
 * Writes only through RPCs you click: status, Save, Resolve, Accept. Refactor sends a fixed request
 * to the spec agent; its answer comes back as a proposal you accept or discard.
 */
import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { ScrollView, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { sectionForId } from "./chat-model";
import type { ScrollView as NativeScrollView } from "react-native";
import { Pressable, Text, View } from "react-native";
import {
  SPEC_ASKS,
  SPEC_STAGE_LABEL,
  SPEC_STATUSES,
  SPEC_STATUS_LABEL,
  isClosed,
  specAsk,
  specProposalAccept,
  specProposalDiscard,
  specRead,
  specSave,
  specSetStatus,
  type SpecAsk,
  type SpecChat,
  type SpecEntry,
  type SpecProject,
  type SpecReview,
} from "../shared/specs";
import { FONT, LineIcon, MONO, formatElapsed, tint } from "./parts";
import { MarkdownBlock, ProjectDot, SpecGlyph, projectColor, StageGlyph, StoryText, TextButton, Warn, ago, extraFor, useAction } from "./spec-parts";
import { currentSection, outline, type OutlineItem } from "./spec-outline";
import { SpecQuestions } from "./spec-questions";
import { SpecReviewPage } from "./spec-review";
import { PartView, SpecDesignViewer, SpecFiles, useLinked, viewerItems } from "./spec-linked";
import { nextStep, partTabs, settleGroups, settleItems, type Jump, type NextStep, type Part } from "./spec-linked-model";
import { useWorktreeCompare } from "./checkout-picker";
import { DecideMark, PartTabs, SettleButton, SettleList, StageLine } from "./spec-header";

export type PageMode = "read" | "questions" | "review" | "changes" | "edit";

const REFACTORS: SpecAsk[] = ["split", "testable", "gaps"];

type Item = { spec: SpecEntry; project: SpecProject };

/** The reading measure: about 75 characters at 15 px. */
const READ_WIDTH = 700;
/** With the rail beside it the column may run a little wider; prose stays near 85 characters. */
const WIDE_READ_WIDTH = 780;
/** Pane width (the spec page, without the navigator or chat) from which the rail shows. */
const RAIL_MIN_PANE = 1000;
const RAIL_WIDTH = 272;

/** Beside the spec on a wide pane: where you are in it. What is left to settle lives in the ribbon. */
function SpecRail({ theme, items, current, onJump, files = null }: { theme: PluginTheme; items: OutlineItem[]; current: string | null; onJump: (key: string) => void; files?: ReactNode }) {
  const c = theme.colors;
  const label = { color: c.foregroundMuted, fontSize: 11.5, fontWeight: "600" as const, marginBottom: 4 };
  return (
    <ScrollView style={{ width: RAIL_WIDTH, flexGrow: 0, marginLeft: 16 }} contentContainerStyle={{ padding: 20, paddingTop: 30, gap: 26 }}>
      <View accessibilityRole="list" style={{ gap: 1 }}>
        <Text style={label}>On this page</Text>
        {items.map((item) => {
          const on = item.key === current;
          return (
            <Pressable
              key={item.key}
              accessibilityRole="link"
              accessibilityState={{ selected: on }}
              accessibilityLabel={`${item.title}${item.count ? `, ${item.count}` : ""}`}
              onPress={() => onJump(item.key)}
              style={({ hovered }: { pressed: boolean; hovered?: boolean }) => ({ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 28, paddingLeft: 10, borderLeftWidth: 2, borderLeftColor: on ? c.foreground : c.border, backgroundColor: hovered ? tint(c.foreground, 0.04) : "transparent" })}
            >
              <Text numberOfLines={1} style={{ flex: 1, color: on ? c.foreground : c.foregroundMuted, fontSize: FONT.body, fontWeight: on ? "600" : "400" }}>
                {item.title}
              </Text>
              {item.count ? <Text style={{ color: item.key === "questions" ? c.statusWarning : c.foregroundMuted, fontSize: FONT.meta, fontVariant: ["tabular-nums"] }}>{item.count}</Text> : null}
            </Pressable>
          );
        })}
      </View>
      {files}
    </ScrollView>
  );
}

function prose(c: PluginTheme["colors"]) {
  return { color: c.foreground, fontSize: 15, lineHeight: 25 } as const;
}

/** A section of the spec: a hairline, a heading and its content, with room around it. */
function Section({ theme, title, count, note, right, first = false, onY, children }: { theme: PluginTheme; title: string; count?: number; note?: string; right?: ReactNode; first?: boolean; onY?: (y: number) => void; children: ReactNode }) {
  const c = theme.colors;
  return (
    <View onLayout={onY ? (event) => onY(event.nativeEvent.layout.y) : undefined} style={{ marginTop: first ? 28 : 36, paddingTop: first ? 0 : 22, borderTopWidth: first ? 0 : 1, borderTopColor: c.border, gap: 12 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <Text accessibilityRole="header" style={{ color: c.foreground, fontSize: 18, fontWeight: "650" as never, letterSpacing: -0.2 }}>
          {title}
        </Text>
        {count !== undefined && count > 0 ? <Text style={{ color: c.foregroundMuted, fontSize: 14, fontVariant: ["tabular-nums"] }}>{count}</Text> : null}
        {note ? <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta }}>{note}</Text> : null}
        {right ? <View style={{ marginLeft: "auto" }}>{right}</View> : null}
      </View>
      {children}
    </View>
  );
}

/** A numbered item: its id in a quiet left gutter, its text in the reading column. */
function Gutter({ theme, id, icon, box = false, warn = false, done = false, compact, children }: { theme: PluginTheme; id: string | null; icon?: Parameters<typeof LineIcon>[0]["name"]; box?: boolean; warn?: boolean; done?: boolean; compact: boolean; children: ReactNode }) {
  const c = theme.colors;
  const color = warn ? c.statusWarning : done ? c.statusSuccess : c.foregroundMuted;
  return (
    <View style={{ flexDirection: "row", gap: compact ? 10 : 14 }}>
      <View style={{ width: compact ? 42 : 52, paddingTop: 4, alignItems: "flex-start" }}>
        {id ? (
          <Text style={{ color, fontSize: 12, fontFamily: MONO, fontWeight: "600" }}>{id}</Text>
        ) : box ? (
          <View style={{ width: 14, height: 14, marginTop: 1, borderRadius: 4, borderWidth: 1.5, borderColor: c.border }} />
        ) : icon ? (
          <LineIcon name={icon} size={14} color={color} />
        ) : null}
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 3 }}>{children}</View>
    </View>
  );
}

function LinkRow({ theme, item, onPress }: { theme: PluginTheme; item: Item | undefined; onPress: () => void }) {
  const c = theme.colors;
  if (!item) return null;
  const { spec } = item;
  return (
    <Pressable accessibilityRole="link" accessibilityLabel={`${spec.id} ${spec.title}, ${SPEC_STATUS_LABEL[spec.status]}`} onPress={onPress} style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 28 }}>
      <SpecGlyph theme={theme} status={spec.status} size={14} />
      <ProjectDot name={item.project.name} />
      <Text style={{ color: c.foregroundMuted, fontSize: 12, fontFamily: MONO }}>{spec.num}</Text>
      <Text style={{ flex: 1, color: c.foreground, fontSize: FONT.body }} numberOfLines={1}>
        {spec.title}
      </Text>
      <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta }}>{SPEC_STATUS_LABEL[spec.status].toLowerCase()}</Text>
    </Pressable>
  );
}

function Menu({ theme, onClose, width, children }: { theme: PluginTheme; onClose: () => void; width?: number; children: ReactNode }) {
  const c = theme.colors;
  return (
    <>
      <Pressable accessibilityLabel="Close menu" onPress={onClose} style={{ position: "fixed" as never, left: 0, top: 0, right: 0, bottom: 0, zIndex: 20 }} />
      <View style={{ position: "absolute", top: 40, right: 0, zIndex: 21, minWidth: 260, width, padding: 6, borderRadius: 10, borderWidth: 1, borderColor: c.border, backgroundColor: c.surface0, shadowColor: "#000", shadowOpacity: 0.18, shadowRadius: 18, shadowOffset: { width: 0, height: 8 } }}>{children}</View>
    </>
  );
}

function MenuItem({ theme, icon, label, detail, onPress }: { theme: PluginTheme; icon: Parameters<typeof LineIcon>[0]["name"]; label: string; detail: string; onPress: () => void }) {
  const c = theme.colors;
  return (
    <Pressable accessibilityRole="menuitem" accessibilityLabel={label} onPress={onPress} style={({ hovered }: { pressed: boolean; hovered?: boolean }) => ({ flexDirection: "row", gap: 10, padding: 9, borderRadius: 7, backgroundColor: hovered ? c.surface2 : "transparent" })}>
      <LineIcon name={icon} size={15} color={c.foreground} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ color: c.foreground, fontSize: FONT.body, fontWeight: "600" }}>{label}</Text>
        <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta }}>{detail}</Text>
      </View>
    </Pressable>
  );
}

const REFACTOR_DETAIL: Record<SpecAsk, string> = {
  split: "One story per agent turn",
  testable: "Numbers and visible results",
  gaps: "Missing, extra and conflicting parts",
  recommend: "",
  contract: "Calls, fields and limits from the contract",
};
const REFACTOR_ICON: Record<SpecAsk, Parameters<typeof LineIcon>[0]["name"]> = { split: "list-tree", testable: "flask-conical", gaps: "search", recommend: "message-square", contract: "arrow-left-right" };

const MODE_TITLE: Record<Exclude<PageMode, "read">, string> = { questions: "Open questions", review: "Review spec", changes: "Proposed changes", edit: "Edit the file" };

/** The project as a tag beside the title. */
function ProjectPill({ theme, name }: { theme: PluginTheme; name: string }) {
  const c = theme.colors;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6, height: 24, paddingHorizontal: 9, borderRadius: 12, backgroundColor: c.surface2, flexShrink: 0 }}>
      <View style={{ width: 8, height: 8, borderRadius: 2.5, backgroundColor: projectColor(name) }} />
      <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta, fontWeight: "600" }}>{name}</Text>
    </View>
  );
}

/** The header's one filled button: the next thing only the owner can do. */
function NextButton({ theme, next, onPress }: { theme: PluginTheme; next: NextStep; onPress: () => void }) {
  const c = theme.colors;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={next.label}
      onPress={onPress}
      style={({ hovered }: { pressed: boolean; hovered?: boolean }) => ({ flexDirection: "row", alignItems: "center", gap: 8, height: 34, paddingHorizontal: 14, borderRadius: 9, backgroundColor: c.foreground, opacity: hovered ? 0.88 : 1, shadowColor: "#000", shadowOpacity: 0.12, shadowRadius: 8, shadowOffset: { width: 0, height: 2 } })}
    >
      {next.icon === "diamond" ? <DecideMark color={c.surface0} size={12} /> : <LineIcon name={next.icon} size={14} color={c.surface0} />}
      <Text style={{ color: c.surface0, fontSize: FONT.body + 0.5, fontWeight: "700" }}>{next.label}</Text>
    </Pressable>
  );
}

export function SpecPage({
  theme,
  compact,
  item,
  byKey,
  now,
  mode,
  onMode,
  onSelect,
  onBack,
  chat,
  review,
  openWorkspace = null,
  focus = null,
}: {
  theme: PluginTheme;
  compact: boolean;
  item: Item;
  byKey: Map<string, Item>;
  now: number;
  mode: PageMode;
  onMode: (mode: PageMode) => void;
  onSelect: (key: string) => void;
  onBack: (() => void) | null;
  chat: SpecChat | null;
  review: SpecReview | null;
  /** Shows a Paseo workspace, after a file is opened in it. Null where the app can't navigate. */
  openWorkspace?: ((workspaceId: string) => void) | null;
  /** A spec id to show, from a chip in the chat; `n` changes on every press. */
  focus?: { id: string; n: number } | null;
}) {
  const c = theme.colors;
  const { spec, project } = item;
  const toast = useToast();
  const ask = useRpc(specAsk);
  const setStatus = useRpc(specSetStatus);
  const read = useRpc(specRead);
  const save = useRpc(specSave);
  const accept = useRpc(specProposalAccept);
  const discard = useRpc(specProposalDiscard);
  const { busy, run } = useAction();
  const [menu, setMenu] = useState<"more" | "status" | "settle" | null>(null);
  // The phone's bottom bar: the settle sheet opens right above it.
  const [barHeight, setBarHeight] = useState(64);
  // Below this width the part tabs keep only the open tab's word.
  const [pageWidth, setPageWidth] = useState(0);
  const narrow = !compact && pageWidth > 0 && pageWidth < 820;
  // The reading view's side rail: where each section starts, how far you've scrolled, how wide the pane is.
  const scroller = useRef<NativeScrollView | null>(null);
  const positions = useRef<Record<string, number>>({});
  // A chip in the chat: show the section that holds that id.
  useEffect(() => {
    if (!focus) return;
    const section = sectionForId(focus.id);
    if (section === "questions" && spec.questions.length === 0) return;
    setPart("doc");
    if (mode !== "read") onMode("read");
    const id = setTimeout(() => scroller.current?.scrollTo({ y: Math.max(0, (positions.current[section] ?? 0) - 28), animated: true }), 60);
    return () => clearTimeout(id);
    // Runs on each press only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.n]);
  const [scrollY, setScrollY] = useState(0);
  const [paneWidth, setPaneWidth] = useState(0);
  useEffect(() => {
    positions.current = {};
    setScrollY(0);
    scroller.current?.scrollTo({ y: 0, animated: false });
  }, [spec.key]);
  const [editing, setEditing] = useState<{ text: string; editedAt: number } | null>(null);
  useEffect(() => {
    setMenu(null);
    setEditing(null);
  }, [spec.key]);
  // The part tabs under the title: the whole spec, or one of its six parts.
  const [part, setPart] = useState<Part>("doc");
  // The design viewer, open on one mockup (its path), over the whole page.
  const [preview, setPreview] = useState<string | null>(null);
  useEffect(() => {
    setPart("doc");
    setPreview(null);
  }, [spec.key]);
  const { linked, error: linkedError, reload: reloadLinked } = useLinked(spec);


  const pad = compact ? 14 : 32;
  // When this spec reads differently in another checkout: a strip naming it, and that version as a diff.
  const worktree = useWorktreeCompare({ theme, spec, checkout: project.checkout, pad, compact });
  const proposal = chat?.who === "spec" ? chat.proposal : null;
  const moved = spec.status !== spec.fileStatus;
  const meta = spec.meta;
  const scope = extraFor(spec, "scope");
  const data = extraFor(spec, "data");
  const risks = extraFor(spec, "risks");

  async function startEdit() {
    try {
      const result = await read({ projectId: spec.projectId, path: spec.path });
      if (!result.ok) toast.error(result.message);
      else {
        setEditing({ text: result.text, editedAt: result.editedAt });
        onMode("edit");
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  }

  const tabs = partTabs(spec, linked);
  const settle = settleItems(spec, linked);
  const next = nextStep(spec, linked, Boolean(proposal));
  const go = (to: Jump) => {
    if ("part" in to) {
      setPart(to.part);
      setEditing(null);
      onMode("read");
    } else onMode(to.mode);
  };
  const askAgent = (key: SpecAsk) =>
    void run(key, async () => {
      const result = await ask({ key: spec.key, ask: key });
      return result.ok ? { ok: true, message: "Asked the spec agent. Its proposal shows in the chat, not saved until you accept." } : result;
    });

  const groups = settleGroups(settle);
  const fixable = settle.filter((entry) => entry.kind === "warn").length;
  const settleDecide = settle.some((entry) => entry.kind === "decide");
  const settleList = (
    <SettleList
      theme={theme}
      groups={groups}
      onJump={(group) => {
        setMenu(null);
        go(group.to);
      }}
      action={fixable > 0 ? <TextButton theme={theme} icon="pencil" label={`Ask spec agent to fix ${fixable}`} disabled={busy !== null} onPress={() => { setMenu(null); askAgent("gaps"); }} /> : null}
    />
  );
  const showSettle = mode === "read" && settle.length > 0;

  const moreButton = (
    <View style={{ zIndex: 30 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="More: questions, review, refactor, edit"
        onPress={() => setMenu(menu === "more" ? null : "more")}
        style={({ hovered }: { pressed: boolean; hovered?: boolean }) => ({ width: 34, height: 34, borderRadius: 9, borderWidth: 1, borderColor: menu === "more" ? c.foreground : c.border, alignItems: "center", justifyContent: "center", flexDirection: "row", gap: 3, backgroundColor: hovered ? tint(c.foreground, 0.05) : c.surface0 })}
      >
        {[0, 1, 2].map((dot) => (
          <View key={dot} style={{ width: 3.5, height: 3.5, borderRadius: 2, backgroundColor: c.foreground }} />
        ))}
      </Pressable>
      {menu === "more" ? (
        <Menu theme={theme} onClose={() => setMenu(null)}>
          <MenuItem theme={theme} icon="message-square" label="Open questions" detail={spec.questions.length ? `${spec.questions.length} to answer` : "None open"} onPress={() => { setMenu(null); onMode("questions"); }} />
          <MenuItem theme={theme} icon="eye" label="Review spec" detail="Read it, comment, approve" onPress={() => { setMenu(null); onMode("review"); }} />
          <View style={{ height: 1, backgroundColor: c.border, marginVertical: 4 }} />
          {REFACTORS.map((key) => (
            <MenuItem key={key} theme={theme} icon={REFACTOR_ICON[key]} label={SPEC_ASKS[key]} detail={REFACTOR_DETAIL[key]} onPress={() => { setMenu(null); askAgent(key); }} />
          ))}
          <View style={{ height: 1, backgroundColor: c.border, marginVertical: 4 }} />
          <MenuItem theme={theme} icon="pencil" label="Edit the file yourself" detail={spec.path} onPress={() => { setMenu(null); void startEdit(); }} />
        </Menu>
      ) : null}
    </View>
  );

  // The stage dots open the status menu; who approved it, and when, is said there.
  const stage = (
    <View style={{ zIndex: 21 }}>
      {spec.status === "done" ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Done. Change the status" onPress={() => setMenu(menu === "status" ? null : "status")} style={({ hovered }: { pressed: boolean; hovered?: boolean }) => ({ flexDirection: "row", alignItems: "center", gap: 5, height: 26, paddingHorizontal: 10, borderRadius: 13, backgroundColor: tint(c.statusSuccess, hovered ? 0.24 : 0.16) })}>
          <LineIcon name="check" size={13} color={c.statusSuccess} />
          <Text style={{ color: c.statusSuccess, fontSize: FONT.body, fontWeight: "700" }}>Done</Text>
        </Pressable>
      ) : (
        <StageLine theme={theme} status={spec.status} compact onPress={() => setMenu(menu === "status" ? null : "status")} />
      )}
      {menu === "status" ? (
        <View style={{ position: "absolute", top: 34, left: compact ? 0 : undefined, right: compact ? undefined : 0, zIndex: 21, minWidth: 240, padding: 6, borderRadius: 10, borderWidth: 1, borderColor: c.border, backgroundColor: c.surface0, shadowColor: "#000", shadowOpacity: 0.18, shadowRadius: 18, shadowOffset: { width: 0, height: 8 } }}>
          {SPEC_STATUSES.map((status) => (
            <Pressable
              key={status}
              accessibilityRole="menuitem"
              accessibilityLabel={status === "approved" ? "Approve in Review spec" : `Mark ${SPEC_STATUS_LABEL[status].toLowerCase()}`}
              disabled={status === spec.fileStatus}
              onPress={() => {
                setMenu(null);
                // Approval is the owner's word with a name and a date: it lives in Review spec.
                if (status === "approved") onMode("review");
                else void run(status, () => setStatus({ projectId: spec.projectId, path: spec.path, status }));
              }}
              style={({ hovered }: { pressed: boolean; hovered?: boolean }) => ({ flexDirection: "row", alignItems: "center", gap: 9, padding: 8, borderRadius: 7, backgroundColor: hovered ? c.surface2 : "transparent", opacity: status === spec.fileStatus ? 0.5 : 1 })}
            >
              <SpecGlyph theme={theme} status={status} size={14} />
              <Text style={{ color: c.foreground, fontSize: FONT.body }}>{SPEC_STATUS_LABEL[status]}</Text>
              {status === spec.fileStatus ? <Text style={{ marginLeft: "auto", color: c.foregroundMuted, fontSize: FONT.meta }}>now</Text> : status === "approved" ? <Text style={{ marginLeft: "auto", color: c.foregroundMuted, fontSize: FONT.meta }}>in Review spec</Text> : null}
            </Pressable>
          ))}
          {spec.template || meta.approvedBy ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 8, paddingTop: 8, marginTop: 4, borderTopWidth: 1, borderTopColor: c.border }}>
              <LineIcon name={meta.approvedBy ? "check" : "shield"} size={12} color={meta.approvedBy ? c.statusSuccess : c.foregroundMuted} />
              <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta }}>
                Approved by <Text style={{ color: c.foreground }}>{meta.approvedBy ?? "nobody yet"}</Text>
              </Text>
            </View>
          ) : null}
          <Text style={{ color: c.foregroundMuted, fontSize: 11.5, padding: 8, maxWidth: 240 }}>Writes the status line. Back to draft or review clears approved_by. You commit it.</Text>
        </View>
      ) : null}
    </View>
  );

  // What the agents are doing, beside the stage: the board stage, its PRs, a status the file disagrees with.
  const live = (
    <>
      {moved ? <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta }}>file says {SPEC_STATUS_LABEL[spec.fileStatus].toLowerCase()}</Text> : null}
      {spec.stage ? (
        <View accessible accessibilityLabel={`${SPEC_STAGE_LABEL[spec.stage]}${spec.stageSince ? ` for ${formatElapsed(now - spec.stageSince)}` : ""}`} style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
          <StageGlyph theme={theme} stage={spec.stage} size={13} />
          <Text style={{ color: c.foreground, fontSize: FONT.meta, fontWeight: "600" }}>{SPEC_STAGE_LABEL[spec.stage]}</Text>
          {spec.stageSince ? <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta }}>{formatElapsed(now - spec.stageSince)}</Text> : null}
        </View>
      ) : null}
      {spec.prs.map((pr) => (
        <View key={pr.label} accessible accessibilityLabel={`Pull request ${pr.label}${pr.merged ? ", merged" : ""}`} style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
          <LineIcon name={pr.merged ? "git-merge" : "git-pull-request"} size={12} color={pr.merged ? c.statusSuccess : c.accent} />
          <Text style={{ color: c.foreground, fontSize: FONT.meta, fontFamily: MONO }}>{pr.label}</Text>
        </View>
      ))}
    </>
  );

  const fileOpen = { workspaceId: linked?.workspaceId ?? null, openWorkspace };
  const files = <SpecFiles theme={theme} meta={meta} open={fileOpen} showDesignSystem={spec.surfaces.length > 0} variant="menu" />;
  const filesBox = <SpecFiles theme={theme} meta={meta} open={fileOpen} showDesignSystem={spec.surfaces.length > 0} variant="box" />;

  const header = (
    <View style={{ paddingHorizontal: pad, paddingTop: compact ? 10 : 18, gap: compact ? 6 : 8, zIndex: 10, backgroundColor: c.surface0, ...(mode === "read" && part === "doc" && scrollY > 4 ? { shadowColor: "#000", shadowOpacity: 0.22, shadowRadius: 12, shadowOffset: { width: 0, height: 6 } } : {}) }}>
      {compact ? (
        <>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, zIndex: 30 }}>
            {onBack ? (
              <Pressable accessibilityRole="button" accessibilityLabel="Back to specs" onPress={onBack} hitSlop={8} style={{ marginLeft: -4 }}>
                <LineIcon name="chevron-left" size={20} color={c.foregroundMuted} />
              </Pressable>
            ) : null}
            <Text style={{ color: c.foregroundMuted, fontFamily: MONO, fontSize: 13, fontWeight: "600" }}>{spec.meta.specId ?? spec.id}</Text>
            <ProjectPill theme={theme} name={project.name} />
            <View style={{ flex: 1 }} />
            {moreButton}
          </View>
          <Text accessibilityRole="header" style={{ color: c.foreground, fontSize: 20, fontWeight: "700", letterSpacing: -0.3 }} numberOfLines={2}>
            {spec.title}
          </Text>
          <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", columnGap: 12, rowGap: 4, zIndex: 20 }}>
            {stage}
            {live}
          </View>
        </>
      ) : (
        <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", columnGap: 14, rowGap: 8, zIndex: 30 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 12, flexShrink: 1, minWidth: 240 }}>
            <Text style={{ color: c.foregroundMuted, fontFamily: MONO, fontSize: 13.5, fontWeight: "600" }}>{spec.meta.specId ?? spec.id}</Text>
            <Text accessibilityRole="header" style={{ flexShrink: 1, color: c.foreground, fontSize: 24, fontWeight: "700", letterSpacing: -0.4 }} numberOfLines={1}>
              {spec.title}
            </Text>
            <ProjectPill theme={theme} name={project.name} />
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 14, marginLeft: "auto", zIndex: 30 }}>
            {stage}
            {live}
            <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta }}>edited {ago(now, spec.editedAt)}</Text>
            {showSettle ? (
              <View style={{ zIndex: 30 }}>
                <SettleButton theme={theme} count={settle.length} decide={settleDecide} open={menu === "settle"} onPress={() => setMenu(menu === "settle" ? null : "settle")} />
                {menu === "settle" ? (
                  <Menu theme={theme} onClose={() => setMenu(null)} width={440}>
                    {settleList}
                  </Menu>
                ) : null}
              </View>
            ) : null}
            {next ? <NextButton theme={theme} next={next} onPress={() => go(next.to)} /> : null}
            {moreButton}
          </View>
        </View>
      )}
      {mode === "read" ? (
        <View style={{ marginTop: compact ? 2 : 6 }}>
          <PartTabs theme={theme} tabs={tabs} part={part} onPart={setPart} iconsOnly={narrow} compact={compact} right={narrow ? null : files} />
        </View>
      ) : (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingBottom: 10, borderBottomWidth: 1, borderBottomColor: c.border }}>
          <Pressable accessibilityRole="button" accessibilityLabel="Back to the spec" onPress={() => { setEditing(null); onMode("read"); }} style={({ hovered }: { pressed: boolean; hovered?: boolean }) => ({ flexDirection: "row", alignItems: "center", gap: 4, height: 30, paddingHorizontal: 8, marginLeft: -8, borderRadius: 8, backgroundColor: hovered ? tint(c.foreground, 0.05) : "transparent" })}>
            <LineIcon name="chevron-left" size={15} color={c.foregroundMuted} />
            <Text style={{ color: c.foregroundMuted, fontSize: FONT.body }}>Spec</Text>
          </Pressable>
          <Text style={{ color: c.foreground, fontSize: FONT.body + 1, fontWeight: "700" }}>{MODE_TITLE[mode]}</Text>
        </View>
      )}
    </View>
  );

  let body: ReactNode;
  if (mode === "questions") body = <SpecQuestions theme={theme} spec={spec} compact={compact} />;
  else if (mode === "review") body = <SpecReviewPage theme={theme} spec={spec} review={review} compact={compact} />;
  else if (mode === "edit" && editing) {
    body = (
      <View style={{ flex: 1, padding: pad, gap: 10 }}>
        <TextInput
          accessibilityLabel={`Text of ${spec.path}`}
          multiline
          value={editing.text}
          onChangeText={(text: string) => setEditing({ ...editing, text })}
          autoCapitalize="none"
          autoCorrect={false}
          style={{ flex: 1, minHeight: 320, fontFamily: MONO, fontSize: 13, lineHeight: 20, color: c.foreground, borderWidth: 1, borderColor: c.border, borderRadius: 8, padding: 12, backgroundColor: c.surface1, textAlignVertical: "top" }}
        />
        <View style={{ flexDirection: "row", gap: 8, justifyContent: "flex-end", alignItems: "center" }}>
          <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta, marginRight: "auto" }}>Saves to the file. You commit it.</Text>
          <TextButton theme={theme} label="Cancel" onPress={() => { setEditing(null); onMode("read"); }} />
          <TextButton
            theme={theme}
            strong
            label="Save"
            disabled={busy !== null}
            onPress={() =>
              void run("save", () => save({ projectId: spec.projectId, path: spec.path, text: editing.text, editedAt: editing.editedAt })).then((ok) => {
                if (ok) {
                  setEditing(null);
                  onMode("read");
                }
              })
            }
          />
        </View>
      </View>
    );
  } else if (mode === "changes" && proposal) {
    body = (
      <View style={{ flex: 1, minHeight: 0 }}>
        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: pad, paddingTop: 18, gap: 12 }}>
          {proposal.note ? <Text style={{ color: c.foreground, fontSize: 14, lineHeight: 21, maxWidth: 760 }}>{proposal.note.slice(0, 1200)}</Text> : null}
          <View style={{ borderWidth: 1, borderColor: c.border, borderRadius: 10, overflow: "hidden" }}>
            {proposal.diff.map((line, index) => (
              <View key={index} style={{ flexDirection: "row", paddingHorizontal: 10, paddingVertical: 1, backgroundColor: line.kind === "add" ? tint(c.statusSuccess, 0.12) : line.kind === "del" ? tint(c.statusDanger, 0.1) : "transparent" }}>
                <Text style={{ width: 16, color: line.kind === "add" ? c.statusSuccess : line.kind === "del" ? c.statusDanger : c.foregroundMuted, fontFamily: MONO, fontSize: 12.5 }}>{line.kind === "add" ? "+" : line.kind === "del" ? "−" : " "}</Text>
                <Text selectable style={{ flex: 1, color: line.kind === "same" && line.text.startsWith("… ") ? c.foregroundMuted : c.foreground, fontFamily: MONO, fontSize: 12.5, lineHeight: 19 }}>
                  {line.text || " "}
                </Text>
              </View>
            ))}
          </View>
        </ScrollView>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10, flexWrap: "wrap", paddingHorizontal: pad, paddingVertical: 12, borderTopWidth: 1, borderTopColor: c.border, backgroundColor: c.surface1 }}>
          <Text style={{ flex: 1, minWidth: 160, color: c.foreground, fontSize: FONT.body }}>
            <Text style={{ color: c.statusSuccess, fontWeight: "700" }}>+{proposal.added}</Text>  <Text style={{ color: c.statusDanger, fontWeight: "700" }}>−{proposal.removed}</Text>  {proposal.kind === "edit" ? "Your skill already edited the file. Undo puts it back." : "Nothing is saved until you accept."}
          </Text>
          <TextButton theme={theme} icon={proposal.kind === "edit" ? "undo-2" : "x"} label={proposal.kind === "edit" ? "Undo" : "Discard"} disabled={busy !== null} onPress={() => void run("discard", () => discard({ key: spec.key, proposalId: proposal.id })).then((ok) => ok && onMode("read"))} />
          <TextButton theme={theme} strong icon="check" label={proposal.kind === "edit" ? "Accept" : "Accept and write to spec"} disabled={busy !== null} onPress={() => void run("accept", () => accept({ key: spec.key, proposalId: proposal.id, editedAt: proposal.editedAt })).then((ok) => ok && onMode("read"))} />
        </View>
      </View>
    );
  } else if (part !== "doc") {
    body = (
      <PartView
        theme={theme}
        spec={spec}
        part={part}
        linked={linked}
        error={linkedError}
        open={{ workspaceId: linked?.workspaceId ?? null, openWorkspace }}
        compact={compact}
        narrow={narrow}
        pad={pad}
        onWrote={reloadLinked}
        onPreview={setPreview}
      />
    );
  } else {
    const waits = spec.waitsFor.map((key) => byKey.get(key));
    const unblocks = spec.unblocks.map((key) => byKey.get(key));
    const hintCount = spec.hints.length;
    const mark = (key: string) => (y: number) => {
      positions.current[key] = y;
    };
    const items = outline(spec, { scope: scope?.title ?? null, data: data?.title ?? null, risks: risks?.title ?? null });
    const jump = (key: string) => scroller.current?.scrollTo({ y: Math.max(0, (positions.current[key] ?? 0) - 28), animated: true });
    // Wide panes get a rail right beside the spec; the column keeps a readable width from the left edge.
    const rail = !compact && paneWidth >= RAIL_MIN_PANE;
    const reading = (
      <ScrollView
        ref={scroller}
        style={rail ? { flexGrow: 0, flexShrink: 1, width: WIDE_READ_WIDTH + pad * 2 } : { flex: 1 }}
        scrollEventThrottle={64}
        onScroll={(event) => setScrollY(event.nativeEvent.contentOffset.y)}
        contentContainerStyle={{ paddingHorizontal: pad, paddingBottom: 64 }}
      >
        <View style={{ maxWidth: rail ? WIDE_READ_WIDTH : READ_WIDTH, width: "100%" }}>
          {spec.problems.length > 0 ? (
            <View style={{ marginTop: 18, borderRadius: 10, padding: 12, gap: 6, backgroundColor: tint(c.statusWarning, 0.1) }}>
              {spec.problems.map((problem) => (
                <View key={problem} style={{ flexDirection: "row", gap: 8, alignItems: "flex-start" }}>
                  <Warn theme={theme} size={14} />
                  <Text style={{ flex: 1, color: c.foreground, fontSize: FONT.body }}>{problem}</Text>
                </View>
              ))}
            </View>
          ) : null}

          {spec.questions.length > 0 ? (
            <Section theme={theme} onY={mark("questions")} title={spec.template ? "Open questions and dependencies" : "Open questions"} count={spec.questions.length} first>
              {spec.questions.map((question) => (
                <Gutter key={question.id} theme={theme} id={spec.template && question.id.length <= 6 ? question.id : null} icon={question.dependency ? "lock" : "message-square"} warn compact={compact}>
                  <Text style={{ color: c.foreground, fontSize: 15, fontWeight: "600", lineHeight: 23 }}>{question.text}</Text>
                  {question.options.length > 0 ? (
                    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 6 }}>
                      {question.options.map((option, index) => {
                        const rec = index === question.recommended;
                        return (
                          <Pressable
                            key={`${index}-${option}`}
                            accessibilityRole="button"
                            accessibilityLabel={`${option}${rec ? ", recommended" : ""}. Answer in Open questions`}
                            onPress={() => onMode("questions")}
                            style={({ hovered }: { pressed: boolean; hovered?: boolean }) => ({ flexDirection: "row", alignItems: "center", gap: 6, height: 30, paddingHorizontal: 12, borderRadius: 15, borderWidth: rec ? 1.5 : 1, borderColor: rec ? c.foreground : c.border, backgroundColor: hovered ? tint(c.foreground, 0.04) : c.surface0 })}
                          >
                            {rec ? <LineIcon name="check" size={12} color={c.foreground} /> : null}
                            <Text style={{ color: rec ? c.foreground : c.foregroundMuted, fontSize: FONT.body, fontWeight: rec ? "600" : "400" }}>{option}</Text>
                            {rec ? <Text style={{ color: c.foregroundMuted, fontSize: 11 }}>recommended</Text> : null}
                          </Pressable>
                        );
                      })}
                    </View>
                  ) : null}
                </Gutter>
              ))}
            </Section>
          ) : null}

          <Section theme={theme} onY={mark("goal")} title={spec.template ? "Problem and outcome" : "Goal"} first={spec.questions.length === 0}>
            {spec.goal ? (
              spec.goal.split(/\n\n+/).map((para, index) => (
                <Text key={index} style={prose(c)}>
                  {para}
                </Text>
              ))
            ) : (
              <Text style={[prose(c), { color: c.foregroundMuted }]}>Nothing written yet.</Text>
            )}
          </Section>

          {scope ? (
            <Section theme={theme} onY={mark("scope")} title={scope.title}>
              <MarkdownBlock theme={theme} lines={scope.lines} compact={compact} />
            </Section>
          ) : null}

          <Section theme={theme} onY={mark("stories")} title="User stories" count={spec.stories.length}>
            {spec.stories.length === 0 ? <Text style={[prose(c), { color: c.foregroundMuted }]}>None listed. One agent does the whole spec.</Text> : null}
            {spec.stories.map((story, index) => {
              const body = spec.storyBodies[index] ?? null;
              return (
                <Gutter key={`${index}-${story}`} theme={theme} id={spec.storyIds[index] ?? String(index + 1)} compact={compact}>
                  {body ? <Text style={{ color: c.foreground, fontSize: 15, fontWeight: "600", lineHeight: 24 }}>{story}</Text> : null}
                  <StoryText theme={theme} text={body ?? story} size={15} />
                </Gutter>
              );
            })}
          </Section>

          {spec.requirements.length > 0 ? (
            <Section theme={theme} onY={mark("requirements")} title="Functional requirements" count={spec.requirements.length}>
              {spec.requirements.map((fr, index) => (
                <Gutter key={fr.id + index} theme={theme} id={fr.id} compact={compact}>
                  <Text style={{ color: c.foreground, fontSize: 15, fontWeight: "600", lineHeight: 24 }}>{fr.title}</Text>
                  {fr.text ? <Text style={prose(c)}>{fr.text}</Text> : null}
                  {fr.serves.length > 0 ? <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta, marginTop: 2 }}>Serves {fr.serves.join(", ")}</Text> : null}
                </Gutter>
              ))}
            </Section>
          ) : null}

          {data ? (
            <Section theme={theme} onY={mark("data")} title={data.title}>
              <MarkdownBlock theme={theme} lines={data.lines} compact={compact} />
            </Section>
          ) : null}

          {spec.surfaces.length > 0 ? (
            <Section theme={theme} onY={mark("ui")} title="UI design" count={spec.surfaces.length} note={`${spec.surfaces.filter((ui) => ui.mockup).length} drawn`}>
              {spec.surfaces.map((ui, index) => (
                <Gutter key={ui.id + index} theme={theme} id={ui.id} compact={compact}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <Text style={{ color: c.foreground, fontSize: 15, fontWeight: "600", lineHeight: 24 }}>{ui.title}</Text>
                    {!ui.mockup ? <Text style={{ color: c.statusWarning, fontSize: FONT.meta }}>No mockup yet</Text> : null}
                  </View>
                  {ui.text && ui.mockup ? <Text style={prose(c)}>{ui.text}</Text> : null}
                </Gutter>
              ))}
            </Section>
          ) : null}

          <Section theme={theme} onY={mark("acceptance")} title="Acceptance criteria" count={spec.acceptance.length}>
            {spec.acceptance.length === 0 ? <Text style={[prose(c), { color: c.foregroundMuted }]}>None yet.</Text> : null}
            {spec.acceptance.map((line, index) => {
              const id = spec.acceptIds[index];
              const proof = spec.acceptProof[index] ?? null;
              const covers = spec.acceptCovers[index] ?? [];
              return (
                <Gutter key={`${index}-${line}`} theme={theme} id={id ?? null} box={!id} compact={compact}>
                  <Text style={prose(c)}>{line}</Text>
                  {id ? (
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginTop: 2, flexWrap: "wrap" }}>
                      {covers.length > 0 ? <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta }}>{covers.join(", ")}</Text> : null}
                      <LineIcon name="flask-conical" size={11} color={proof ? c.foregroundMuted : c.statusWarning} />
                      <Text style={{ flexShrink: 1, color: proof ? c.foregroundMuted : c.statusWarning, fontSize: FONT.meta }}>{proof ?? "Not proven yet"}</Text>
                    </View>
                  ) : null}
                </Gutter>
              );
            })}
            {spec.acceptance.length > 0 ? <Text style={{ color: c.foregroundMuted, fontSize: 11.5, marginTop: 6 }}>Mission Control never ticks these. Check them yourself when you review the work.</Text> : null}
          </Section>

          {risks ? (
            <Section theme={theme} onY={mark("risks")} title={risks.title}>
              <MarkdownBlock theme={theme} lines={risks.lines} compact={compact} />
            </Section>
          ) : null}

          {spec.decisions.length > 0 ? (
            <Section theme={theme} onY={mark("decisions")} title={spec.template ? "Resolved" : "Decisions"} count={spec.decisions.length}>
              {spec.decisions.map((decision, index) => (
                <Gutter key={`${index}-${decision}`} theme={theme} id={null} icon="check" done compact={compact}>
                  <Text style={[prose(c), { color: c.foregroundMuted }]}>{decision}</Text>
                </Gutter>
              ))}
            </Section>
          ) : null}

          <Section theme={theme} onY={mark("order")} title="Order">
            {spec.supersededBy ? (
              <>
                <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta }}>Superseded by</Text>
                <LinkRow theme={theme} item={byKey.get(spec.supersededBy)} onPress={() => onSelect(spec.supersededBy as string)} />
              </>
            ) : null}
            <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta }}>Waits for</Text>
            {waits.length === 0 ? <Text style={{ color: c.foreground, fontSize: FONT.body }}>Nothing</Text> : waits.map((other, index) => <LinkRow key={other?.spec.key ?? index} theme={theme} item={other} onPress={() => other && onSelect(other.spec.key)} />)}
            <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta, marginTop: 10 }}>Unblocks</Text>
            {unblocks.length === 0 ? <Text style={{ color: c.foreground, fontSize: FONT.body }}>Nothing</Text> : unblocks.map((other, index) => <LinkRow key={other?.spec.key ?? index} theme={theme} item={other} onPress={() => other && onSelect(other.spec.key)} />)}
          </Section>
          {!rail && hintCount > 0 && !isClosed(spec.status) ? (
            <Pressable accessibilityRole="button" onPress={() => onMode("review")} style={{ flexDirection: "row", gap: 8, alignItems: "center", marginTop: 28 }}>
              <LineIcon name="search" size={13} color={c.statusWarning} />
              <Text style={{ color: c.statusWarning, fontSize: FONT.body }}>{hintCount === 1 ? "1 thing to look at" : `${hintCount} things to look at`} in Review spec</Text>
              <LineIcon name="chevron-right" size={13} color={c.statusWarning} />
            </Pressable>
          ) : null}
        </View>
      </ScrollView>
    );
    body = (
      <View style={{ flex: 1, minHeight: 0, flexDirection: "row", justifyContent: rail ? "center" : "flex-start" }} onLayout={(event) => setPaneWidth(event.nativeEvent.layout.width)}>
        {reading}
        {rail ? (
          <SpecRail
            theme={theme}
            items={items}
            current={currentSection(positions.current, items.map((item) => item.key), scrollY)}
            onJump={jump}
            files={filesBox}
          />
        ) : null}
      </View>
    );
  }
  return (
    <View style={{ flex: 1, minHeight: 0 }} onLayout={(event) => setPageWidth(event.nativeEvent.layout.width)}>
      {header}
      {mode === "read" ? worktree.strip : null}
      {mode === "read" && worktree.diff ? worktree.diff : body}
      {compact && mode === "read" && (showSettle || next) ? (
        <>
          {menu === "settle" ? (
            <>
              <Pressable accessibilityLabel="Close the list" onPress={() => setMenu(null)} style={{ position: "absolute", left: 0, top: 0, right: 0, bottom: 0, zIndex: 40, backgroundColor: "rgba(0,0,0,0.28)" }} />
              <View style={{ position: "absolute", left: 0, right: 0, bottom: barHeight, zIndex: 41, padding: 8, paddingTop: 12, borderTopLeftRadius: 16, borderTopRightRadius: 16, backgroundColor: c.surface0, shadowColor: "#000", shadowOpacity: 0.2, shadowRadius: 20, shadowOffset: { width: 0, height: -6 } }}>
                <Text style={{ color: c.foreground, fontSize: FONT.body + 1, fontWeight: "700", paddingHorizontal: 10, paddingBottom: 4 }}>{settle.length} to settle</Text>
                {settleList}
              </View>
            </>
          ) : null}
          <View onLayout={(event) => setBarHeight(event.nativeEvent.layout.height)} style={{ flexDirection: "row", gap: 8, paddingHorizontal: 12, paddingTop: 10, paddingBottom: 12, borderTopWidth: 1, borderTopColor: c.border, backgroundColor: c.surface0, zIndex: 42 }}>
            {showSettle ? <SettleButton theme={theme} wide count={settle.length} decide={settleDecide} open={menu === "settle"} onPress={() => setMenu(menu === "settle" ? null : "settle")} /> : null}
            {next ? <NextButton theme={theme} next={next} onPress={() => go(next.to)} /> : null}
          </View>
        </>
      ) : null}
      {preview !== null && part === "design" && mode === "read" ? viewer() : null}
    </View>
  );

  function viewer() {
    const items = viewerItems(spec, linked);
    const at = items.findIndex((entry) => entry.frame.path === preview);
    if (at < 0) return null;
    return (
      <SpecDesignViewer
        theme={theme}
        spec={spec}
        items={items}
        index={at}
        onIndex={(index) => setPreview(items[index]?.frame.path ?? null)}
        onClose={() => setPreview(null)}
        compact={compact}
        open={{ workspaceId: linked?.workspaceId ?? null, openWorkspace }}
      />
    );
  }
}
