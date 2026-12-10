/**
 * The spec page: header with Open questions, Refactor and Review spec; then the spec itself
 * (facts, lifecycle, goal, user stories, acceptance, open questions, decisions, order) or one of
 * its modes: answering questions, reviewing it, the agent's proposed changes, or the raw file.
 *
 * Writes only through RPCs you click: status, Save, Resolve, Accept. Refactor sends a fixed request
 * to the spec agent; its answer comes back as a proposal you accept or discard.
 */
import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { ScrollView, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useEffect, useRef, useState, type ReactNode } from "react";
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
  type SpecStatus,
} from "../shared/specs";
import { FONT, LineIcon, MONO, formatElapsed, tint } from "./parts";
import { MarkdownBlock, ProjectDot, SpecGlyph, StageGlyph, StoryText, TextButton, Warn, ago, extraFor, useAction } from "./spec-parts";
import { coverage, currentSection, outline, type CoverageRow, type OutlineItem } from "./spec-outline";
import { SpecQuestions } from "./spec-questions";
import { SpecReviewPage } from "./spec-review";
import { PartStrip, PartView, useLinked } from "./spec-linked";
import type { Part } from "./spec-linked-model";

export type PageMode = "read" | "questions" | "review" | "changes" | "edit";

const LIFECYCLE: SpecStatus[] = ["draft", "review", "approved", "implementing", "done"];
const REFACTORS: SpecAsk[] = ["split", "testable", "gaps"];

type Item = { spec: SpecEntry; project: SpecProject };

/** The reading measure: about 75 characters at 15 px. */
const READ_WIDTH = 700;
/** With the rail beside it the column may run a little wider; prose stays near 85 characters. */
const WIDE_READ_WIDTH = 780;
/** Pane width (the spec page, without the navigator or chat) from which the rail shows. */
const RAIL_MIN_PANE = 1000;
const RAIL_WIDTH = 272;

