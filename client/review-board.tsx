/**
 * Review tab board: one list of finished agents, Ready first, then Not ready yet. Every tile
 * carries a project tag instead of project navigation. On a desk, opening one shows the review
 * screen (./review-screen.tsx); compact layouts show the detail as its own screen with the actions
 * pinned at the bottom.
 *
 * Every action is a click: Open PR shows its steps (commit, push, open PR) and runs only from a
 * second click; Send back needs a note; a file's diff is read only when you open that file.
 */
import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { ExternalLink, ScrollView, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { commitAndOpenPr, inboxFileDiff, prForget, prSendToAgent, sendBack, type ChangedFile, type InboxItem, type InboxSnapshot, type TrackedPr } from "../shared/queue";
import { ciFailureNote } from "../shared/review";
import type { LineIconName } from "./line-icons";
import { Button, FONT, LineIcon, MONO, tint } from "./parts";
import { Avatar, Caps, SvgBox } from "./queue-board";
import { Age, CheckGlyph, Chip, Delta, PrPanel, ProjectTag, reviewPalette } from "./review-parts";
import { ReviewScreen } from "./review-screen";
import { branchDiagramSvg, branchGlyphSvg, type ReviewPalette } from "./review-art";
import {
  CHECK_LABEL,
  fixNote,
  barWidth,
  checkState,
  fileRows,
  headline,
  type FileRow,
} from "./review-model";
import { plainSummary } from "./ui-format";


// ---------------------------------------------------------------------------------------------
// Small pieces
// ---------------------------------------------------------------------------------------------

function BranchGlyph({ theme, palette, item }: { theme: PluginTheme; palette: ReviewPalette; item: InboxItem }) {
  const glyph = branchGlyphSvg(palette, item.commitsAhead, item.uncommitted);
  const label = [item.commitsAhead > 0 ? `${item.commitsAhead} commit${item.commitsAhead === 1 ? "" : "s"} ahead` : null, item.uncommitted ? "uncommitted changes" : null].filter(Boolean).join(", ");
  return (
    <View accessible accessibilityLabel={label || "No commits yet"}>
      <SvgBox svg={glyph.svg} width={glyph.width} height={glyph.height} color={theme.colors.foreground} />
    </View>
  );
}

/** Lines added and removed as one bar, green then red, with the numbers beside it. */
function SizeBar({ theme, added, removed, max, numbers = true }: { theme: PluginTheme; added: number; removed: number; max: number; numbers?: boolean }) {
  const width = barWidth(added, removed, max);
  const total = added + removed || 1;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }} accessible accessibilityLabel={`${added} lines added, ${removed} removed`}>
      <View style={{ width: max, flexDirection: "row" }}>
        <View style={{ width, height: 8, borderRadius: 4, overflow: "hidden", flexDirection: "row", backgroundColor: theme.colors.surface2 }}>
          <View style={{ width: `${(added / total) * 100}%`, backgroundColor: theme.colors.statusSuccess }} />
          <View style={{ flex: 1, backgroundColor: removed > 0 ? theme.colors.statusDanger : "transparent" }} />
        </View>
      </View>
      {numbers ? <Delta theme={theme} added={added} removed={removed} /> : null}
    </View>
  );
}

// ---------------------------------------------------------------------------------------------
// Rail and list
// ---------------------------------------------------------------------------------------------

function Tile({ theme, palette, item, now, selected, compact, onPress }: { theme: PluginTheme; palette: ReviewPalette; item: InboxItem; now: number; selected: boolean; compact: boolean; onPress: () => void }) {
  const { title } = headline(item);
  const state = checkState(item);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={`${title}. ${CHECK_LABEL[state]}. ${item.files.length} files.`}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: "row",
        gap: 10,
        paddingHorizontal: 12,
        paddingVertical: 10,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: selected ? theme.colors.border : "transparent",
        backgroundColor: selected ? theme.colors.surface1 : pressed ? tint(theme.colors.foreground, 0.05) : "transparent",
      })}
    >
      <View style={{ paddingTop: 1 }}>
        <CheckGlyph theme={theme} palette={palette} state={state} size={22} />
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 5 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Text style={{ color: theme.colors.foreground, fontSize: FONT.row, fontWeight: "600", flex: 1 }} numberOfLines={1}>
            {title}
          </Text>
          <Age theme={theme} item={item} now={now} />
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <ProjectTag theme={theme} name={item.projectName} compact={compact} />
          <BranchGlyph theme={theme} palette={palette} item={item} />
          {compact ? <View style={{ flex: 1 }} /> : (
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11.5, fontFamily: MONO, flex: 1 }} numberOfLines={1}>
              {item.branch ?? "detached"}
            </Text>
          )}
          <SizeBar theme={theme} added={item.linesAdded} removed={item.linesRemoved} max={compact ? 54 : 64} />
        </View>
      </View>
    </Pressable>
  );
}

