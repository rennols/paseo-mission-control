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
import { useEffect, useState, type ReactNode } from "react";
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
import { IdChip, MarkdownBlock, ProjectDot, SpecGlyph, StageGlyph, StoryText, TextButton, Warn, ago, extraFor, useAction } from "./spec-parts";
import { SpecQuestions } from "./spec-questions";
import { SpecReviewPage } from "./spec-review";

export type PageMode = "read" | "questions" | "review" | "changes" | "edit";

const LIFECYCLE: SpecStatus[] = ["draft", "review", "approved", "implementing", "done"];
const REFACTORS: SpecAsk[] = ["split", "testable", "gaps"];

type Item = { spec: SpecEntry; project: SpecProject };

function Fact({ theme, children, label }: { theme: PluginTheme; children: ReactNode; label?: string }) {
  const c = theme.colors;
  return (
    <View accessible={!!label} accessibilityLabel={label} style={{ flexDirection: "row", alignItems: "center", gap: 6, height: 28, paddingHorizontal: 10, borderRadius: 14, backgroundColor: c.surface2 }}>
      {children}
    </View>
  );
}

function Heading({ theme, children, right }: { theme: PluginTheme; children: ReactNode; right?: ReactNode }) {
  const c = theme.colors;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 10, marginTop: 22, marginBottom: 8 }}>
      <Text accessibilityRole="header" style={{ color: c.foreground, fontSize: 15, fontWeight: "650" as never }}>
        {children}
      </Text>
      {right}
    </View>
  );
}