/** One coverage row: a square per id, filled when it joins up, hollow with a warning edge when not. */
function CoverageLine({ theme, row, onPress }: { theme: PluginTheme; row: CoverageRow; onPress: () => void }) {
  const c = theme.colors;
  const ok = row.cells.filter((cell) => cell.ok).length;
  const all = ok === row.cells.length;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${row.label}: ${ok} of ${row.cells.length}. ${row.cells.filter((cell) => !cell.ok).map((cell) => cell.why).join(". ")}`} onPress={onPress} style={{ gap: 6 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        {all ? <LineIcon name="check" size={12} color={c.statusSuccess} /> : <LineIcon name="circle" size={11} color={c.statusWarning} />}
        <Text style={{ flex: 1, color: c.foreground, fontSize: FONT.meta }}>{row.label}</Text>
        <Text style={{ color: all ? c.foregroundMuted : c.statusWarning, fontSize: FONT.meta, fontVariant: ["tabular-nums"], fontWeight: all ? "400" : "600" }}>
          {ok}/{row.cells.length}
        </Text>
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 3, paddingLeft: 18 }}>
        {row.cells.map((cell) => (
          <View key={cell.id} {...({ title: cell.why } as object)} style={{ width: 11, height: 11, borderRadius: 3, backgroundColor: cell.ok ? tint(c.statusSuccess, 0.75) : "transparent", borderWidth: cell.ok ? 0 : 1.5, borderColor: c.statusWarning }} />
        ))}
      </View>
    </Pressable>
  );
}

/** Beside the spec on a wide pane: where you are in it, and what still doesn't join up. */
function SpecRail({ theme, items, current, rows, open, hints, onJump, onResolve, onReview }: { theme: PluginTheme; items: OutlineItem[]; current: string | null; rows: CoverageRow[]; open: number; hints: number; onJump: (key: string) => void; onResolve: () => void; onReview: () => void }) {
  const c = theme.colors;
  const label = { color: c.foregroundMuted, fontSize: 11.5, fontWeight: "600" as const, marginBottom: 4 };
  return (
    <ScrollView style={{ width: RAIL_WIDTH, flexGrow: 0, borderLeftWidth: 1, borderLeftColor: c.border }} contentContainerStyle={{ padding: 20, gap: 26 }}>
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
      {rows.length > 0 ? (
        <View style={{ gap: 14 }}>
          <Text style={label}>Joins up</Text>
          {rows.map((row) => (
            <CoverageLine key={row.key} theme={theme} row={row} onPress={() => onJump(row.key)} />
          ))}
        </View>
      ) : null}
      {open > 0 || hints > 0 ? (
        <View style={{ gap: 8 }}>
          <Text style={label}>Before approval</Text>
          {open > 0 ? (
            <Pressable accessibilityRole="button" onPress={onResolve} style={({ hovered }: { pressed: boolean; hovered?: boolean }) => ({ flexDirection: "row", alignItems: "center", gap: 8, padding: 10, borderRadius: 9, borderWidth: 1, borderColor: tint(c.statusWarning, 0.45), backgroundColor: hovered ? tint(c.statusWarning, 0.12) : tint(c.statusWarning, 0.06) })}>
              <LineIcon name="message-square" size={14} color={c.statusWarning} />
              <Text style={{ flex: 1, color: c.foreground, fontSize: FONT.body }}>{open === 1 ? "1 open question" : `${open} open questions`}</Text>
              <Text style={{ color: c.foreground, fontSize: FONT.meta, fontWeight: "600" }}>Resolve</Text>
            </Pressable>
          ) : null}
          {hints > 0 ? (
            <Pressable accessibilityRole="button" onPress={onReview} style={({ hovered }: { pressed: boolean; hovered?: boolean }) => ({ flexDirection: "row", alignItems: "center", gap: 8, padding: 10, borderRadius: 9, borderWidth: 1, borderColor: c.border, backgroundColor: hovered ? tint(c.foreground, 0.04) : "transparent" })}>
              <LineIcon name="search" size={14} color={c.foregroundMuted} />
              <Text style={{ flex: 1, color: c.foreground, fontSize: FONT.body }}>{hints === 1 ? "1 thing to look at" : `${hints} things to look at`}</Text>
              <Text style={{ color: c.foreground, fontSize: FONT.meta, fontWeight: "600" }}>Review</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </ScrollView>
  );
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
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

/** Draft to done as five small dots, the current one filled; the words are in the status menu. */
function MiniLifecycle({ theme, spec }: { theme: PluginTheme; spec: SpecEntry }) {
  const c = theme.colors;
  if (spec.status === "cancelled") return null;
  const at = LIFECYCLE.indexOf(spec.status);
  return (
    <View accessible accessibilityLabel={`Step ${at + 1} of ${LIFECYCLE.length}: ${SPEC_STATUS_LABEL[spec.status]}`} style={{ flexDirection: "row", alignItems: "center", gap: 3 }}>
      {LIFECYCLE.map((status, index) => (
        <View key={status} style={{ width: index === at ? 14 : 6, height: 6, borderRadius: 3, backgroundColor: index < at ? c.statusSuccess : index === at ? c.foreground : c.border }} />
      ))}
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

function Menu({ theme, onClose, children }: { theme: PluginTheme; onClose: () => void; children: ReactNode }) {
  const c = theme.colors;
  return (
    <>
      <Pressable accessibilityLabel="Close menu" onPress={onClose} style={{ position: "fixed" as never, left: 0, top: 0, right: 0, bottom: 0, zIndex: 20 }} />
      <View style={{ position: "absolute", top: 38, right: 0, zIndex: 21, minWidth: 260, padding: 6, borderRadius: 10, borderWidth: 1, borderColor: c.border, backgroundColor: c.surface0, shadowColor: "#000", shadowOpacity: 0.18, shadowRadius: 18, shadowOffset: { width: 0, height: 8 } }}>{children}</View>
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
  const [menu, setMenu] = useState<"refactor" | "status" | null>(null);
  // The reading view's side rail: where each section starts, how far you've scrolled, how wide the pane is.
  const scroller = useRef<NativeScrollView | null>(null);
  const positions = useRef<Record<string, number>>({});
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
  // The parts strip under the title: the whole spec, or one of its six parts.
  const [part, setPart] = useState<Part>("doc");
  useEffect(() => setPart("doc"), [spec.key]);
  const { linked, error: linkedError, reload: reloadLinked } = useLinked(spec);


  const pad = compact ? 14 : 32;
  const proposal = chat?.who === "spec" ? chat.proposal : null;
  const moved = spec.status !== spec.fileStatus;
  const meta = spec.meta;
  const metaItems: { icon: Parameters<typeof LineIcon>[0]["name"]; label: string; text: string; warn?: boolean }[] = [];
  if (spec.template || meta.approvedBy) {
    metaItems.push(meta.approvedBy ? { icon: "check", label: "Approved by", text: meta.approvedBy } : { icon: "shield", label: "Approved by", text: "not approved", warn: spec.fileStatus === "approved" });
  }
  if (meta.brief) metaItems.push({ icon: "file", label: "Brief", text: meta.brief });
  if (meta.design.length > 0 || meta.designApproved) metaItems.push({ icon: "eye", label: "Design", text: `${meta.design.length === 1 ? "1 file" : `${meta.design.length} files`}${meta.designApproved ? `, approved ${meta.designApproved}` : ", not approved"}` });
  if (meta.contract) metaItems.push({ icon: "arrow-left-right", label: "Contract", text: meta.contract });
  if (meta.prd) metaItems.push({ icon: "files", label: "PRD", text: meta.prd });
  if (meta.designSystem && spec.surfaces.length > 0) metaItems.push({ icon: "columns-3", label: "Design system", text: meta.designSystem });
  const metaLine =
    metaItems.length > 0 ? (
      <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: 16, rowGap: 4, marginTop: 10 }}>
        {metaItems.map((item) => (
          <View key={item.label} accessible accessibilityLabel={`${item.label}: ${item.text}`} style={{ flexDirection: "row", alignItems: "center", gap: 5, maxWidth: "100%" }}>
            <LineIcon name={item.icon} size={11} color={item.warn ? c.statusWarning : c.foregroundMuted} />
            <Text numberOfLines={1} style={{ flexShrink: 1, color: item.warn ? c.statusWarning : c.foregroundMuted, fontSize: FONT.meta }}>
              {item.label} <Text style={{ color: item.warn ? c.statusWarning : c.foreground }}>{item.text}</Text>
            </Text>
          </View>
        ))}
      </View>
    ) : null;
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

  const header = (
    <View style={{ paddingHorizontal: pad, paddingTop: compact ? 12 : 20, paddingBottom: 14, gap: 8, borderBottomWidth: mode === "read" ? 0 : 1, borderBottomColor: c.border, zIndex: 10 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        {onBack ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Back to specs" onPress={onBack} style={{ flexDirection: "row", alignItems: "center", marginLeft: -4 }}>
            <LineIcon name="chevron-left" size={16} color={c.foregroundMuted} />
            <Text style={{ color: c.foregroundMuted, fontSize: FONT.body }}>Specs</Text>
          </Pressable>
        ) : null}
        <ProjectDot name={project.name} size={8} />
        <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta }}>{project.name}</Text>
        {spec.scope ? <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta }}>/  Module {spec.scope}</Text> : null}
        <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta }}>/</Text>
        <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta, fontFamily: MONO }} numberOfLines={1}>
          {spec.file}
        </Text>
        <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta }}>edited {ago(now, spec.editedAt)}</Text>
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 16, rowGap: 10 }}>
        <Text style={{ flexGrow: 1, flexShrink: 1, flexBasis: 280, color: c.foreground, fontSize: compact ? 22 : 28, fontWeight: "700", letterSpacing: -0.4 }} numberOfLines={2}>
          <Text style={{ color: c.foregroundMuted, fontWeight: "500" }}>{spec.num} </Text>
          {spec.title}
        </Text>
        <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap", flexShrink: 1, maxWidth: "100%" }}>
          <TextButton theme={theme} icon="message-square" label={compact ? "Questions" : "Open questions"} badge={spec.questions.length || undefined} on={mode === "questions"} onPress={() => onMode(mode === "questions" ? "read" : "questions")} />
          <View style={{ zIndex: 30 }}>
            <TextButton theme={theme} icon="list-tree" label="Refactor" on={menu === "refactor"} onPress={() => setMenu(menu === "refactor" ? null : "refactor")} accessibilityLabel="Refactor this spec with the spec agent">
              <LineIcon name="chevron-down" size={13} color={c.foregroundMuted} />
            </TextButton>
            {menu === "refactor" ? (
              <Menu theme={theme} onClose={() => setMenu(null)}>
                {REFACTORS.map((key) => (
                  <MenuItem
                    key={key}
                    theme={theme}
                    icon={REFACTOR_ICON[key]}
                    label={SPEC_ASKS[key]}
                    detail={REFACTOR_DETAIL[key]}
                    onPress={() => {
                      setMenu(null);
                      void run(key, async () => {
                        const result = await ask({ key: spec.key, ask: key });
                        return result.ok ? { ok: true, message: "Asked the spec agent. Its proposal shows beside the spec, not saved until you accept." } : result;
                      });
                    }}
                  />
                ))}
                <View style={{ height: 1, backgroundColor: c.border, marginVertical: 4 }} />
                <MenuItem
                  theme={theme}
                  icon="pencil"
                  label="Edit the file yourself"
                  detail={spec.path}
                  onPress={() => {
                    setMenu(null);
                    void startEdit();
                  }}
                />
              </Menu>
            ) : null}
          </View>
          <TextButton theme={theme} icon="eye" label={compact ? "Review" : "Review spec"} strong={mode !== "review"} on={mode === "review"} onPress={() => onMode(mode === "review" ? "read" : "review")} />
        </View>
      </View>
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
            <Text style={{ color: c.statusSuccess, fontWeight: "700" }}>+{proposal.added}</Text>  <Text style={{ color: c.statusDanger, fontWeight: "700" }}>−{proposal.removed}</Text>  Nothing is saved until you accept.
          </Text>
          <TextButton theme={theme} icon="x" label="Discard" disabled={busy !== null} onPress={() => void run("discard", () => discard({ key: spec.key, proposalId: proposal.id })).then((ok) => ok && onMode("read"))} />
          <TextButton theme={theme} strong icon="check" label="Accept and write to spec" disabled={busy !== null} onPress={() => void run("accept", () => accept({ key: spec.key, proposalId: proposal.id, editedAt: proposal.editedAt })).then((ok) => ok && onMode("read"))} />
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
        pad={pad}
        onPart={setPart}
        onWrote={reloadLinked}
      />
    );
  } else {
    const waits = spec.waitsFor.map((key) => byKey.get(key));
    const unblocks = spec.unblocks.map((key) => byKey.get(key));
    const hintCount = spec.hints.length;
    const counts = [
      spec.stories.length > 0 ? plural(spec.stories.length, "story", "stories") : null,
      spec.requirements.length > 0 ? plural(spec.requirements.length, "requirement", "requirements") : null,
      spec.acceptance.length > 0 ? plural(spec.acceptance.length, "criterion", "criteria") : null,
      spec.questions.length > 0 ? plural(spec.questions.length, "open question", "open questions") : null,
    ].filter(Boolean) as string[];
    const mark = (key: string) => (y: number) => {
      positions.current[key] = y;
    };
    const items = outline(spec, { scope: scope?.title ?? null, data: data?.title ?? null, risks: risks?.title ?? null });
    const jump = (key: string) => scroller.current?.scrollTo({ y: Math.max(0, (positions.current[key] ?? 0) - 12), animated: true });
    // Wide panes get a rail beside the spec; the column stays a readable width and sits centred.
    const rail = !compact && paneWidth >= RAIL_MIN_PANE;
    const reading = (
      <ScrollView
        ref={scroller}
        style={{ flex: 1 }}
        scrollEventThrottle={64}
        onScroll={(event) => setScrollY(event.nativeEvent.contentOffset.y)}
        contentContainerStyle={{ paddingHorizontal: pad, paddingBottom: 64, alignItems: rail ? "center" : "stretch" }}
      >
        <View style={{ maxWidth: rail ? WIDE_READ_WIDTH : READ_WIDTH, width: "100%" }}>
          {/* One quiet line about the spec; the spec itself starts right below. */}
          <View style={{ flexDirection: "row", gap: 12, flexWrap: "wrap", alignItems: "center", zIndex: 5 }}>
            <View style={{ zIndex: 6 }}>
              <Pressable accessibilityRole="button" accessibilityLabel={`Status ${SPEC_STATUS_LABEL[spec.status]}. Change`} onPress={() => setMenu(menu === "status" ? null : "status")}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6, height: 26, paddingHorizontal: 9, borderRadius: 13, backgroundColor: c.surface2 }}>
                  <SpecGlyph theme={theme} status={spec.status} size={13} />
                  <Text style={{ color: c.foreground, fontSize: FONT.meta, fontWeight: "600" }}>{SPEC_STATUS_LABEL[spec.status]}</Text>
                  {moved ? <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta }}>file says {SPEC_STATUS_LABEL[spec.fileStatus].toLowerCase()}</Text> : null}
                  <LineIcon name="chevron-down" size={12} color={c.foregroundMuted} />
                </View>
              </Pressable>
              {menu === "status" ? (
                <View style={{ position: "absolute", top: 34, left: 0, zIndex: 21, minWidth: 200, padding: 6, borderRadius: 10, borderWidth: 1, borderColor: c.border, backgroundColor: c.surface0, shadowColor: "#000", shadowOpacity: 0.18, shadowRadius: 18, shadowOffset: { width: 0, height: 8 } }}>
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
                  <Text style={{ color: c.foregroundMuted, fontSize: 11.5, padding: 8, maxWidth: 240 }}>Writes the status line. Back to draft or review clears approved_by. You commit it.</Text>
                </View>
              ) : null}
            </View>
            <MiniLifecycle theme={theme} spec={spec} />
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
            {counts.length > 0 && !compact ? <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta }}>{counts.join(", ")}</Text> : null}
          </View>
          {metaLine}

          {proposal ? (
            <Pressable accessibilityRole="button" onPress={() => onMode("changes")} style={({ hovered }: { pressed: boolean; hovered?: boolean }) => ({ flexDirection: "row", alignItems: "center", gap: 10, marginTop: 18, padding: 12, borderRadius: 10, borderWidth: 1, borderColor: tint(c.accent, 0.5), backgroundColor: hovered ? tint(c.accent, 0.12) : tint(c.accent, 0.07) })}>
              <LineIcon name="files" size={16} color={c.accent} />
              <Text style={{ flex: 1, color: c.foreground, fontSize: FONT.body }}>
                The spec agent proposed changes: <Text style={{ color: c.statusSuccess, fontWeight: "700" }}>+{proposal.added}</Text> <Text style={{ color: c.statusDanger, fontWeight: "700" }}>−{proposal.removed}</Text>
              </Text>
              <Text style={{ color: c.foreground, fontSize: FONT.body, fontWeight: "600" }}>See changes</Text>
            </Pressable>
          ) : null}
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

          <Section theme={theme} onY={mark("goal")} title={spec.template ? "Problem and outcome" : "Goal"} first>
            {spec.goal ? (
              spec.goal.split(/\n\n+/).map((para, index) => (
                <Text key={index} style={[prose(c), index === 0 ? { fontSize: compact ? 16 : 17, lineHeight: compact ? 26 : 28 } : null]}>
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

          {spec.questions.length > 0 ? (
            <Section theme={theme} onY={mark("questions")} title={spec.template ? "Open questions and dependencies" : "Open questions"} count={spec.questions.length} right={<TextButton theme={theme} label={`Resolve ${spec.questions.length}`} onPress={() => onMode("questions")} />}>
              {spec.questions.map((question) => (
                <Gutter key={question.id} theme={theme} id={spec.template && question.id.length <= 6 ? question.id : null} icon={question.dependency ? "lock" : "message-square"} warn compact={compact}>
                  <Text style={prose(c)}>{question.text}</Text>
                  {question.recommended !== null ? <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta, marginTop: 2 }}>Recommended: {question.options[question.recommended]}</Text> : null}
                </Gutter>
              ))}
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
      <View style={{ flex: 1, minHeight: 0, flexDirection: "row" }} onLayout={(event) => setPaneWidth(event.nativeEvent.layout.width)}>
        {reading}
        {rail ? (
          <SpecRail
            theme={theme}
            items={items}
            current={currentSection(positions.current, items.map((item) => item.key), scrollY)}
            rows={coverage(spec)}
            open={spec.questions.length}
            hints={isClosed(spec.status) ? 0 : spec.hints.length}
            onJump={jump}
            onResolve={() => onMode("questions")}
            onReview={() => onMode("review")}
          />
        ) : null}
      </View>
    );
  }
  return (
    <View style={{ flex: 1, minHeight: 0 }}>
      {header}
      {mode === "read" ? (
        <View style={{ paddingHorizontal: compact ? 0 : pad - 12 }}>
          <PartStrip theme={theme} spec={spec} linked={linked} part={part} onPart={setPart} compact={compact} />
        </View>
      ) : null}
      {body}
    </View>
  );
}