/** A Not ready item: the reasons as chips, and a one-click fix that opens a prefilled note (never sent on its own). */
function Blockers({ theme, palette, item, onFix, onReview }: { theme: PluginTheme; palette: ReviewPalette; item: InboxItem; onFix: () => void; onReview: () => void }) {
  const failed = item.blockers.filter((blocker) => blocker.kind === "check_failed");
  const text = { fontSize: FONT.meta, fontWeight: "600" as const };
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, paddingLeft: 44, paddingRight: 12, paddingBottom: 8, marginTop: -4 }}>
      {failed.length > 0 ? (
        failed.slice(0, 2).map((blocker, index) => (
          <Chip key={index} theme={theme} tone={theme.colors.statusDanger}>
            <LineIcon name="x" size={13} color={theme.colors.statusDanger} />
            <Text style={[text, { color: theme.colors.statusDanger, maxWidth: 230 }]} numberOfLines={1}>
              {blocker.text}
            </Text>
          </Chip>
        ))
      ) : (
        <Chip theme={theme}>
          <CheckGlyph theme={theme} palette={palette} state="none" size={14} />
          <Text style={[text, { color: theme.colors.foregroundMuted }]}>No checks run</Text>
        </Chip>
      )}
      <Pressable accessibilityRole="button" accessibilityLabel={failed.length > 0 ? `Send the failure back to ${headline(item).title}` : `Ask ${headline(item).title} to run the tests`} onPress={onFix} style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}>
        <Chip theme={theme}>
          <LineIcon name={failed.length > 0 ? "undo-2" : "flask-conical"} size={13} color={theme.colors.statusWarning} />
          <Text style={[text, { color: theme.colors.foreground }]}>{failed.length > 0 ? "Send back the failure" : "Ask it to test"}</Text>
        </Chip>
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel={`Review ${headline(item).title} anyway`} onPress={onReview} style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}>
        <Chip theme={theme}>
          <LineIcon name="eye" size={13} color={theme.colors.foreground} />
          <Text style={[text, { color: theme.colors.foreground }]}>Review anyway</Text>
        </Chip>
      </Pressable>
    </View>
  );
}

function ListPane({
  theme,
  palette,
  snapshot,
  open,
  selectedId,
  onSelect,
  onFix,
  compact,
  header,
}: {
  theme: PluginTheme;
  palette: ReviewPalette;
  snapshot: InboxSnapshot;
  open: InboxItem[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onFix: (id: string) => void;
  compact: boolean;
  header?: ReactNode;
}) {
  const [showNotReady, setShowNotReady] = useState(true);
  // One list, oldest first; each tile carries its project tag.
  const sorted = [...open].sort((a, b) => a.finishedAt - b.finishedAt);
  const ready = sorted.filter((item) => item.ready);
  const notReady = sorted.filter((item) => !item.ready);
  const readyCount = ready.length;
  return (
    <View style={{ gap: 6 }}>
      {header}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingBottom: 4 }}>
        <Text accessibilityRole="header" style={{ color: theme.colors.foreground, fontSize: compact ? 17 : 20, fontWeight: "700", flex: 1 }} numberOfLines={1}>
          Ready for review
        </Text>
        <Chip theme={theme}>
          <CheckGlyph theme={theme} palette={palette} state="pass" size={14} />
          <Text style={{ color: theme.colors.foreground, fontSize: FONT.body, fontWeight: "700" }}>{readyCount}</Text>
        </Chip>
      </View>
      {open.length === 0 ? (
        <View style={{ alignItems: "center", paddingVertical: 32, gap: 8 }}>
          <CheckGlyph theme={theme} palette={palette} state="pass" size={34} />
          <Text style={{ color: theme.colors.foreground, fontSize: FONT.row, fontWeight: "600" }}>Nothing to review on {snapshot.hostLabel}</Text>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: FONT.meta, textAlign: "center" }}>Agents show up here when they finish with changes and their checks pass.</Text>
        </View>
      ) : readyCount === 0 ? (
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: FONT.body, paddingVertical: 8, paddingHorizontal: 4 }}>Nothing ready yet.</Text>
      ) : null}
      {ready.length > 0 ? (
        <View style={{ gap: 2 }}>
          {ready.map((item) => (
            <View key={item.id}>
              <Tile theme={theme} palette={palette} item={item} now={snapshot.generatedAt} selected={item.id === selectedId} compact={compact} onPress={() => onSelect(item.id)} />
              <RoundChip theme={theme} item={item} />
            </View>
          ))}
        </View>
      ) : null}
      {notReady.length > 0 ? (
        <View style={{ marginTop: 10, paddingTop: 8, borderTopWidth: 1, borderTopColor: theme.colors.border, gap: 2 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: showNotReady }}
            accessibilityLabel={`Not ready yet, ${notReady.length}. ${showNotReady ? "Fold" : "Show"}.`}
            onPress={() => setShowNotReady(!showNotReady)}
            style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 4, paddingVertical: 8 }}
          >
            <LineIcon name={showNotReady ? "chevron-down" : "chevron-right"} size={13} color={theme.colors.foregroundMuted} />
            <Caps theme={theme}>NOT READY YET · {notReady.length}</Caps>
          </Pressable>
          {showNotReady
            ? notReady.map((item) => (
                <View key={item.id}>
                  <Tile theme={theme} palette={palette} item={item} now={snapshot.generatedAt} selected={item.id === selectedId} compact={compact} onPress={() => onSelect(item.id)} />
                  <RoundChip theme={theme} item={item} />
                  <Blockers theme={theme} palette={palette} item={item} onFix={() => onFix(item.id)} onReview={() => onSelect(item.id)} />
                </View>
              ))
            : null}
        </View>
      ) : null}
      {snapshot.prs.length > 0 ? <PrList theme={theme} prs={snapshot.prs} compact={compact} /> : null}
    </View>
  );
}

