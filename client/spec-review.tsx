/**
 * Review spec: you read the spec yourself. Each section has Mark reviewed; the checklist on the
 * side is yours to tick (tap once for a tick, again for a cross, again to clear); any line takes a
 * comment typed as a change request, an open question or a note. Hints from the plugin point at
 * lines worth a second look and never change anything. When you're done, send your comments to
 * the spec agent, or approve it: that writes `status: approved` and `approved_by: owner, <date>`,
 * and opens only when every check is ticked, no change request is unsent and no open question or
 * dependency is left. The plugin never approves on its own.
 */
import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { ScrollView } from "@getpaseo/plugin/client/ui";
import { useState, type ReactNode } from "react";
import { Pressable, TextInput as RNTextInput, Text, View } from "react-native";
import {
  REVIEW_CHECKS,
  specReviewUpdate,
  specApprove,
  specSendComments,
  targetLabel,
  type ReviewComment,
  type ReviewSection,
  type SpecEntry,
  type SpecHint,
  type SpecReview,
  type SpecTarget,
} from "../shared/specs";
import { FONT, LineIcon, tint } from "./parts";
import { IdChip, MarkdownBlock, StoryText, TextButton, extraFor, useAction } from "./spec-parts";

const KINDS: { id: ReviewComment["kind"]; label: string; icon: "list-tree" | "message-square" | "message-square-text" }[] = [
  { id: "change", label: "Change request", icon: "list-tree" },
  { id: "question", label: "Open question", icon: "message-square" },
  { id: "note", label: "Note only", icon: "message-square-text" },
];

export function targetName(target: string, spec?: SpecEntry | null): string {
  return targetLabel(target, spec);
}

/** What still stands between the owner and Approve, in words; empty when it can open. */
export function approveBlockers(review: SpecReview | null, spec: Pick<SpecEntry, "questions">): string[] {
  const out: string[] = [];
  const ticked = REVIEW_CHECKS.filter((check) => review?.checks[check.id] === "yes").length;
  if (ticked < REVIEW_CHECKS.length) out.push(`${REVIEW_CHECKS.length - ticked} of ${REVIEW_CHECKS.length} checks not ticked`);
  const changes = (review?.comments ?? []).filter((comment) => comment.kind === "change" && comment.sentAt === null).length;
  if (changes > 0) out.push(changes === 1 ? "1 change request not sent" : `${changes} change requests not sent`);
  if (spec.questions.length > 0) out.push(spec.questions.length === 1 ? "1 open row" : `${spec.questions.length} open rows`);
  return out;
}

/** Every check ticked, no change request left unsent and no open question or dependency. */
export function canApprove(review: SpecReview | null, spec: Pick<SpecEntry, "questions"> = { questions: [] }): boolean {
  return !!review && approveBlockers(review, spec).length === 0;
}

function Hint({ theme, hint }: { theme: PluginTheme; hint: SpecHint }) {
  const c = theme.colors;
  return (
    <View style={{ flexDirection: "row", gap: 7, alignItems: "flex-start", paddingTop: 4 }}>
      <LineIcon name="search" size={12} color={c.statusWarning} />
      <Text style={{ flex: 1, color: c.statusWarning, fontSize: 12.5, lineHeight: 17 }}>Hint: {hint.text}</Text>
    </View>
  );
}

function SectionBox({ theme, title, count, read, current, onRead, children }: { theme: PluginTheme; title: string; count?: number; read: boolean; current: boolean; onRead: () => void; children: ReactNode }) {
  const c = theme.colors;
  return (
    <View style={{ borderRadius: 12, borderWidth: 1, borderColor: current ? c.border : "transparent", backgroundColor: read ? tint(c.statusSuccess, 0.05) : current ? c.surface1 : "transparent", padding: 16, gap: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <Text accessibilityRole="header" style={{ color: c.foreground, fontSize: 15, fontWeight: "650" as never }}>
          {title}
        </Text>
        {count !== undefined ? <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta }}>{count}</Text> : null}
        <Pressable
          accessibilityRole="checkbox"
          accessibilityState={{ checked: read }}
          accessibilityLabel={`${title}: ${read ? "reviewed" : "mark reviewed"}`}
          onPress={onRead}
          style={{ marginLeft: "auto", flexDirection: "row", alignItems: "center", gap: 6, height: 26, paddingHorizontal: 9, borderRadius: 7, borderWidth: 1, borderColor: read ? tint(c.statusSuccess, 0.5) : c.border, backgroundColor: read ? tint(c.statusSuccess, 0.1) : "transparent" }}
        >
          {read ? <LineIcon name="check" size={12} color={c.statusSuccess} /> : null}
          <Text style={{ color: read ? c.statusSuccess : c.foregroundMuted, fontSize: FONT.meta, fontWeight: read ? "600" : "500" }}>{read ? "Reviewed" : "Mark reviewed"}</Text>
        </Pressable>
      </View>
      {children}
    </View>
  );
}