/** Draft → Ready → Implementing → Review → Done, with where this spec is. */
function Lifecycle({ theme, spec, compact }: { theme: PluginTheme; spec: SpecEntry; compact: boolean }) {
  const c = theme.colors;
  const at = spec.status === "cancelled" ? -1 : LIFECYCLE.indexOf(spec.status);
  return (
    <View accessible accessibilityLabel={`Lifecycle: ${SPEC_STATUS_LABEL[spec.status]}`} style={{ flexDirection: "row", alignItems: "center", marginTop: 18 }}>
      {LIFECYCLE.map((status, index) => {
        const past = at >= 0 && index < at;
        const now = index === at;
        return (
          <View key={status} style={{ flex: 1, gap: 6 }}>
            <View style={{ flexDirection: "row", alignItems: "center" }}>
              <View style={{ width: now ? 12 : 9, height: now ? 12 : 9, borderRadius: 6, backgroundColor: past ? c.statusSuccess : now ? c.foreground : "transparent", borderWidth: past || now ? 0 : 1.5, borderColor: c.border }} />
              {index < LIFECYCLE.length - 1 ? <View style={{ flex: 1, height: 2, marginHorizontal: 4, borderRadius: 1, backgroundColor: past ? tint(c.statusSuccess, 0.6) : c.border }} /> : null}
            </View>
            <Text numberOfLines={1} style={{ color: now ? c.foreground : c.foregroundMuted, fontSize: compact ? 11 : FONT.meta, fontWeight: now ? "700" : "500", opacity: compact && !now ? 0 : 1 }}>
              {SPEC_STATUS_LABEL[status]}
            </Text>
          </View>
        );
      })}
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
};
const REFACTOR_ICON: Record<SpecAsk, Parameters<typeof LineIcon>[0]["name"]> = { split: "list-tree", testable: "flask-conical", gaps: "search", recommend: "message-square" };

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
  const [editing, setEditing] = useState<{ text: string; editedAt: number } | null>(null);
  useEffect(() => {
    setMenu(null);
    setEditing(null);
  }, [spec.key]);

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
  const metaRow =
    metaItems.length > 0 ? (
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 16 }}>
        {metaItems.map((item) => (
          <View key={item.label} accessible accessibilityLabel={`${item.label}: ${item.text}`} style={{ flexDirection: "row", alignItems: "center", gap: 6, maxWidth: "100%", height: 26, paddingHorizontal: 9, borderRadius: 7, borderWidth: 1, borderColor: item.warn ? tint(c.statusWarning, 0.5) : c.border }}>
            <LineIcon name={item.icon} size={12} color={item.warn ? c.statusWarning : c.foregroundMuted} />
            <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta }}>{item.label}</Text>
            <Text numberOfLines={1} style={{ flexShrink: 1, color: item.warn ? c.statusWarning : c.foreground, fontSize: FONT.meta, fontWeight: "600" }}>
              {item.text}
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
  } else {
    const waits = spec.waitsFor.map((key) => byKey.get(key));
    const unblocks = spec.unblocks.map((key) => byKey.get(key));
    const hintCount = spec.hints.length;
    body = (
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: pad, paddingBottom: 40 }}>
        <View style={{ maxWidth: 780 }}>
          <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap", alignItems: "center", zIndex: 5 }}>
            <View style={{ zIndex: 6 }}>
              <Pressable accessibilityRole="button" accessibilityLabel={`Status ${SPEC_STATUS_LABEL[spec.status]}. Change`} onPress={() => setMenu(menu === "status" ? null : "status")}>
                <Fact theme={theme}>
                  <SpecGlyph theme={theme} status={spec.status} size={14} />
                  <Text style={{ color: c.foreground, fontSize: FONT.meta, fontWeight: "600" }}>{SPEC_STATUS_LABEL[spec.status]}</Text>
                  {moved ? <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta }}>file says {SPEC_STATUS_LABEL[spec.fileStatus].toLowerCase()}</Text> : null}
                  <LineIcon name="chevron-down" size={12} color={c.foregroundMuted} />
                </Fact>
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
            {spec.stage ? (
              <Fact theme={theme} label={`${SPEC_STAGE_LABEL[spec.stage]}${spec.stageSince ? ` for ${formatElapsed(now - spec.stageSince)}` : ""}`}>
                <StageGlyph theme={theme} stage={spec.stage} size={14} />
                <Text style={{ color: c.foreground, fontSize: FONT.meta, fontWeight: "600" }}>{SPEC_STAGE_LABEL[spec.stage]}</Text>
                {spec.stageSince ? <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta }}>{formatElapsed(now - spec.stageSince)}</Text> : null}
              </Fact>
            ) : null}
            <Fact theme={theme} label={`${spec.stories.length} user stories`}>
              <LineIcon name="user-round" size={13} color={c.foregroundMuted} />
              <Text style={{ color: c.foreground, fontSize: FONT.meta, fontWeight: "600" }}>{spec.stories.length}</Text>
            </Fact>
            {spec.requirements.length > 0 ? (
              <Fact theme={theme} label={`${spec.requirements.length} functional requirements`}>
                <LineIcon name="list" size={13} color={c.foregroundMuted} />
                <Text style={{ color: c.foreground, fontSize: FONT.meta, fontWeight: "600" }}>{spec.requirements.length}</Text>
              </Fact>
            ) : null}
            <Fact theme={theme} label={`${spec.acceptance.length} acceptance lines`}>
              <LineIcon name="check" size={13} color={c.foregroundMuted} />
              <Text style={{ color: c.foreground, fontSize: FONT.meta, fontWeight: "600" }}>{spec.acceptance.length}</Text>
            </Fact>
            {spec.waitsFor.length > 0 ? (
              <Fact theme={theme} label={`Waits for ${spec.waitsFor.length}`}>
                <LineIcon name="lock" size={12} color={c.foregroundMuted} />
                <Text style={{ color: c.foreground, fontSize: FONT.meta, fontWeight: "600" }}>{spec.waitsFor.length}</Text>
              </Fact>
            ) : null}
            {spec.prs.map((pr) => (
              <Fact key={pr.label} theme={theme} label={`Pull request ${pr.label}${pr.merged ? ", merged" : ""}`}>
                <LineIcon name={pr.merged ? "git-merge" : "git-pull-request"} size={13} color={pr.merged ? c.statusSuccess : c.accent} />
                <Text style={{ color: c.foreground, fontSize: FONT.meta, fontFamily: MONO, fontWeight: "600" }}>{pr.label}</Text>
              </Fact>
            ))}
          </View>
          {spec.status !== "cancelled" ? <Lifecycle theme={theme} spec={spec} compact={compact} /> : null}
          {metaRow}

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
          {hintCount > 0 && !isClosed(spec.status) ? (
            <Pressable accessibilityRole="button" onPress={() => onMode("review")} style={{ flexDirection: "row", gap: 8, alignItems: "center", marginTop: 14 }}>
              <LineIcon name="search" size={13} color={c.statusWarning} />
              <Text style={{ color: c.statusWarning, fontSize: FONT.body }}>{hintCount === 1 ? "1 thing to look at" : `${hintCount} things to look at`} while reviewing</Text>
              <LineIcon name="chevron-right" size={13} color={c.statusWarning} />
            </Pressable>
          ) : null}

          <Heading theme={theme}>{spec.template ? "Problem and outcome" : "Goal"}</Heading>
          <Text style={{ color: spec.goal ? c.foreground : c.foregroundMuted, fontSize: 15, lineHeight: 24 }}>{spec.goal ?? "Nothing written yet."}</Text>

          {scope ? (
            <>
              <Heading theme={theme}>{scope.title}</Heading>
              <MarkdownBlock theme={theme} lines={scope.lines} compact={compact} />
            </>
          ) : null}

          <Heading theme={theme} right={<Text style={{ color: c.foregroundMuted, fontSize: FONT.meta }}>{spec.stories.length}</Text>}>
            User stories
          </Heading>
          {spec.stories.length === 0 ? <Text style={{ color: c.foregroundMuted, fontSize: FONT.body }}>None listed. One agent does the whole spec.</Text> : null}
          {spec.stories.map((story, index) => {
            const body = spec.storyBodies[index] ?? null;
            return (
              <View key={`${index}-${story}`} style={{ flexDirection: "row", gap: 12, paddingVertical: 10, borderTopWidth: index === 0 ? 0 : 1, borderTopColor: c.border }}>
                {spec.storyIds[index] ? (
                  <View style={{ paddingTop: 2 }}>
                    <IdChip theme={theme} id={spec.storyIds[index] as string} />
                  </View>
                ) : (
                  <Text style={{ width: 20, color: c.foregroundMuted, fontSize: 13, fontFamily: MONO, paddingTop: 2 }}>{index + 1}</Text>
                )}
                <View style={{ flex: 1, gap: 3 }}>
                  {body ? <Text style={{ color: c.foreground, fontSize: 14, fontWeight: "600" }}>{story}</Text> : null}
                  <StoryText theme={theme} text={body ?? story} />
                </View>
              </View>
            );
          })}

          {spec.requirements.length > 0 ? (
            <>
              <Heading theme={theme} right={<Text style={{ color: c.foregroundMuted, fontSize: FONT.meta }}>{spec.requirements.length}</Text>}>
                Functional requirements
              </Heading>
              {spec.requirements.map((fr, index) => (
                <View key={fr.id + index} style={{ gap: 4, paddingVertical: 10, borderTopWidth: index === 0 ? 0 : 1, borderTopColor: c.border }}>
                  <View style={{ flexDirection: "row", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                    <IdChip theme={theme} id={fr.id} tone="strong" />
                    <Text style={{ color: c.foreground, fontSize: 14, fontWeight: "600" }}>{fr.title}</Text>
                    {fr.serves.length > 0 ? <LineIcon name="arrow-right" size={11} color={c.foregroundMuted} /> : null}
                    {fr.serves.map((id) => (
                      <IdChip key={id} theme={theme} id={id} />
                    ))}
                  </View>
                  {fr.text ? <Text style={{ color: c.foreground, fontSize: 13.5, lineHeight: 20 }}>{fr.text}</Text> : null}
                </View>
              ))}
            </>
          ) : null}

          {data ? (
            <>
              <Heading theme={theme}>{data.title}</Heading>
              <MarkdownBlock theme={theme} lines={data.lines} compact={compact} />
            </>
          ) : null}

          {spec.surfaces.length > 0 ? (
            <>
              <Heading theme={theme} right={<Text style={{ color: c.foregroundMuted, fontSize: FONT.meta }}>{spec.surfaces.filter((ui) => ui.mockup).length} of {spec.surfaces.length} drawn</Text>}>
                UI design
              </Heading>
              {spec.surfaces.map((ui, index) => (
                <View key={ui.id + index} style={{ gap: 4, paddingVertical: 8 }}>
                  <View style={{ flexDirection: "row", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                    <IdChip theme={theme} id={ui.id} tone="strong" />
                    <Text style={{ color: c.foreground, fontSize: 14, fontWeight: "600" }}>{ui.title}</Text>
                    <IdChip theme={theme} id={ui.mockup ? "Mockup" : "No mockup yet"} tone={ui.mockup ? "plain" : "warn"} />
                  </View>
                  {ui.text && ui.mockup ? <Text style={{ color: c.foreground, fontSize: 13.5, lineHeight: 20 }}>{ui.text}</Text> : null}
                </View>
              ))}
            </>
          ) : null}

          <Heading theme={theme} right={<Text style={{ color: c.foregroundMuted, fontSize: FONT.meta }}>{spec.acceptance.length}</Text>}>
            Acceptance criteria
          </Heading>
          {spec.acceptance.length === 0 ? <Text style={{ color: c.foregroundMuted, fontSize: FONT.body }}>None yet.</Text> : null}
          {spec.acceptance.map((line, index) => {
            const id = spec.acceptIds[index];
            const proof = spec.acceptProof[index] ?? null;
            return (
              <View key={`${index}-${line}`} style={{ flexDirection: "row", gap: 10, paddingVertical: 5 }}>
                {id ? (
                  <View style={{ paddingTop: 2 }}>
                    <IdChip theme={theme} id={id} />
                  </View>
                ) : (
                  <View style={{ width: 15, height: 15, marginTop: 3, borderRadius: 4, borderWidth: 1.5, borderColor: c.border }} />
                )}
                <View style={{ flex: 1, gap: 3 }}>
                  <Text style={{ color: c.foreground, fontSize: 14, lineHeight: 22 }}>{line}</Text>
                  {id ? (
                    <View style={{ flexDirection: "row", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                      {(spec.acceptCovers[index] ?? []).map((ref) => (
                        <IdChip key={ref} theme={theme} id={ref} />
                      ))}
                      <LineIcon name="flask-conical" size={12} color={proof ? c.foregroundMuted : c.statusWarning} />
                      <Text style={{ flex: 1, color: proof ? c.foregroundMuted : c.statusWarning, fontSize: FONT.meta }}>{proof ?? "Not proven yet"}</Text>
                    </View>
                  ) : null}
                </View>
              </View>
            );
          })}
          {spec.acceptance.length > 0 ? <Text style={{ color: c.foregroundMuted, fontSize: 11.5, marginTop: 4 }}>Mission Control never ticks these. Check them yourself when you review the work.</Text> : null}

          {risks ? (
            <>
              <Heading theme={theme}>{risks.title}</Heading>
              <MarkdownBlock theme={theme} lines={risks.lines} compact={compact} />
            </>
          ) : null}

          {spec.questions.length > 0 ? (
            <>
              <Heading theme={theme} right={<TextButton theme={theme} label={`Resolve ${spec.questions.length}`} onPress={() => onMode("questions")} />}>
                {spec.template ? "Open questions and dependencies" : "Open questions"}
              </Heading>
              {spec.questions.map((question) => (
                <View key={question.id} style={{ flexDirection: "row", gap: 10, paddingVertical: 4 }}>
                  {spec.template ? (
                    <View style={{ paddingTop: 2 }}>
                      <IdChip theme={theme} id={question.id} tone="warn" />
                    </View>
                  ) : (
                    <LineIcon name={question.dependency ? "lock" : "message-square"} size={14} color={c.foregroundMuted} />
                  )}
                  <Text style={{ flex: 1, color: c.foreground, fontSize: 14, lineHeight: 21 }}>
                    {question.text}
                    {question.recommended !== null ? <Text style={{ color: c.foregroundMuted }}>  Recommended: {question.options[question.recommended]}</Text> : null}
                  </Text>
                </View>
              ))}
            </>
          ) : null}

          {spec.decisions.length > 0 ? (
            <>
              <Heading theme={theme}>{spec.template ? "Resolved" : "Decisions"}</Heading>
              {spec.decisions.map((decision, index) => (
                <View key={`${index}-${decision}`} style={{ flexDirection: "row", gap: 10, paddingVertical: 4 }}>
                  <LineIcon name="check" size={14} color={c.statusSuccess} />
                  <Text style={{ flex: 1, color: c.foreground, fontSize: 14, lineHeight: 21 }}>{decision}</Text>
                </View>
              ))}
            </>
          ) : null}

          <Heading theme={theme}>Order</Heading>
          {spec.supersededBy ? (
            <>
              <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta }}>Superseded by</Text>
              <LinkRow theme={theme} item={byKey.get(spec.supersededBy)} onPress={() => onSelect(spec.supersededBy as string)} />
            </>
          ) : null}
          <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta, marginTop: 4 }}>Waits for</Text>
          {waits.length === 0 ? <Text style={{ color: c.foreground, fontSize: FONT.body }}>Nothing</Text> : waits.map((other, index) => <LinkRow key={other?.spec.key ?? index} theme={theme} item={other} onPress={() => other && onSelect(other.spec.key)} />)}
          <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta, marginTop: 10 }}>Unblocks</Text>
          {unblocks.length === 0 ? <Text style={{ color: c.foreground, fontSize: FONT.body }}>Nothing</Text> : unblocks.map((other, index) => <LinkRow key={other?.spec.key ?? index} theme={theme} item={other} onPress={() => other && onSelect(other.spec.key)} />)}
        </View>
      </ScrollView>
    );
  }

  return (
    <View style={{ flex: 1, minHeight: 0 }}>
      {header}
      {body}
    </View>
  );
}