/** Round 2 and up: it came back after Request changes. Shows how much changed since your review. */
function RoundChip({ theme, item }: { theme: PluginTheme; item: InboxItem }) {
  if (item.round < 2) return null;
  const open = item.comments.filter((comment) => comment.round < item.round && !comment.resolved).length;
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, paddingLeft: 44, paddingRight: 12, paddingBottom: 8, marginTop: -4 }}>
      <Chip theme={theme} tone={theme.colors.statusWarning}>
        <LineIcon name="undo-2" size={13} color={theme.colors.statusWarning} />
        <Text style={{ color: theme.colors.foreground, fontSize: FONT.meta, fontWeight: "600" }}>
          Round {item.round} · {item.sinceReview.length} file{item.sinceReview.length === 1 ? "" : "s"} changed since your review
        </Text>
      </Chip>
      {open > 0 ? (
        <Chip theme={theme}>
          <LineIcon name="message-square-text" size={13} color={theme.colors.statusWarning} />
          <Text style={{ color: theme.colors.foreground, fontSize: FONT.meta, fontWeight: "600" }}>{open} to check</Text>
        </Chip>
      ) : null}
    </View>
  );
}

// ---------------------------------------------------------------------------------------------
// Opened PRs
// ---------------------------------------------------------------------------------------------

function PrStatusChips({ theme, pr }: { theme: PluginTheme; pr: TrackedPr }) {
  const text = { color: theme.colors.foreground, fontSize: FONT.meta, fontWeight: "600" as const };
  const chips: ReactNode[] = [];
  if (pr.state === "merged") {
    chips.push(
      <Chip key="state" theme={theme} tone={theme.colors.accent}>
        <LineIcon name="git-merge" size={13} color={theme.colors.accent} />
        <Text style={text}>Merged</Text>
      </Chip>,
    );
  } else if (pr.state === "closed") {
    chips.push(
      <Chip key="state" theme={theme}>
        <LineIcon name="git-pull-request-closed" size={13} color={theme.colors.foregroundMuted} />
        <Text style={text}>Closed</Text>
      </Chip>,
    );
  } else {
    if (pr.checks === "pending")
      chips.push(
        <Chip key="checks" theme={theme} tone={theme.colors.statusWarning}>
          <LineIcon name="clock" size={13} color={theme.colors.statusWarning} />
          <Text style={text}>Checks running</Text>
        </Chip>,
      );
    if (pr.checks === "passing")
      chips.push(
        <Chip key="checks" theme={theme} tone={theme.colors.statusSuccess}>
          <LineIcon name="check" size={13} color={theme.colors.statusSuccess} />
          <Text style={text}>Checks passed</Text>
        </Chip>,
      );
    if (pr.checks === "failing")
      chips.push(
        <Chip key="checks" theme={theme} tone={theme.colors.statusDanger}>
          <LineIcon name="x" size={13} color={theme.colors.statusDanger} />
          <Text style={[text, { maxWidth: 220 }]} numberOfLines={1}>
            CI failed{pr.failedChecks.length > 0 ? ` · ${pr.failedChecks.join(", ")}` : ""}
          </Text>
        </Chip>,
      );
    if (pr.review === "approved")
      chips.push(
        <Chip key="review" theme={theme} tone={theme.colors.statusSuccess}>
          <LineIcon name="user-round" size={13} color={theme.colors.statusSuccess} />
          <Text style={text}>Approved</Text>
        </Chip>,
      );
    if (pr.review === "changes_requested")
      chips.push(
        <Chip key="review" theme={theme} tone={theme.colors.statusWarning}>
          <LineIcon name="user-round" size={13} color={theme.colors.statusWarning} />
          <Text style={text}>Changes requested</Text>
        </Chip>,
      );
  }
  if (pr.error && pr.state !== "merged" && pr.state !== "closed")
    chips.push(
      <Chip key="error" theme={theme}>
        <LineIcon name="x" size={13} color={theme.colors.foregroundMuted} />
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: FONT.meta, maxWidth: 240 }} numberOfLines={1}>
          {pr.error}
        </Text>
      </Chip>,
    );
  return <>{chips}</>;
}

