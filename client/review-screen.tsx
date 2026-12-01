/**
 * The review screen: one finished agent's work with the diff at the centre. A file list with viewed
 * marks and a progress ring, the selected file's diff with line numbers, and notes on single lines.
 * At the bottom, Request changes (your notes become the agent's next prompt) or Approve & open PR
 * (the Commit → Push → Open PR panel). Every action is a click; nothing is sent on its own.
 *
 * Keys on a desk (web): j / k next and previous file, v mark viewed.
 */
import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { ScrollView, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import { inboxComment, inboxFileDiff, inboxMarkViewed, inboxResolveComment, sendBack, type ChangedFile, type InboxItem, type ReviewComment } from "../shared/queue";
import { changesPrompt, viewedPaths } from "../shared/review";
import { Button, FONT, LineIcon, MONO, tint } from "./parts";
import { SvgBox } from "./queue-board";
import type { ReviewPalette } from "./review-art";
import { Age, CheckGlyph, Chip, Delta, PrPanel, ProjectTag } from "./review-parts";
import { checkState, headline, nextUnviewed, parseDiff, rowAnchor, type DiffRow } from "./review-model";
import { plainSummary } from "./ui-format";

export type ReviewMode = "idle" | "pr" | "back";

type Diff = { rows: DiffRow[]; truncated: boolean; message: string | null } | "loading";

function ringSvg(done: number, total: number, track: string, fill: string): string {
  const r = 13;
  const length = 2 * Math.PI * r;
  const part = total > 0 ? (done / total) * length : 0;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="34" height="34" viewBox="0 0 34 34"><circle cx="17" cy="17" r="${r}" fill="none" stroke="${track}" stroke-width="4"/>${
    part > 0 ? `<circle cx="17" cy="17" r="${r}" fill="none" stroke="${fill}" stroke-width="4" stroke-linecap="round" stroke-dasharray="${part.toFixed(2)} ${length.toFixed(2)}" transform="rotate(-90 17 17)"/>` : ""
  }</svg>`;
}

function split(filePath: string): { dir: string; name: string } {
  const cut = filePath.lastIndexOf("/");
  return cut < 0 ? { dir: "", name: filePath } : { dir: filePath.slice(0, cut + 1), name: filePath.slice(cut + 1) };
}

// The plugin is built without the DOM types: just the bits the shortcut keys need, on web only.
interface WebKey {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  target: { tagName?: string; isContentEditable?: boolean } | null;
  preventDefault(): void;
}
interface WebDocument {
  addEventListener(type: "keydown", listener: (event: WebKey) => void): void;
  removeEventListener(type: "keydown", listener: (event: WebKey) => void): void;
}
function webDocument(): WebDocument | null {
  if (Platform.OS !== "web") return null;
  return ((globalThis as { document?: WebDocument }).document ?? null);
}

// ---------------------------------------------------------------------------------------------
// File list
// ---------------------------------------------------------------------------------------------

function FileItem({
  theme,
  file,
  active,
  viewed,
  comments,
  changed = false,
  dim = false,
  onPress,
}: {
  theme: PluginTheme;
  file: ChangedFile;
  active: boolean;
  viewed: boolean;
  comments: number;
  /** Changed since your last review (round 2, Since review). */
  changed?: boolean;
  /** Unchanged since your last review: shown faded. */
  dim?: boolean;
  onPress: () => void;
}) {
  const { dir, name } = split(file.path);
  const mark = viewed ? (
    <LineIcon name="check" size={14} color={theme.colors.statusSuccess} />
  ) : comments > 0 ? (
    <LineIcon name="message-square-text" size={14} color={theme.colors.statusWarning} />
  ) : (
    <LineIcon name="circle" size={12} color={theme.colors.border} />
  );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      accessibilityLabel={`${file.path}${changed ? ", changed since your review" : dim ? ", unchanged since your review" : ""}${viewed ? ", viewed" : ""}${comments ? `, ${comments} comment${comments === 1 ? "" : "s"}` : ""}${file.untracked ? ", new" : file.deleted ? ", deleted" : ""}`}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        paddingHorizontal: 10,
        paddingVertical: 6,
        borderRadius: 8,
        backgroundColor: active ? theme.colors.surface2 : pressed ? tint(theme.colors.foreground, 0.05) : "transparent",
        opacity: dim && !active ? 0.45 : 1,
      })}
    >
      <View style={{ width: 16, alignItems: "center" }}>{mark}</View>
      <Text style={{ flex: 1, fontFamily: MONO, fontSize: FONT.meta, opacity: viewed && !active ? 0.6 : 1 }} numberOfLines={1} ellipsizeMode="head">
        <Text style={{ color: theme.colors.foregroundMuted }}>{dir}</Text>
        <Text style={{ color: theme.colors.foreground, fontWeight: "700", textDecorationLine: file.deleted ? "line-through" : "none" }}>{name}</Text>
      </Text>
      {changed ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 3, paddingHorizontal: 6, height: 18, borderRadius: 999, backgroundColor: tint(theme.colors.statusWarning, 0.16) }}>
          <LineIcon name="undo-2" size={10} color={theme.colors.statusWarning} />
          <Text style={{ color: theme.colors.statusWarning, fontSize: 10.5, fontWeight: "700" }}>new</Text>
        </View>
      ) : null}
      {file.untracked ? <LineIcon name="file-plus" size={13} color={theme.colors.statusSuccess} /> : file.deleted ? <LineIcon name="file-minus" size={13} color={theme.colors.statusDanger} /> : null}
      <Delta theme={theme} added={file.added} removed={file.removed} />
    </Pressable>
  );
}

// ---------------------------------------------------------------------------------------------
// Diff with line notes
// ---------------------------------------------------------------------------------------------

function CommentBox({ theme, comment, onRemove }: { theme: PluginTheme; comment: ReviewComment; onRemove: () => void }) {
  return (
    <View style={{ marginLeft: 106, marginRight: 16, marginVertical: 6, borderWidth: 1, borderColor: theme.colors.border, borderLeftWidth: 3, borderLeftColor: theme.colors.statusWarning, borderRadius: 10, backgroundColor: theme.colors.surface1, paddingHorizontal: 12, paddingVertical: 9, gap: 4, maxWidth: 760 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <LineIcon name="message-square-text" size={13} color={theme.colors.statusWarning} />
        <Text style={{ color: theme.colors.foreground, fontSize: FONT.meta, fontWeight: "700" }}>You</Text>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: FONT.meta, flex: 1 }}>{comment.line === null ? "· whole file" : `· line ${comment.line}${comment.side === "old" ? " (removed)" : ""}`}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Delete this comment" onPress={onRemove} hitSlop={8}>
          <LineIcon name="trash-2" size={13} color={theme.colors.foregroundMuted} />
        </Pressable>
      </View>
      <Text selectable style={{ color: theme.colors.foreground, fontSize: FONT.body, lineHeight: 19 }}>
        {comment.text}
      </Text>
    </View>
  );
}

function Composer({ theme, label, onSave, onCancel }: { theme: PluginTheme; label: string; onSave: (text: string) => Promise<boolean>; onCancel: () => void }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <View style={{ marginLeft: 106, marginRight: 16, marginVertical: 6, borderWidth: 1.5, borderColor: theme.colors.statusWarning, borderRadius: 10, backgroundColor: theme.colors.surface1, padding: 10, gap: 8, maxWidth: 760 }}>
      <TextInput
        accessibilityLabel={label}
        multiline
        autoFocus
        value={text}
        onChangeText={setText}
        placeholder="What should change here?"
        placeholderTextColor={theme.colors.foregroundMuted}
        style={{ minHeight: 56, textAlignVertical: "top", borderWidth: 1, borderColor: theme.colors.border, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 7, fontSize: FONT.body, color: theme.colors.foreground, backgroundColor: theme.colors.surface0 }}
      />
      <View style={{ flexDirection: "row", gap: 8 }}>
        <Button
          theme={theme}
          primary
          icon="message-square-plus"
          label="Comment"
          busy={busy}
          disabled={busy || !text.trim()}
          onPress={() => {
            setBusy(true);
            void onSave(text.trim()).then((ok) => {
              setBusy(false);
              if (ok) setText("");
            });
          }}
        />
        <Button theme={theme} label="Cancel" disabled={busy} onPress={onCancel} />
      </View>
    </View>
  );
}

function DiffView({
  theme,
  item,
  file,
  diff,
  comments,
  earlier,
}: {
  theme: PluginTheme;
  item: InboxItem;
  file: ChangedFile;
  diff: Diff | undefined;
  comments: ReviewComment[];
  /** Comments on this file from earlier rounds, shown above the diff with an Addressed toggle. */
  earlier: ReviewComment[];
}) {
  const toast = useToast();
  const saveComment = useRpc(inboxComment);
  const resolveComment = useRpc(inboxResolveComment);

  async function toggleResolved(comment: ReviewComment): Promise<void> {
    try {
      const result = await resolveComment({ itemId: item.id, commentId: comment.id, resolved: !comment.resolved });
      if (!result.ok) toast.error(result.message);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  }

  const earlierPanel =
    earlier.length > 0 ? (
      <View style={{ marginHorizontal: 16, marginTop: 10, marginBottom: 4, gap: 6 }}>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontWeight: "700", letterSpacing: 0.8 }}>FROM YOUR LAST REVIEW</Text>
        {earlier.map((comment) => {
          const done = comment.resolved;
          const tone = done ? theme.colors.statusSuccess : theme.colors.statusWarning;
          return (
            <View key={comment.id} style={{ flexDirection: "row", gap: 10, alignItems: "flex-start", borderWidth: 1, borderColor: theme.colors.border, borderLeftWidth: 3, borderLeftColor: tone, borderRadius: 10, backgroundColor: theme.colors.surface1, paddingHorizontal: 12, paddingVertical: 9, maxWidth: 860 }}>
              <View style={{ paddingTop: 2 }}>
                <LineIcon name={done ? "check" : "message-square-text"} size={14} color={tone} />
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: FONT.meta }}>{comment.line === null ? "Whole file" : `Line ${comment.line}${comment.side === "old" ? " (removed)" : ""}`}{comment.quote.trim() ? ` · ${comment.quote.trim().slice(0, 80)}` : ""}</Text>
                <Text style={{ color: done ? theme.colors.foregroundMuted : theme.colors.foreground, fontSize: FONT.body, lineHeight: 19, textDecorationLine: done ? "line-through" : "none" }}>{comment.text}</Text>
              </View>
              <Button theme={theme} icon={done ? "undo-2" : "check"} label={done ? "Open again" : "Addressed"} onPress={() => void toggleResolved(comment)} accessibilityLabel={done ? "Mark this comment open again" : "Mark this comment addressed"} />
            </View>
          );
        })}
      </View>
    ) : null;
  const [draft, setDraft] = useState<{ line: number; side: "new" | "old"; quote: string } | null>(null);
  useEffect(() => setDraft(null), [file.path]);

  async function save(text: string): Promise<boolean> {
    if (!draft) return false;
    try {
      const result = await saveComment({ itemId: item.id, commentId: null, path: file.path, line: draft.line, side: draft.side, quote: draft.quote, text });
      if (!result.ok) {
        toast.error(result.message);
        return false;
      }
      setDraft(null);
      return true;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
      return false;
    }
  }

  async function remove(comment: ReviewComment): Promise<void> {
    try {
      const result = await saveComment({ itemId: item.id, commentId: comment.id, path: comment.path, line: comment.line, side: comment.side, quote: "", text: "" });
      if (!result.ok) toast.error(result.message);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  }

  if (!diff || diff === "loading") {
    return (
      <View>
        {earlierPanel}
        <Text style={{ padding: 20, color: theme.colors.foregroundMuted, fontSize: FONT.body }}>Reading the diff…</Text>
      </View>
    );
  }
  if (diff.message) {
    return (
      <View>
        {earlierPanel}
        <Text style={{ padding: 20, color: theme.colors.foregroundMuted, fontSize: FONT.body }}>{diff.message}</Text>
      </View>
    );
  }

  const at = (side: "new" | "old", line: number) => comments.filter((comment) => comment.side === side && comment.line === line);
  const muted = theme.colors.foregroundMuted;
  return (
    <View style={{ paddingVertical: 6 }}>
      {earlierPanel}
      {diff.rows.map((row, index) => {
        if (row.kind === "hunk" || row.kind === "note") {
          return (
            <Text key={index} style={{ fontFamily: MONO, fontSize: FONT.meta + 0.5, lineHeight: 22, color: muted, paddingLeft: 106, backgroundColor: row.kind === "hunk" ? tint(theme.colors.accent, 0.07) : "transparent" }} numberOfLines={1}>
              {row.text}
            </Text>
          );
        }
        const anchor = rowAnchor(row);
        const notes = anchor ? at(anchor.side, anchor.line) : [];
        const drafting = anchor && draft && draft.side === anchor.side && draft.line === anchor.line;
        const bg = row.kind === "add" ? tint(theme.colors.statusSuccess, 0.12) : row.kind === "del" ? tint(theme.colors.statusDanger, 0.12) : "transparent";
        return (
          <View key={index}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${row.kind === "add" ? "Added" : row.kind === "del" ? "Removed" : ""} line ${anchor?.line ?? ""}: ${row.text}. Comment on this line.`}
              onPress={() => anchor && setDraft({ ...anchor, quote: row.text })}
              style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => ({
                flexDirection: "row",
                backgroundColor: pressed || hovered ? tint(theme.colors.statusWarning, 0.12) : bg,
              })}
            >
              <Text style={{ width: 44, textAlign: "right", paddingRight: 10, fontFamily: MONO, fontSize: FONT.meta, lineHeight: 22, color: muted }}>{row.old ?? ""}</Text>
              <Text style={{ width: 44, textAlign: "right", paddingRight: 10, fontFamily: MONO, fontSize: FONT.meta, lineHeight: 22, color: muted }}>{row.new ?? ""}</Text>
              <Text style={{ width: 18, fontFamily: MONO, fontSize: FONT.meta + 0.5, lineHeight: 22, color: row.kind === "add" ? theme.colors.statusSuccess : row.kind === "del" ? theme.colors.statusDanger : muted }}>
                {row.kind === "add" ? "+" : row.kind === "del" ? "−" : ""}
              </Text>
              <Text selectable style={{ flex: 1, fontFamily: MONO, fontSize: FONT.meta + 0.5, lineHeight: 22, color: theme.colors.foreground, paddingRight: 16 }}>
                {row.text.length === 0 ? " " : row.text}
              </Text>
            </Pressable>
            {notes.map((comment) => (
              <CommentBox key={comment.id} theme={theme} comment={comment} onRemove={() => void remove(comment)} />
            ))}
            {drafting ? <Composer theme={theme} label={`Comment on ${file.path} line ${anchor.line}`} onSave={save} onCancel={() => setDraft(null)} /> : null}
          </View>
        );
      })}
      {diff.truncated ? <Text style={{ paddingLeft: 106, paddingVertical: 8, color: muted, fontSize: FONT.meta }}>The diff is cut here. Open the chat → Changes for the rest.</Text> : null}
    </View>
  );
}