export function SpecReviewPage({ theme, spec, review, compact }: { theme: PluginTheme; spec: SpecEntry; review: SpecReview | null; compact: boolean }) {
  const c = theme.colors;
  const update = useRpc(specReviewUpdate);
  const sendComments = useRpc(specSendComments);
  const approve = useRpc(specApprove);
  const { busy, run } = useAction();
  const [composing, setComposing] = useState<{ target: SpecTarget; quote: string; kind: ReviewComment["kind"]; text: string } | null>(null);

  // A newer file un-reads every section.
  const read = new Set<ReviewSection>(review && review.editedAt === spec.editedAt ? review.read : []);
  const changedSince = !!review && review.read.length > 0 && review.editedAt !== spec.editedAt;
  const comments = review?.comments ?? [];
  const unsent = comments.filter((comment) => comment.sentAt === null);
  const hintsFor = (target: string) => spec.hints.filter((hint) => hint.target === target);
  const general = spec.hints.filter((hint) => hint.target === null);
  const scope = extraFor(spec, "scope");
  const data = extraFor(spec, "data");
  const risks = extraFor(spec, "risks");
  // Only the sections this spec has; the template adds FR, data, UI, scope and risks.
  const shown: ReviewSection[] = [
    "goal",
    ...(scope ? (["scope"] as const) : []),
    "stories",
    ...(spec.requirements.length > 0 ? (["requirements"] as const) : []),
    ...(data ? (["data"] as const) : []),
    ...(spec.surfaces.length > 0 ? (["ui"] as const) : []),
    "acceptance",
    ...(risks ? (["risks"] as const) : []),
    "questions",
    "order",
  ];
  const firstUnread = shown.find((section) => !read.has(section));
  const box = (section: ReviewSection, title: string, children: ReactNode, count?: number) => (
    <SectionBox key={section} theme={theme} title={title} count={count} read={read.has(section)} current={firstUnread === section} onRead={() => toggleRead(section)}>
      {children}
    </SectionBox>
  );
  const blockers = approveBlockers(review, spec);
  const approved = spec.fileStatus === "approved" || spec.fileStatus === "implementing" || spec.fileStatus === "done";
  const ticked = REVIEW_CHECKS.filter((check) => review?.checks[check.id] === "yes").length;

  const patch = (body: Parameters<typeof update>[0]["patch"]) => void run("patch", () => update({ key: spec.key, patch: body }), true);
  const toggleRead = (section: ReviewSection) => patch({ op: "read", section, on: !read.has(section), editedAt: spec.editedAt });

  // A render function, not a component: a component made here would remount on every keystroke.
  function line(target: SpecTarget, quote: string, children: ReactNode, key?: string) {
    const mine = comments.filter((comment) => comment.target === target);
    const flagged = mine.length > 0 || hintsFor(target).length > 0;
    return (
      <View key={key} style={{ gap: 4 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Comment on ${targetName(target, spec)}`}
          onPress={() => setComposing({ target, quote, kind: "change", text: "" })}
          style={({ hovered }: { pressed: boolean; hovered?: boolean }) => ({ flexDirection: "row", gap: 8, alignItems: "flex-start", paddingVertical: 3, paddingHorizontal: 6, marginHorizontal: -6, borderRadius: 6, backgroundColor: mine.length > 0 ? tint(c.accent, 0.1) : hovered ? tint(c.foreground, 0.04) : "transparent" })}
        >
          <View style={{ flex: 1 }}>{children}</View>
          <View style={{ opacity: flagged ? 1 : 0.35, paddingTop: 3 }}>
            <LineIcon name="message-square-plus" size={13} color={c.foregroundMuted} />
          </View>
        </Pressable>
        {mine.map((comment) => (
          <View key={comment.id} style={{ marginLeft: 18, padding: 9, gap: 4, borderRadius: 9, borderWidth: 1, borderColor: c.border, backgroundColor: c.surface0 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Text style={{ color: c.foreground, fontSize: FONT.meta, fontWeight: "600" }}>You</Text>
              <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta }}>{KINDS.find((kind) => kind.id === comment.kind)?.label}</Text>
              {comment.sentAt ? <Text style={{ color: c.statusSuccess, fontSize: FONT.meta }}>sent</Text> : null}
              <Pressable accessibilityRole="button" accessibilityLabel="Remove comment" onPress={() => patch({ op: "uncomment", commentId: comment.id })} style={{ marginLeft: "auto" }}>
                <LineIcon name="x" size={12} color={c.foregroundMuted} />
              </Pressable>
            </View>
            <Text style={{ color: c.foreground, fontSize: 13.5, lineHeight: 19 }}>{comment.text}</Text>
          </View>
        ))}
        {composing && composing.target === target ? (
          <View style={{ marginLeft: 18, padding: 10, gap: 8, borderRadius: 10, borderWidth: 1, borderColor: c.border, backgroundColor: c.surface0 }}>
            <RNTextInput
              autoFocus
              multiline
              accessibilityLabel={`Comment on ${targetName(target, spec)}`}
              value={composing.text}
              onChangeText={(text) => setComposing({ ...composing, text })}
              placeholder="What's wrong, or what should it say?"
              placeholderTextColor={c.foregroundMuted}
              style={{ minHeight: 44, color: c.foreground, fontSize: 13.5, lineHeight: 19, outlineStyle: "none" } as never}
            />
            <View style={{ flexDirection: "row", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
              {KINDS.map((kind) => (
                <Pressable key={kind.id} accessibilityRole="radio" accessibilityState={{ selected: composing.kind === kind.id }} onPress={() => setComposing({ ...composing, kind: kind.id })} style={{ flexDirection: "row", alignItems: "center", gap: 5, height: 26, paddingHorizontal: 8, borderRadius: 7, borderWidth: 1, borderColor: composing.kind === kind.id ? c.foreground : c.border }}>
                  <LineIcon name={kind.icon} size={11} color={composing.kind === kind.id ? c.foreground : c.foregroundMuted} />
                  <Text style={{ color: composing.kind === kind.id ? c.foreground : c.foregroundMuted, fontSize: FONT.meta, fontWeight: composing.kind === kind.id ? "600" : "500" }}>{kind.label}</Text>
                </Pressable>
              ))}
              <View style={{ flex: 1 }} />
              <TextButton theme={theme} label="Cancel" onPress={() => setComposing(null)} />
              <TextButton
                theme={theme}
                strong
                label="Add"
                disabled={!composing.text.trim()}
                onPress={() => {
                  patch({ op: "comment", target, quote: composing.quote, kind: composing.kind, text: composing.text.trim() });
                  setComposing(null);
                }}
              />
            </View>
          </View>
        ) : null}
        {hintsFor(target).map((hint) => (
          <View key={hint.text} style={{ marginLeft: 18 }}>
            <Hint theme={theme} hint={hint} />
          </View>
        ))}
      </View>
    );
  }

  const readingBody = (
    <View style={{ padding: compact ? 12 : 24, paddingLeft: compact ? 12 : 16, paddingTop: 16, gap: 14, maxWidth: 840 }}>
      {changedSince ? (
        <View style={{ flexDirection: "row", gap: 8, padding: 10, borderRadius: 9, backgroundColor: tint(c.statusWarning, 0.12) }}>
          <LineIcon name="pencil" size={14} color={c.statusWarning} />
          <Text style={{ flex: 1, color: c.foreground, fontSize: FONT.meta }}>The spec changed since you marked sections reviewed. Read them again.</Text>
        </View>
      ) : null}
      {general.map((hint) => (
        <Hint key={hint.text} theme={theme} hint={hint} />
      ))}
      {box("goal", spec.template ? "Problem and outcome" : "Goal", line("goal", spec.goal ?? "", <Text style={{ color: spec.goal ? c.foreground : c.foregroundMuted, fontSize: 14, lineHeight: 22 }}>{spec.goal ?? "Nothing written yet."}</Text>))}
      {scope ? box("scope", scope.title, <MarkdownBlock theme={theme} lines={scope.lines} compact={compact} />) : null}
      {box(
        "stories",
        "User stories",
        <>
          {spec.stories.length === 0 ? <Text style={{ color: c.foregroundMuted, fontSize: FONT.body }}>None listed.</Text> : null}
          {spec.stories.map((story, index) => {
            const body = spec.storyBodies[index] ?? null;
            const id = spec.storyIds[index];
            return line(
              `story:${index}`,
              body ? `${story}: ${body}` : story,
              <View style={{ flexDirection: "row", gap: 8 }}>
                {id ? <View style={{ paddingTop: 2 }}><IdChip theme={theme} id={id} /></View> : <Text style={{ color: c.foregroundMuted, fontSize: 14, lineHeight: 21, width: 18 }}>{index + 1}.</Text>}
                <View style={{ flex: 1, gap: 2 }}>
                  {body ? <Text style={{ color: c.foreground, fontSize: 14, fontWeight: "600" }}>{story}</Text> : null}
                  <StoryText theme={theme} text={body ?? story} />
                </View>
              </View>,
              `${index}-${story}`,
            );
          })}
        </>,
        spec.stories.length,
      )}
      {spec.requirements.length > 0
        ? box(
            "requirements",
            "Functional requirements",
            spec.requirements.map((fr, index) =>
              line(
                `fr:${index}`,
                `${fr.id}: ${fr.title}`,
                <View style={{ gap: 4 }}>
                  <View style={{ flexDirection: "row", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                    <IdChip theme={theme} id={fr.id} tone="strong" />
                    <Text style={{ color: c.foreground, fontSize: 14, fontWeight: "600" }}>{fr.title}</Text>
                    {fr.serves.map((id) => (
                      <IdChip key={id} theme={theme} id={id} />
                    ))}
                  </View>
                  {fr.text ? <Text style={{ color: c.foreground, fontSize: 13.5, lineHeight: 20 }}>{fr.text}</Text> : null}
                </View>,
                fr.id,
              ),
            ),
            spec.requirements.length,
          )
        : null}
      {data ? box("data", data.title, <MarkdownBlock theme={theme} lines={data.lines} compact={compact} />) : null}
      {spec.surfaces.length > 0
        ? box(
            "ui",
            "UI design",
            spec.surfaces.map((ui, index) =>
              line(
                `ui:${index}`,
                `${ui.id}: ${ui.title}`,
                <View style={{ gap: 4 }}>
                  <View style={{ flexDirection: "row", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                    <IdChip theme={theme} id={ui.id} tone="strong" />
                    <Text style={{ color: c.foreground, fontSize: 14, fontWeight: "600" }}>{ui.title}</Text>
                    <IdChip theme={theme} id={ui.mockup ? "Mockup" : "No mockup yet"} tone={ui.mockup ? "plain" : "warn"} />
                  </View>
                  {ui.text && ui.mockup ? <Text style={{ color: c.foreground, fontSize: 13.5, lineHeight: 20 }}>{ui.text}</Text> : null}
                </View>,
                ui.id,
              ),
            ),
            spec.surfaces.length,
          )
        : null}
      {box(
        "acceptance",
        "Acceptance criteria",
        <>
          {spec.acceptance.length === 0 ? <Text style={{ color: c.foregroundMuted, fontSize: FONT.body }}>None listed.</Text> : null}
          {spec.acceptance.map((text, index) => {
            const id = spec.acceptIds[index];
            const proof = spec.acceptProof[index] ?? null;
            const covers = spec.acceptCovers[index] ?? [];
            return line(
              `accept:${index}`,
              text,
              <View style={{ flexDirection: "row", gap: 8 }}>
                {id ? <View style={{ paddingTop: 2 }}><IdChip theme={theme} id={id} /></View> : <Text style={{ color: c.foregroundMuted, fontSize: 14, lineHeight: 21, width: 18 }}>{index + 1}.</Text>}
                <View style={{ flex: 1, gap: 4 }}>
                  <Text style={{ color: c.foreground, fontSize: 14, lineHeight: 21 }}>{text}</Text>
                  {id ? (
                    <View style={{ flexDirection: "row", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                      {covers.map((ref) => (
                        <IdChip key={ref} theme={theme} id={ref} />
                      ))}
                      <LineIcon name="flask-conical" size={12} color={proof ? c.foregroundMuted : c.statusWarning} />
                      <Text style={{ flex: 1, color: proof ? c.foregroundMuted : c.statusWarning, fontSize: FONT.meta }}>{proof ?? "Not proven yet"}</Text>
                    </View>
                  ) : null}
                </View>
              </View>,
              `${index}-${text}`,
            );
          })}
        </>,
        spec.acceptance.length,
      )}
      {risks ? box("risks", risks.title, <MarkdownBlock theme={theme} lines={risks.lines} compact={compact} />) : null}
      {box(
        "questions",
        spec.template ? "Open questions and dependencies" : "Open questions",
        <>
          {spec.questions.length === 0 ? <Text style={{ color: c.foregroundMuted, fontSize: FONT.body }}>Nothing open.</Text> : null}
          {spec.questions.map((question) => (
            <View key={question.id} style={{ flexDirection: "row", gap: 8, alignItems: "flex-start" }}>
              <View style={{ paddingTop: 2 }}>
                <IdChip theme={theme} id={question.id.length <= 6 ? question.id : question.dependency ? "Dep." : "Q"} tone="warn" />
              </View>
              <Text style={{ flex: 1, color: c.foreground, fontSize: 14, lineHeight: 21 }}>{question.text}</Text>
            </View>
          ))}
          {spec.decisions.length > 0 ? <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta }}>{spec.decisions.length === 1 ? "1 resolved" : `${spec.decisions.length} resolved`}</Text> : null}
        </>,
        spec.questions.length,
      )}
      {box(
        "order",
        "Order",
        <Text style={{ color: c.foregroundMuted, fontSize: 14, lineHeight: 21 }}>
          Waits for {spec.waitsFor.length === 0 ? "nothing" : spec.waitsFor.map((key) => key.split("/").pop()).join(", ")}. Unblocks {spec.unblocks.length === 0 ? "nothing" : spec.unblocks.map((key) => key.split("/").pop()).join(", ")}.
        </Text>,
      )}
    </View>
  );

  const side = (
    <View style={{ width: compact ? undefined : 300, borderLeftWidth: compact ? 0 : 1, borderTopWidth: compact ? 1 : 0, borderColor: c.border, padding: 18, gap: 18 }}>
      <View style={{ gap: 8 }}>
        <View style={{ flexDirection: "row", alignItems: "center" }}>
          <Text accessibilityRole="header" style={{ color: c.foreground, fontSize: FONT.body, fontWeight: "600" }}>
            Your review
          </Text>
          <Text style={{ marginLeft: "auto", color: c.foregroundMuted, fontSize: FONT.meta, fontVariant: ["tabular-nums"] }}>
            {ticked} of {REVIEW_CHECKS.length}
          </Text>
        </View>
        <View style={{ height: 5, borderRadius: 3, backgroundColor: c.surface2, overflow: "hidden" }}>
          <View style={{ width: `${Math.round((ticked / REVIEW_CHECKS.length) * 100)}%`, height: 5, backgroundColor: c.statusSuccess }} />
        </View>
        {REVIEW_CHECKS.map((check) => {
          const mark = review?.checks[check.id] ?? null;
          const next = mark === null ? "yes" : mark === "yes" ? "no" : null;
          return (
            <Pressable
              key={check.id}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: mark === "yes" ? true : mark === "no" ? "mixed" : false }}
              accessibilityLabel={`${check.label}: ${mark === "yes" ? "ticked" : mark === "no" ? "crossed, it fails" : "not checked"}`}
              onPress={() => patch({ op: "check", check: check.id, mark: next, why: "" })}
              style={{ flexDirection: "row", gap: 10, alignItems: "flex-start", paddingVertical: 3 }}
            >
              <View style={{ width: 17, height: 17, borderRadius: 5, marginTop: 1, borderWidth: 1.5, alignItems: "center", justifyContent: "center", borderColor: mark === "yes" ? c.statusSuccess : mark === "no" ? c.statusDanger : c.border, backgroundColor: mark === "yes" ? c.statusSuccess : mark === "no" ? tint(c.statusDanger, 0.12) : "transparent" }}>
                {mark === "yes" ? <LineIcon name="check" size={11} color={c.surface0} /> : mark === "no" ? <LineIcon name="x" size={10} color={c.statusDanger} /> : null}
              </View>
              <Text style={{ flex: 1, color: c.foreground, fontSize: FONT.body, lineHeight: 18 }}>{check.label}</Text>
            </Pressable>
          );
        })}
        <Text style={{ color: c.foregroundMuted, fontSize: 11.5 }}>Tap for a tick, again for a cross. Only you tick these.</Text>
      </View>
      <View style={{ gap: 8 }}>
        <View style={{ flexDirection: "row", alignItems: "center" }}>
          <Text accessibilityRole="header" style={{ color: c.foreground, fontSize: FONT.body, fontWeight: "600" }}>
            Comments
          </Text>
          <Text style={{ marginLeft: "auto", color: c.foregroundMuted, fontSize: FONT.meta }}>{comments.length}</Text>
        </View>
        {comments.length === 0 ? <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta, lineHeight: 17 }}>Tap any line of the spec to comment on it.</Text> : null}
        {comments.slice(-8).map((comment) => (
          <View key={comment.id} style={{ flexDirection: "row", gap: 8 }}>
            <Text style={{ color: c.foregroundMuted, fontSize: 11.5, fontWeight: "600", width: 58 }}>{targetName(comment.target, spec)}</Text>
            <Text style={{ flex: 1, color: comment.sentAt ? c.foregroundMuted : c.foreground, fontSize: 12.5, lineHeight: 17 }} numberOfLines={3}>
              {comment.text}
            </Text>
            {/* Also here: a comment whose line left the spec has no other place to be removed. */}
            <Pressable accessibilityRole="button" accessibilityLabel={`Remove comment on ${targetName(comment.target, spec)}`} onPress={() => patch({ op: "uncomment", commentId: comment.id })} style={{ paddingTop: 2 }}>
              <LineIcon name="x" size={12} color={c.foregroundMuted} />
            </Pressable>
          </View>
        ))}
      </View>
      <View style={{ marginTop: compact ? 0 : "auto", gap: 8 }}>
        <TextButton
          theme={theme}
          strong
          icon="send"
          label={unsent.length === 0 ? "No comments to send" : unsent.length === 1 ? "Send 1 comment to agent" : `Send ${unsent.length} comments to agent`}
          disabled={unsent.length === 0 || busy !== null}
          onPress={() => void run("send", () => sendComments({ key: spec.key }))}
        />
        <TextButton
          theme={theme}
          icon="check"
          label={approved ? `Approved${spec.meta.approvedBy ? ` by ${spec.meta.approvedBy}` : ""}` : "Approve spec"}
          disabled={approved || spec.fileStatus === "cancelled" || blockers.length > 0 || busy !== null}
          accessibilityLabel="Approve spec. Writes status approved and approved_by. Needs every check ticked, no unsent change requests and no open rows."
          onPress={() => void run("approve", () => approve({ projectId: spec.projectId, path: spec.path, editedAt: spec.editedAt }))}
        />
        {!approved && blockers.length > 0 ? <Text style={{ color: c.foregroundMuted, fontSize: 11.5, lineHeight: 16 }}>Approve opens when nothing is left: {blockers.join(", ")}.</Text> : null}
        {!approved && blockers.length === 0 ? <Text style={{ color: c.foregroundMuted, fontSize: 11.5, lineHeight: 16 }}>Writes approved_by: owner, today. Not committed.</Text> : null}
      </View>
    </View>
  );

  if (compact) {
    return (
      <ScrollView style={{ flex: 1 }}>
        {readingBody}
        {side}
      </ScrollView>
    );
  }
  return (
    <View style={{ flex: 1, minHeight: 0, flexDirection: "row" }}>
      <ScrollView style={{ flex: 1 }}>{readingBody}</ScrollView>
      {side}
    </View>
  );
}