function PrRow({ theme, pr, compact }: { theme: PluginTheme; pr: TrackedPr; compact: boolean }) {
  const toast = useToast();
  const send = useRpc(prSendToAgent);
  const forget = useRpc(prForget);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const color = pr.state === "merged" ? theme.colors.accent : pr.state === "closed" ? theme.colors.foregroundMuted : pr.checks === "failing" ? theme.colors.statusDanger : theme.colors.statusSuccess;
  const icon: LineIconName = pr.state === "merged" ? "git-merge" : pr.state === "closed" ? "git-pull-request-closed" : "git-pull-request";

  async function go(): Promise<void> {
    if (!note?.trim()) return;
    setBusy(true);
    try {
      const result = await send({ url: pr.url, note: note.trim() });
      if (result.ok) {
        toast.show(result.message);
        setNote(null);
      } else toast.error(result.message);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={{ paddingHorizontal: 12, paddingVertical: 10, gap: 6, borderRadius: 12 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <View style={{ width: 22, alignItems: "center" }}>
          <LineIcon name={icon} size={18} color={color} />
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <ExternalLink href={pr.url} accessibilityLabel={`Open PR ${pr.number ?? ""}: ${pr.title}`}>
            <Text style={{ color: theme.colors.foreground, fontSize: FONT.row, fontWeight: "600" }} numberOfLines={1}>
              {pr.title} <Text style={{ color: theme.colors.foregroundMuted, fontWeight: "400" }}>#{pr.number ?? "?"}</Text>
            </Text>
          </ExternalLink>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel={`Stop following PR ${pr.number ?? ""}`} hitSlop={8} onPress={() => void forget({ url: pr.url }).catch(() => undefined)}>
          <LineIcon name="x" size={14} color={theme.colors.foregroundMuted} />
        </Pressable>
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, paddingLeft: 32 }}>
        <ProjectTag theme={theme} name={pr.projectName} compact={compact} />
        <PrStatusChips theme={theme} pr={pr} />
        {pr.state === "open" && pr.checks === "failing" && note === null ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Send the CI failure to the agent" onPress={() => setNote(ciFailureNote(pr))} style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}>
            <Chip theme={theme}>
              <LineIcon name="undo-2" size={13} color={theme.colors.statusWarning} />
              <Text style={{ color: theme.colors.foreground, fontSize: FONT.meta, fontWeight: "600" }}>Send failure to agent</Text>
            </Chip>
          </Pressable>
        ) : null}
      </View>
      {note !== null ? (
        <View style={{ marginLeft: 32, borderWidth: 1.5, borderColor: theme.colors.statusWarning, borderRadius: 12, padding: 10, gap: 8, backgroundColor: theme.colors.surface1 }}>
          <TextInput
            accessibilityLabel="Note for the agent"
            multiline
            autoFocus
            value={note}
            onChangeText={setNote}
            style={{ minHeight: 96, textAlignVertical: "top", borderWidth: 1, borderColor: theme.colors.border, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 7, fontSize: FONT.body, color: theme.colors.foreground, backgroundColor: theme.colors.surface0 }}
          />
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Button theme={theme} primary icon="send" label="Send to the agent" busy={busy} disabled={busy || !note.trim()} onPress={() => void go()} />
            <Button theme={theme} label="Cancel" disabled={busy} onPress={() => setNote(null)} />
          </View>
        </View>
      ) : null}
    </View>
  );
}

function PrList({ theme, prs, compact }: { theme: PluginTheme; prs: TrackedPr[]; compact: boolean }) {
  return (
    <View style={{ marginTop: 10, paddingTop: 8, borderTopWidth: 1, borderTopColor: theme.colors.border, gap: 2 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 4, paddingVertical: 8 }}>
        <LineIcon name="git-pull-request" size={13} color={theme.colors.foregroundMuted} />
        <Caps theme={theme}>OPENED PRS · {prs.length}</Caps>
      </View>
      {prs.map((pr) => (
        <PrRow key={pr.url} theme={theme} pr={pr} compact={compact} />
      ))}
    </View>
  );
}

// ---------------------------------------------------------------------------------------------
// Detail
// ---------------------------------------------------------------------------------------------

type Mode = "idle" | "pr" | "back";

function DiffBlock({ theme, text, truncated }: { theme: PluginTheme; text: string; truncated: boolean }) {
  const lines = text.split("\n");
  return (
    <ScrollView horizontal style={{ backgroundColor: theme.colors.surface0, borderTopWidth: 1, borderTopColor: theme.colors.border, maxHeight: 360 }} contentContainerStyle={{ flexGrow: 1 }}>
      <View style={{ paddingVertical: 6, flexGrow: 1 }}>
        {lines.map((line, index) => {
          const add = line.startsWith("+");
          const del = line.startsWith("-");
          const hunk = line.startsWith("@@");
          return (
            <Text
              key={index}
              selectable
              style={{
                fontFamily: MONO,
                fontSize: FONT.meta,
                lineHeight: 19,
                paddingHorizontal: 12,
                color: hunk ? theme.colors.foregroundMuted : theme.colors.foreground,
                backgroundColor: add ? tint(theme.colors.statusSuccess, 0.13) : del ? tint(theme.colors.statusDanger, 0.13) : "transparent",
              }}
            >
              {line.length === 0 ? " " : line.replace(/^ /, " ")}
            </Text>
          );
        })}
        {truncated ? <Text style={{ fontFamily: MONO, fontSize: FONT.meta, paddingHorizontal: 12, color: theme.colors.foregroundMuted }}>… more in Open chat → Changes</Text> : null}
      </View>
    </ScrollView>
  );
}