// ---------------------------------------------------------------------------------------------
// Request changes
// ---------------------------------------------------------------------------------------------

function RequestPanel({ theme, item, initialNote, onDone, onCancel }: { theme: PluginTheme; item: InboxItem; initialNote: string; onDone: () => void; onCancel: () => void }) {
  const toast = useToast();
  const back = useRpc(sendBack);
  const [note, setNote] = useState(initialNote);
  const [busy, setBusy] = useState(false);
  const prompt = changesPrompt(item.comments, note, item.files, item.round);
  const counted = item.comments.filter((comment) => comment.round >= item.round || !comment.resolved).length;
  async function go(): Promise<void> {
    setBusy(true);
    try {
      const result = await back({ itemId: item.id, note: prompt });
      if (result.ok) {
        toast.show(result.message);
        onDone();
      } else toast.error(result.message);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <View style={{ borderWidth: 1.5, borderColor: theme.colors.statusWarning, borderRadius: 14, padding: 14, gap: 10, backgroundColor: theme.colors.surface1 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <LineIcon name="undo-2" size={16} color={theme.colors.statusWarning} />
        <Text style={{ color: theme.colors.foreground, fontSize: FONT.body, fontWeight: "700", flex: 1 }}>Becomes its next prompt</Text>
        {counted > 0 ? (
          <Chip theme={theme} tone={theme.colors.statusWarning}>
            <LineIcon name="message-square-text" size={13} color={theme.colors.statusWarning} />
            <Text style={{ color: theme.colors.foreground, fontSize: FONT.meta, fontWeight: "600" }}>
              {counted} comment{counted === 1 ? "" : "s"} included
            </Text>
          </Chip>
        ) : null}
      </View>
      <TextInput
        accessibilityLabel={`Note for ${headline(item).title}`}
        multiline
        autoFocus
        value={note}
        onChangeText={setNote}
        placeholder={counted > 0 ? "Anything to add? (optional)" : "What should it change?"}
        placeholderTextColor={theme.colors.foregroundMuted}
        style={{ minHeight: initialNote ? 110 : 70, textAlignVertical: "top", borderWidth: 1, borderColor: theme.colors.border, borderRadius: 9, paddingHorizontal: 10, paddingVertical: 8, fontSize: FONT.body, color: theme.colors.foreground, backgroundColor: theme.colors.surface0 }}
      />
      {counted > 0 ? (
        <ScrollView style={{ maxHeight: 160, borderRadius: 9, backgroundColor: theme.colors.surface0, borderWidth: 1, borderColor: theme.colors.border }} contentContainerStyle={{ padding: 10 }}>
          <Text selectable style={{ fontFamily: MONO, fontSize: FONT.meta, lineHeight: 18, color: theme.colors.foregroundMuted }}>
            {prompt}
          </Text>
        </ScrollView>
      ) : null}
      <View style={{ flexDirection: "row", gap: 8 }}>
        <Button theme={theme} primary icon="send" label="Send to the agent" busy={busy} disabled={busy || !prompt.trim()} onPress={() => void go()} />
        <Button theme={theme} label="Cancel" disabled={busy} onPress={onCancel} />
      </View>
    </View>
  );
}

// ---------------------------------------------------------------------------------------------
// The screen
// ---------------------------------------------------------------------------------------------

export function ReviewScreen({
  theme,
  palette,
  item,
  now,
  mode,
  setMode,
  initialNote,
  onBack,
  onOpenChat,
}: {
  theme: PluginTheme;
  palette: ReviewPalette;
  item: InboxItem;
  now: number;
  mode: ReviewMode;
  setMode: (mode: ReviewMode) => void;
  initialNote: string;
  onBack: () => void;
  onOpenChat: ((agentId: string) => void) | null;
}) {
  const toast = useToast();
  const readDiff = useRpc(inboxFileDiff);
  const markViewed = useRpc(inboxMarkViewed);
  const { title, asked } = headline(item);
  const viewed = useMemo(() => viewedPaths(item), [item]);
  const paths = useMemo(() => item.files.map((file) => file.path), [item.files]);
  const canCompare = item.round > 1 && item.reviewedTree !== null;
  const changedSince = useMemo(() => new Set(item.sinceReview), [item.sinceReview]);
  // Round 2 and up opens on "since your review": only what changed after you sent it back.
  const [since, setSince] = useState(canCompare);
  const [current, setCurrent] = useState<string | null>(() => {
    const changedFirst = canCompare ? paths.filter((path) => changedSince.has(path)) : [];
    return (changedFirst.length > 0 ? nextUnviewed(changedFirst, viewed, null) ?? changedFirst[0] : null) ?? nextUnviewed(paths, viewed, null) ?? paths[0] ?? null;
  });
  const [diffs, setDiffs] = useState<Record<string, Diff>>({});
  const diffKey = (path: string) => `${since ? "since" : "all"}:${path}`;
  const [more, setMore] = useState(false);
  const file = item.files.find((candidate) => candidate.path === current) ?? item.files[0];
  const state = checkState(item);
  const summary = item.summary ? plainSummary(item.summary) : null;

  // A new turn (or a recheck that changed the files) refreshes the diffs.
  useEffect(() => setDiffs({}), [item.finishedAt, item.linesAdded, item.linesRemoved]);

  useEffect(() => {
    if (!file) return;
    const key = `${since ? "since" : "all"}:${file.path}`;
    if (diffs[key]) return;
    const path = file.path;
    const empty = since ? "No changes since your review." : "No line changes.";
    setDiffs((was) => ({ ...was, [key]: "loading" }));
    readDiff({ itemId: item.id, path, since })
      .then((result) => setDiffs((was) => ({ ...was, [key]: result.ok ? { rows: parseDiff(result.diff), truncated: result.truncated, message: result.diff ? null : empty } : { rows: [], truncated: false, message: result.message } })))
      .catch((error: unknown) => setDiffs((was) => ({ ...was, [key]: { rows: [], truncated: false, message: error instanceof Error ? error.message : String(error) } })));
  }, [file, diffs, item.id, readDiff, since]);

  const move = useCallback(
    (step: 1 | -1) => {
      if (paths.length === 0) return;
      const index = Math.max(0, paths.indexOf(file?.path ?? ""));
      setCurrent(paths[(index + step + paths.length) % paths.length]);
    },
    [paths, file],
  );

  const toggleViewed = useCallback(async () => {
    if (!file) return;
    const was = viewed.has(file.path);
    try {
      const result = await markViewed({ itemId: item.id, path: file.path, viewed: !was });
      if (!result.ok) return toast.error(result.message);
      if (!was) {
        const next = nextUnviewed(paths, new Set([...viewed, file.path]), file.path);
        if (next) setCurrent(next);
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  }, [file, viewed, markViewed, item.id, paths, toast]);

  // j / k / v on a desk. Ignored while typing in a box.
  useEffect(() => {
    const document = webDocument();
    if (!document) return;
    const onKey = (event: WebKey) => {
      const target = event.target;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === "j") move(1);
      else if (event.key === "k") move(-1);
      else if (event.key === "v") void toggleViewed();
      else return;
      event.preventDefault();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [move, toggleViewed]);

  const fileComments = (path: string) => item.comments.filter((comment) => comment.path === path && comment.round >= item.round);
  const earlierComments = (path: string) => item.comments.filter((comment) => comment.path === path && comment.round < item.round);
  const openCount = item.comments.filter((comment) => comment.round >= item.round || !comment.resolved).length;
  const isViewed = file ? viewed.has(file.path) : false;
  const checks = item.checks.length > 0 ? item.checks : item.failedChecks.map((line) => ({ command: line, passed: false, line: null }));
  const chipText = { color: theme.colors.foreground, fontSize: FONT.meta, fontWeight: "600" as const };

  return (
    <View style={{ flex: 1 }}>
      {/* Header */}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 14, paddingHorizontal: 20, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: theme.colors.border }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back to the inbox" onPress={onBack} hitSlop={10} style={{ padding: 4 }}>
          <LineIcon name="chevron-left" size={20} color={theme.colors.foreground} />
        </Pressable>
        <CheckGlyph theme={theme} palette={palette} state={state} size={30} />
        <View style={{ flex: 1, minWidth: 0, gap: 5 }}>
          <Text accessibilityRole="header" style={{ color: theme.colors.foreground, fontSize: 18, fontWeight: "700" }} numberOfLines={1}>
            {title}
          </Text>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <ProjectTag theme={theme} name={item.projectName} />
            {checks.length === 0 ? (
              <Chip theme={theme}>
                <CheckGlyph theme={theme} palette={palette} state="none" size={14} />
                <Text style={chipText}>No checks run</Text>
              </Chip>
            ) : (
              checks.map((check, index) => (
                <Chip key={`${check.command}-${index}`} theme={theme} tone={check.passed ? theme.colors.statusSuccess : theme.colors.statusDanger}>
                  <LineIcon name={check.passed ? "check" : "x"} size={13} color={check.passed ? theme.colors.statusSuccess : theme.colors.statusDanger} />
                  <Text style={[chipText, { fontFamily: MONO }]} numberOfLines={1}>
                    {check.command}
                  </Text>
                </Chip>
              ))
            )}
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: FONT.meta, fontFamily: MONO, marginLeft: 4 }} numberOfLines={1}>
              {`${item.branch ?? "detached"} → ${item.baseBranch ?? "base"}`}
            </Text>
            <Age theme={theme} item={item} now={now} />
          </View>
        </View>
        {canCompare ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
            <Chip theme={theme} tone={theme.colors.statusWarning}>
              <LineIcon name="undo-2" size={13} color={theme.colors.statusWarning} />
              <Text style={{ color: theme.colors.foreground, fontSize: FONT.meta, fontWeight: "700" }}>
                Round {item.round} · {item.sinceReview.length} changed
              </Text>
            </Chip>
            <View accessibilityRole="tablist" style={{ flexDirection: "row", backgroundColor: theme.colors.surface2, borderRadius: 9, padding: 3, gap: 2 }}>
              {([true, false] as const).map((option) => {
                const on = since === option;
                return (
                  <Pressable key={String(option)} accessibilityRole="tab" accessibilityState={{ selected: on }} onPress={() => setSince(option)} style={{ paddingHorizontal: 10, height: 28, justifyContent: "center", borderRadius: 7, backgroundColor: on ? theme.colors.surface0 : "transparent" }}>
                    <Text style={{ color: on ? theme.colors.foreground : theme.colors.foregroundMuted, fontSize: FONT.meta, fontWeight: "600" }}>{option ? "Since review" : "All changes"}</Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        ) : null}
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }} accessible accessibilityLabel={`${viewed.size} of ${item.files.length} files viewed`}>
          <SvgBox svg={ringSvg(viewed.size, item.files.length, theme.colors.surface2, theme.colors.statusSuccess)} width={34} height={34} color={theme.colors.foreground} />
          <View>
            <Text style={{ color: theme.colors.foreground, fontSize: FONT.row, fontWeight: "700" }}>
              {viewed.size} / {item.files.length}
            </Text>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: FONT.meta }}>files viewed</Text>
          </View>
        </View>
      </View>

      {/* What was asked and what the agent said */}
      {asked || summary ? (
        <View style={{ paddingHorizontal: 20, paddingVertical: 8, gap: 4, borderBottomWidth: 1, borderBottomColor: theme.colors.border, backgroundColor: theme.colors.surface1 }}>
          {asked ? (
            <View style={{ flexDirection: "row", gap: 8, alignItems: "flex-start" }} accessible accessibilityLabel={`You asked: ${asked}`}>
              <LineIcon name="user-round" size={14} color={theme.colors.foregroundMuted} />
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: FONT.body, flex: 1 }} numberOfLines={more ? undefined : 1}>
                {asked}
              </Text>
            </View>
          ) : null}
          {summary ? (
            <View style={{ flexDirection: "row", gap: 8, alignItems: "flex-start" }}>
              <LineIcon name="message-square-text" size={14} color={theme.colors.foregroundMuted} />
              <Text style={{ color: theme.colors.foreground, fontSize: FONT.body, lineHeight: 19, flex: 1 }} numberOfLines={more ? undefined : 1}>
                {summary}
              </Text>
              <Pressable accessibilityRole="button" accessibilityState={{ expanded: more }} accessibilityLabel={more ? "Show less of the agent's note" : "Show all of the agent's note"} onPress={() => setMore(!more)} hitSlop={8} style={{ flexDirection: "row", alignItems: "center", gap: 2 }}>
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: FONT.meta, fontWeight: "600" }}>{more ? "Less" : "More"}</Text>
                <LineIcon name={more ? "chevron-up" : "chevron-down"} size={13} color={theme.colors.foregroundMuted} />
              </Pressable>
            </View>
          ) : null}
        </View>
      ) : null}

      {/* Files and diff */}
      <View style={{ flex: 1, flexDirection: "row", minHeight: 0 }}>
        <View style={{ width: 300, borderRightWidth: 1, borderRightColor: theme.colors.border, backgroundColor: theme.colors.surface1 }}>
          <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 18, paddingTop: 12, paddingBottom: 6 }}>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontWeight: "700", letterSpacing: 0.8, flex: 1 }}>FILES · {item.files.length}</Text>
            <Delta theme={theme} added={item.linesAdded} removed={item.linesRemoved} />
          </View>
          <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 8, paddingBottom: 12, gap: 1 }}>
            {item.files.map((entry) => (
              <FileItem key={entry.path} theme={theme} file={entry} active={entry.path === file?.path} viewed={viewed.has(entry.path)} comments={fileComments(entry.path).length + earlierComments(entry.path).filter((comment) => !comment.resolved).length} changed={since && changedSince.has(entry.path)} dim={since && !changedSince.has(entry.path)} onPress={() => setCurrent(entry.path)} />
            ))}
          </ScrollView>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 18, paddingVertical: 10, borderTopWidth: 1, borderTopColor: theme.colors.border }}>
            <LineIcon name="keyboard" size={14} color={theme.colors.foregroundMuted} />
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: FONT.meta }}>j / k files · v viewed · click a line</Text>
          </View>
        </View>

        <View style={{ flex: 1, minWidth: 0 }}>
          {file ? (
            <>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 18, paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: theme.colors.border }}>
                <LineIcon name={file.deleted ? "file-minus" : file.untracked ? "file-plus" : "file"} size={15} color={theme.colors.foregroundMuted} />
                <Text style={{ fontFamily: MONO, fontSize: FONT.body, flexShrink: 1 }} numberOfLines={1} ellipsizeMode="head">
                  <Text style={{ color: theme.colors.foregroundMuted }}>{split(file.path).dir}</Text>
                  <Text style={{ color: theme.colors.foreground, fontWeight: "700" }}>{split(file.path).name}</Text>
                </Text>
                <Delta theme={theme} added={file.added} removed={file.removed} />
                <View style={{ flex: 1 }} />
                <Button theme={theme} icon={isViewed ? "check" : "eye"} label={isViewed ? "Viewed" : "Mark viewed"} onPress={() => void toggleViewed()} accessibilityLabel={isViewed ? `${file.path} is viewed. Mark it not viewed.` : `Mark ${file.path} viewed and go to the next file`} />
                <Button theme={theme} icon="chevron-right" label="Next file" onPress={() => move(1)} />
              </View>
              <ScrollView style={{ flex: 1, backgroundColor: theme.colors.surface0 }}>
                <DiffView theme={theme} item={item} file={file} diff={diffs[diffKey(file.path)]} comments={fileComments(file.path)} earlier={earlierComments(file.path)} />
              </ScrollView>
            </>
          ) : (
            <Text style={{ padding: 20, color: theme.colors.foregroundMuted }}>No files.</Text>
          )}
        </View>
      </View>

      {/* Decide */}
      {mode !== "idle" ? (
        <View style={{ paddingHorizontal: 20, paddingVertical: 12, borderTopWidth: 1, borderTopColor: theme.colors.border, backgroundColor: theme.colors.surface1 }}>
          {mode === "pr" ? <PrPanel theme={theme} item={item} onDone={onBack} onCancel={() => setMode("idle")} /> : <RequestPanel theme={theme} item={item} initialNote={initialNote} onDone={onBack} onCancel={() => setMode("idle")} />}
        </View>
      ) : (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 20, paddingVertical: 12, borderTopWidth: 1, borderTopColor: theme.colors.border, backgroundColor: theme.colors.surface1 }}>
          <LineIcon name="message-square-text" size={15} color={openCount > 0 ? theme.colors.statusWarning : theme.colors.foregroundMuted} />
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: FONT.body, flex: 1 }} numberOfLines={1}>
            <Text style={{ color: theme.colors.foreground, fontWeight: "700" }}>{openCount === 0 ? "No open comments" : `${openCount} open comment${openCount === 1 ? "" : "s"}`}</Text>
            {openCount > 0 ? " · sent to the agent with Request changes" : ""}
          </Text>
          {onOpenChat ? <Button theme={theme} icon="message-square" label="Chat" onPress={() => onOpenChat(item.agentId)} accessibilityLabel={`Open chat with ${title}`} /> : null}
          <Button theme={theme} icon="undo-2" label={openCount > 0 ? `Request changes · ${openCount}` : "Request changes"} onPress={() => setMode("back")} accessibilityLabel={`Request changes from ${title}`} />
          <Button theme={theme} primary icon="git-pull-request" label="Approve & open PR" onPress={() => setMode("pr")} accessibilityLabel={`Approve and open a PR for ${title}: check the steps first`} />
        </View>
      )}
    </View>
  );
}