function FileLine({
  theme,
  file,
  dir,
  name,
  indent,
  open,
  onPress,
  compact,
}: {
  theme: PluginTheme;
  file: ChangedFile;
  dir: string;
  name: string;
  indent: boolean;
  open: boolean;
  onPress: () => void;
  compact: boolean;
}) {
  const icon = file.deleted ? "file-minus" : file.untracked ? "file-plus" : "file";
  const iconColor = file.deleted ? theme.colors.statusDanger : file.untracked ? theme.colors.statusSuccess : theme.colors.foregroundMuted;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: open }}
      accessibilityLabel={`${file.path}${file.untracked ? ", new" : file.deleted ? ", deleted" : ""}. ${open ? "Hide" : "Show"} diff.`}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        paddingVertical: 8,
        paddingLeft: indent ? 34 : 12,
        paddingRight: 12,
        borderTopWidth: 1,
        borderTopColor: theme.colors.border,
        backgroundColor: open ? theme.colors.surface2 : pressed ? tint(theme.colors.foreground, 0.04) : "transparent",
      })}
    >
      <LineIcon name={icon} size={14} color={iconColor} />
      <Text style={{ flex: 1, fontFamily: MONO, fontSize: FONT.meta + 0.5 }} numberOfLines={1} ellipsizeMode="middle">
        {compact ? null : <Text style={{ color: theme.colors.foregroundMuted }}>{dir}</Text>}
        <Text style={{ color: file.deleted ? theme.colors.foregroundMuted : theme.colors.foreground, fontWeight: "700", textDecorationLine: file.deleted ? "line-through" : "none" }}>{name}</Text>
      </Text>
      <SizeBar theme={theme} added={file.added ?? 0} removed={file.removed ?? 0} max={compact ? 44 : 120} numbers={false} />
      <View style={{ width: compact ? 70 : 96, alignItems: "flex-end" }}>
        <Delta theme={theme} added={file.added} removed={file.removed} />
      </View>
    </Pressable>
  );
}

function FilesCard({ theme, item, compact }: { theme: PluginTheme; item: InboxItem; compact: boolean }) {
  const readDiff = useRpc(inboxFileDiff);
  const rows = useMemo(() => fileRows(item.files), [item.files]);
  const [folders, setFolders] = useState<Set<string>>(() => new Set(rows.length <= 4 ? rows.filter((row) => row.kind === "folder").map((row) => row.dir) : []));
  const [openPath, setOpenPath] = useState<string | null>(null);
  const [diffs, setDiffs] = useState<Record<string, { text: string; truncated: boolean } | "loading">>({});

  useEffect(() => {
    setOpenPath(null);
    setDiffs({});
  }, [item.id, item.finishedAt]);

  async function toggleFile(path: string): Promise<void> {
    if (openPath === path) {
      setOpenPath(null);
      return;
    }
    setOpenPath(path);
    if (diffs[path]) return;
    setDiffs((was) => ({ ...was, [path]: "loading" }));
    try {
      const result = await readDiff({ itemId: item.id, path });
      setDiffs((was) => ({ ...was, [path]: { text: result.ok ? result.diff || "No line changes." : result.message, truncated: result.truncated } }));
    } catch (error) {
      setDiffs((was) => ({ ...was, [path]: { text: error instanceof Error ? error.message : String(error), truncated: false } }));
    }
  }

  const diffFor = (path: string) => {
    if (openPath !== path) return null;
    const diff = diffs[path];
    if (!diff || diff === "loading") return <Text style={{ padding: 12, color: theme.colors.foregroundMuted, fontSize: FONT.meta, borderTopWidth: 1, borderTopColor: theme.colors.border }}>Reading the diff…</Text>;
    return <DiffBlock theme={theme} text={diff.text} truncated={diff.truncated} />;
  };

  const renderRow = (row: FileRow) => {
    if (row.kind === "file") {
      return (
        <View key={row.file.path}>
          <FileLine theme={theme} file={row.file} dir={row.dir} name={row.name} indent={false} open={openPath === row.file.path} onPress={() => void toggleFile(row.file.path)} compact={compact} />
          {diffFor(row.file.path)}
        </View>
      );
    }
    const open = folders.has(row.dir);
    return (
      <View key={row.dir}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          accessibilityLabel={`${row.dir}, ${row.files.length} files. ${open ? "Close" : "Open"} folder.`}
          onPress={() =>
            setFolders((was) => {
              const next = new Set(was);
              if (next.has(row.dir)) next.delete(row.dir);
              else next.add(row.dir);
              return next;
            })
          }
          style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 8, paddingLeft: 6, paddingRight: 12, borderTopWidth: 1, borderTopColor: theme.colors.border, backgroundColor: pressed ? tint(theme.colors.foreground, 0.04) : "transparent" })}
        >
          <LineIcon name={open ? "chevron-down" : "chevron-right"} size={13} color={theme.colors.foregroundMuted} />
          <LineIcon name={open ? "folder-open" : "folder"} size={14} color={theme.colors.foregroundMuted} />
          <Text style={{ flex: 1, fontFamily: MONO, fontSize: FONT.meta + 0.5, marginLeft: 4 }} numberOfLines={1}>
            <Text style={{ color: theme.colors.foreground, fontWeight: "700" }}>{row.dir}</Text>
            <Text style={{ color: theme.colors.foregroundMuted }}>{`  · ${row.files.length}`}</Text>
          </Text>
          <SizeBar theme={theme} added={row.added} removed={row.removed} max={compact ? 44 : 120} numbers={false} />
          <View style={{ width: compact ? 70 : 96, alignItems: "flex-end" }}>
            <Delta theme={theme} added={row.added} removed={row.removed} />
          </View>
        </Pressable>
        {open
          ? row.files.map((entry) => (
              <View key={entry.file.path}>
                <FileLine theme={theme} file={entry.file} dir={entry.dir} name={entry.name} indent open={openPath === entry.file.path} onPress={() => void toggleFile(entry.file.path)} compact={compact} />
                {diffFor(entry.file.path)}
              </View>
            ))
          : null}
      </View>
    );
  };

  return (
    <View style={{ borderWidth: 1, borderColor: theme.colors.border, borderRadius: 12, overflow: "hidden", backgroundColor: theme.colors.surface0 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 12, paddingVertical: 9, backgroundColor: theme.colors.surface1 }}>
        <LineIcon name="files" size={14} color={theme.colors.foregroundMuted} />
        <Caps theme={theme}>
          {item.files.length} FILE{item.files.length === 1 ? "" : "S"}
        </Caps>
        <View style={{ marginLeft: "auto" }}>
          <Delta theme={theme} added={item.linesAdded} removed={item.linesRemoved} />
        </View>
      </View>
      {rows.map(renderRow)}
    </View>
  );
}

function SendBackPanel({ theme, item, initialNote, onDone, onCancel }: { theme: PluginTheme; item: InboxItem; initialNote: string; onDone: () => void; onCancel: () => void }) {
  const toast = useToast();
  const back = useRpc(sendBack);
  const [note, setNote] = useState(initialNote);
  const [busy, setBusy] = useState(false);
  async function go(): Promise<void> {
    setBusy(true);
    try {
      const result = await back({ itemId: item.id, note: note.trim() });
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
        <Text style={{ color: theme.colors.foreground, fontSize: FONT.body, fontWeight: "600" }}>Becomes its next prompt</Text>
      </View>
      <TextInput
        accessibilityLabel={`Note for ${headline(item).title}`}
        multiline
        autoFocus
        value={note}
        onChangeText={setNote}
        placeholder="What should it change?"
        placeholderTextColor={theme.colors.foregroundMuted}
        style={{ minHeight: 70, textAlignVertical: "top", borderWidth: 1, borderColor: theme.colors.border, borderRadius: 9, paddingHorizontal: 10, paddingVertical: 8, fontSize: FONT.body, color: theme.colors.foreground, backgroundColor: theme.colors.surface0 }}
      />
      <View style={{ flexDirection: "row", gap: 8 }}>
        <Button theme={theme} primary icon="send" label="Send back" busy={busy} disabled={busy || !note.trim()} onPress={() => void go()} />
        <Button theme={theme} label="Cancel" disabled={busy} onPress={onCancel} />
      </View>
    </View>
  );
}

function Actions({ theme, item, mode, setMode, onOpenChat, compact }: { theme: PluginTheme; item: InboxItem; mode: Mode; setMode: (mode: Mode) => void; onOpenChat: ((agentId: string) => void) | null; compact: boolean }) {
  const title = headline(item).title;
  if (compact) {
    return (
      <View style={{ flexDirection: "row", gap: 8, padding: 10, borderTopWidth: 1, borderTopColor: theme.colors.border, backgroundColor: theme.colors.surface1 }}>
        <View style={{ flex: 1 }}>
          <Button theme={theme} primary icon="git-pull-request" label="Open PR" disabled={mode === "pr"} onPress={() => setMode("pr")} accessibilityLabel={`Open a PR for ${title}: check the steps first`} />
        </View>
        <Button theme={theme} icon="undo-2" label="" onPress={() => setMode("back")} accessibilityLabel={`Send ${title} back with a note`} />
        {onOpenChat ? <Button theme={theme} icon="message-square" label="" onPress={() => onOpenChat(item.agentId)} accessibilityLabel={`Open chat with ${title}`} /> : null}
      </View>
    );
  }
  return (
    <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
      {mode === "pr" ? null : <Button theme={theme} primary icon="git-pull-request" label="Open PR" onPress={() => setMode("pr")} accessibilityLabel={`Open a PR for ${title}: check the steps first`} />}
      {mode === "back" ? null : <Button theme={theme} icon="undo-2" label="Send back" onPress={() => setMode("back")} accessibilityLabel={`Send ${title} back with a note`} />}
      {onOpenChat ? <Button theme={theme} icon="message-square" label="Chat" onPress={() => onOpenChat(item.agentId)} accessibilityLabel={`Open chat with ${title}`} /> : null}
    </View>
  );
}

function Detail({
  theme,
  palette,
  item,
  now,
  compact,
  width,
  mode,
  setMode,
  initialNote,
  onOpenChat,
}: {
  theme: PluginTheme;
  palette: ReviewPalette;
  item: InboxItem;
  now: number;
  compact: boolean;
  width: number;
  mode: Mode;
  setMode: (mode: Mode) => void;
  initialNote: string;
  onOpenChat: ((agentId: string) => void) | null;
}) {
  const { title, asked } = headline(item);
  const state = checkState(item);
  const [more, setMore] = useState(false);
  useEffect(() => setMore(false), [item.id]);
  const diagram = branchDiagramSvg(palette, { base: item.baseBranch ?? "base", branch: item.branch ?? "detached", ahead: item.commitsAhead, dirty: item.uncommitted }, Math.max(240, width));
  const checks = item.checks.length > 0 ? item.checks : item.failedChecks.map((line) => ({ command: line, passed: false, line: null }));
  const summary = item.summary ? plainSummary(item.summary) : null;
  const project = item.projectName ?? null;

  return (
    <View style={{ gap: 16 }}>
      <View style={{ flexDirection: "row", gap: 14, alignItems: "flex-start", flexWrap: "wrap" }}>
        {compact ? null : <CheckGlyph theme={theme} palette={palette} state={state} size={34} />}
        <View style={{ flex: 1, minWidth: 220, gap: 4 }}>
          {compact ? null : (
            <Text accessibilityRole="header" style={{ color: theme.colors.foreground, fontSize: 20, fontWeight: "700", lineHeight: 26 }}>
              {title}
            </Text>
          )}
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            {project ? (
              <>
                <Avatar theme={theme} name={project} size={16} />
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: FONT.meta }}>{project}</Text>
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: FONT.meta }}>·</Text>
              </>
            ) : null}
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: FONT.meta }}>{item.provider}</Text>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: FONT.meta }}>·</Text>
            <Age theme={theme} item={item} now={now} />
          </View>
        </View>
        {compact ? null : <Actions theme={theme} item={item} mode={mode} setMode={setMode} onOpenChat={onOpenChat} compact={false} />}
      </View>

      {mode === "pr" ? <PrPanel theme={theme} item={item} onDone={() => setMode("idle")} onCancel={() => setMode("idle")} /> : null}
      {mode === "back" ? <SendBackPanel theme={theme} item={item} initialNote={initialNote} onDone={() => setMode("idle")} onCancel={() => setMode("idle")} /> : null}

      <View style={{ gap: 10 }}>
        <View style={{ flexShrink: 1 }} accessible accessibilityLabel={`Branch ${item.branch ?? "detached"} off ${item.baseBranch ?? "the base"}: ${item.commitsAhead} commits ahead${item.uncommitted ? ", plus uncommitted changes" : ""}`}>
          <SvgBox svg={diagram.svg} width={diagram.width} height={diagram.height} color={theme.colors.foreground} />
        </View>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {checks.length === 0 ? (
            <Chip theme={theme}>
              <CheckGlyph theme={theme} palette={palette} state="none" size={16} />
              <Text style={{ color: theme.colors.foreground, fontSize: FONT.body, fontWeight: "600" }}>No checks run</Text>
            </Chip>
          ) : (
            checks.map((check, index) => (
              <Chip key={`${check.command}-${index}`} theme={theme} tone={check.passed ? undefined : theme.colors.statusDanger}>
                <CheckGlyph theme={theme} palette={palette} state={check.passed ? "pass" : "fail"} size={16} />
                <Text style={{ color: theme.colors.foreground, fontSize: FONT.body, fontWeight: "600", fontFamily: MONO }}>{check.command}</Text>
                {check.line ? (
                  <Text style={{ color: theme.colors.foregroundMuted, fontSize: FONT.meta, maxWidth: 260 }} numberOfLines={1}>
                    {check.line}
                  </Text>
                ) : null}
              </Chip>
            ))
          )}
        </View>
      </View>

      <View style={{ gap: 8 }}>
        {asked ? (
          <View style={{ flexDirection: "row", gap: 10, alignItems: "flex-start" }} accessible accessibilityLabel={`You asked: ${asked}`}>
            <LineIcon name="user-round" size={15} color={theme.colors.foregroundMuted} />
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: FONT.body, lineHeight: 19, flex: 1 }} numberOfLines={more ? undefined : 1}>
              {asked}
            </Text>
          </View>
        ) : null}
        {summary ? (
          <View style={{ flexDirection: "row", gap: 10, alignItems: "flex-start" }}>
            <LineIcon name="message-square-text" size={15} color={theme.colors.foregroundMuted} />
            <Text style={{ color: theme.colors.foreground, fontSize: FONT.body + 0.5, lineHeight: 20, flex: 1 }} numberOfLines={more ? undefined : 2}>
              {summary}
            </Text>
            <Pressable accessibilityRole="button" accessibilityState={{ expanded: more }} accessibilityLabel={more ? "Show less of the agent's note" : "Show all of the agent's note"} onPress={() => setMore(!more)} hitSlop={8} style={{ flexDirection: "row", alignItems: "center", gap: 2 }}>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: FONT.meta, fontWeight: "600" }}>{more ? "Less" : "More"}</Text>
              <LineIcon name={more ? "chevron-up" : "chevron-down"} size={13} color={theme.colors.foregroundMuted} />
            </Pressable>
          </View>
        ) : null}
      </View>

      <FilesCard key={item.id} theme={theme} item={item} compact={compact} />
    </View>
  );
}

// ---------------------------------------------------------------------------------------------
// The board
// ---------------------------------------------------------------------------------------------

export function ReviewBoard({
  theme,
  compact,
  snapshot,
  onOpenChat,
  initialId = null,
}: {
  theme: PluginTheme;
  compact: boolean;
  snapshot: InboxSnapshot;
  /** Kept for callers; the board shows this host only, with a project tag on every item. */
  hostId: string;
  onOpenChat: ((agentId: string) => void) | null;
  /** Opens with this item selected (a Review card on the Live board). */
  initialId?: string | null;
}) {
  const palette = useMemo(() => reviewPalette(theme), [theme]);
  const open = useMemo(() => snapshot.items.filter((item) => item.state === "open"), [snapshot]);
  const [selectedId, setSelectedId] = useState<string | null>(initialId);
  const [mode, setMode] = useState<Mode>("idle");
  const [note, setNote] = useState("");

  const selected = open.find((item) => item.id === selectedId);
  const select = (id: string) => {
    setSelectedId(id);
    setMode("idle");
    setNote("");
  };
  /** A Not ready item's fix: open it with Request changes and the note filled in. Sending is still a click. */
  const fix = (id: string) => {
    const item = open.find((candidate) => candidate.id === id);
    setSelectedId(id);
    setMode("back");
    setNote(item ? fixNote(item) : "");
  };
  const back = () => {
    setSelectedId(null);
    setMode("idle");
    setNote("");
  };

  if (compact) {
    if (selected) {
      const { title } = headline(selected);
      return (
        <View style={{ flex: 1 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 12, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: theme.colors.border }}>
            <Pressable accessibilityRole="button" accessibilityLabel="Back to the list" onPress={back} hitSlop={10}>
              <LineIcon name="chevron-left" size={20} color={theme.colors.foreground} />
            </Pressable>
            <CheckGlyph theme={theme} palette={palette} state={checkState(selected)} size={20} />
            <Text accessibilityRole="header" style={{ color: theme.colors.foreground, fontSize: FONT.title, fontWeight: "700", flex: 1 }} numberOfLines={2}>
              {title}
            </Text>
          </View>
          <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 12 }}>
            <Detail theme={theme} palette={palette} item={selected} now={snapshot.generatedAt} compact width={320} mode={mode} setMode={setMode} initialNote={note} onOpenChat={onOpenChat} />
          </ScrollView>
          {mode === "idle" ? <Actions theme={theme} item={selected} mode={mode} setMode={setMode} onOpenChat={onOpenChat} compact /> : null}
        </View>
      );
    }
    return (
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 12, gap: 8 }}>
        <ListPane theme={theme} palette={palette} snapshot={snapshot} open={open} selectedId={null} onSelect={select} onFix={fix} compact />
      </ScrollView>
    );
  }

  if (selected) {
    return (
      <ReviewScreen key={selected.id} theme={theme} palette={palette} item={selected} now={snapshot.generatedAt} mode={mode} setMode={setMode} initialNote={note} onBack={back} onOpenChat={onOpenChat} />
    );
  }

  return (
    <View style={{ flex: 1, flexDirection: "row" }}>
      <ScrollView style={{ width: 600, flexGrow: 0, borderRightWidth: 1, borderRightColor: theme.colors.border }} contentContainerStyle={{ padding: 20, gap: 4 }}>
        <ListPane theme={theme} palette={palette} snapshot={snapshot} open={open} selectedId={null} onSelect={select} onFix={fix} compact={false} />
      </ScrollView>
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 10, padding: 24 }}>
        <LineIcon name="eye" size={34} color={theme.colors.foregroundMuted} />
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: FONT.row }}>{open.length === 0 ? "Nothing to review." : "Open one to review its diff"}</Text>
        {open.length > 0 ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <LineIcon name="keyboard" size={14} color={theme.colors.foregroundMuted} />
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: FONT.meta }}>j / k files · v viewed · click a line</Text>
          </View>
        ) : null}
      </View>
    </View>
  );
}
