/**
 * Review tab board: a project rail (this host's projects, other hosts listed for switching), the
 * list of finished agents as tiles grouped by project, and a detail pane for the selected one.
 * On a desk the three panes sit side by side; compact layouts show the list, then the detail as
 * its own screen with the actions pinned at the bottom.
 *
 * Every action is a click: Open PR shows its steps (commit, push, open PR) and runs only from a
 * second click; Send back needs a note; a file's diff is read only when you open that file.
 */
import type { PluginTheme } from "@getpaseo/plugin";
import { useHosts, useRpc } from "@getpaseo/plugin/client";
import { ExternalLink, ScrollView, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { commitAndOpenPr, inboxFileDiff, sendBack, type ChangedFile, type InboxItem, type InboxSnapshot } from "../shared/queue";
import type { LineIconName } from "./line-icons";
import { Button, FONT, LineIcon, MONO, tint } from "./parts";
import { Avatar, Caps, SvgBox } from "./queue-board";
import { branchDiagramSvg, branchGlyphSvg, checkSvg, type ReviewPalette } from "./review-art";
import {
  CHECK_LABEL,
  barWidth,
  checkState,
  fileRows,
  groupByProject,
  headline,
  isOld,
  matchesReviewFilter,
  prSteps,
  shortAge,
  type CheckState,
  type FileRow,
  type ReviewFilter,
} from "./review-model";
import { plainSummary } from "./ui-format";

const STATES: CheckState[] = ["fail", "pass", "none"];

export function reviewPalette(theme: PluginTheme): ReviewPalette {
  const c = theme.colors;
  return {
    pass: c.statusSuccess,
    fail: c.statusDanger,
    none: c.foregroundMuted,
    dirty: c.statusWarning,
    fg: c.foreground,
    muted: c.foregroundMuted,
    line: c.border,
    bg: c.surface1,
    onFill: c.surface0,
  };
}

// ---------------------------------------------------------------------------------------------
// Small pieces
// ---------------------------------------------------------------------------------------------

function CheckGlyph({ theme, palette, state, size = 20 }: { theme: PluginTheme; palette: ReviewPalette; state: CheckState; size?: number }) {
  return (
    <View accessible accessibilityLabel={CHECK_LABEL[state]}>
      <SvgBox svg={checkSvg(palette, state, size)} width={size} height={size} color={theme.colors.foreground} />
    </View>
  );
}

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

function Delta({ theme, added, removed }: { theme: PluginTheme; added: number | null; removed: number | null }) {
  if (added === null) return <Text style={{ color: theme.colors.foregroundMuted, fontSize: FONT.meta, fontFamily: MONO }}>binary</Text>;
  return (
    <Text style={{ fontSize: FONT.meta, fontFamily: MONO }} numberOfLines={1}>
      <Text style={{ color: theme.colors.statusSuccess }}>+{added}</Text>
      <Text style={{ color: theme.colors.statusDanger }}>{` −${removed ?? 0}`}</Text>
    </Text>
  );
}

/** Age with a clock; past a day an hourglass in the warning colour, so old work stands out by shape too. */
function Age({ theme, item, now, strong = false }: { theme: PluginTheme; item: InboxItem; now: number; strong?: boolean }) {
  const old = isOld(item, now);
  const color = old ? theme.colors.statusWarning : theme.colors.foregroundMuted;
  const age = shortAge(now - item.finishedAt);
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }} accessible accessibilityLabel={old ? `Waiting ${age}, over a day` : `Finished ${age} ago`}>
      <LineIcon name={old ? "hourglass" : "clock"} size={13} color={color} />
      <Text style={{ color, fontSize: FONT.meta, fontWeight: old || strong ? "700" : "400" }}>{age}</Text>
    </View>
  );
}

function Chip({ theme, children, tone }: { theme: PluginTheme; children: ReactNode; tone?: string }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6, minHeight: 28, paddingLeft: 7, paddingRight: 10, borderRadius: 999, backgroundColor: tone ? tint(tone, 0.12) : theme.colors.surface2 }}>
      {children}
    </View>
  );
}

function Legend({ theme, palette }: { theme: PluginTheme; palette: ReviewPalette }) {
  const text = { color: theme.colors.foregroundMuted, fontSize: FONT.meta };
  const commit = branchGlyphSvg(palette, 1, false);
  const dirty = branchGlyphSvg(palette, 0, true);
  return (
    <View style={{ gap: 5 }} accessibilityLabel="What the shapes mean">
      {STATES.map((state) => (
        <View key={state} style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <CheckGlyph theme={theme} palette={palette} state={state} size={14} />
          <Text style={text}>{CHECK_LABEL[state]}</Text>
        </View>
      ))}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <LineIcon name="hourglass" size={13} color={theme.colors.statusWarning} />
        <Text style={[text, { color: theme.colors.statusWarning, fontWeight: "600" }]}>Waiting over a day</Text>
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <SvgBox svg={commit.svg} width={commit.width} height={commit.height} color={theme.colors.foreground} />
        <Text style={text}>Committed</Text>
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <SvgBox svg={dirty.svg} width={dirty.width} height={dirty.height} color={theme.colors.foreground} />
        <Text style={text}>Uncommitted</Text>
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <View style={{ width: 26, height: 8, borderRadius: 4, overflow: "hidden", flexDirection: "row" }}>
          <View style={{ width: 18, backgroundColor: theme.colors.statusSuccess }} />
          <View style={{ flex: 1, backgroundColor: theme.colors.statusDanger }} />
        </View>
        <Text style={text}>Lines added / removed</Text>
      </View>
    </View>
  );
}

// ---------------------------------------------------------------------------------------------
// Rail and list
// ---------------------------------------------------------------------------------------------

type ProjectView = "all" | string;

function RailRow({ theme, active, onPress, label, children }: { theme: PluginTheme; active: boolean; onPress: () => void; label: string; children: ReactNode }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      accessibilityLabel={label}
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
  open,
  project,
  onProject,
  hostId,
}: {
  theme: PluginTheme;
  palette: ReviewPalette;
  snapshot: InboxSnapshot;
  open: InboxItem[];
  project: ProjectView;
  onProject: (key: ProjectView) => void;
  hostId: string;
}) {
  const hosts = useHosts();
  const others = hosts.filter((host) => host.serverId !== hostId);
  const groups = groupByProject(open);
  const sub = { color: theme.colors.foregroundMuted, fontSize: FONT.meta };
  return (
    <View style={{ width: 214, borderRightWidth: 1, borderRightColor: theme.colors.border, backgroundColor: theme.colors.surface1, padding: 12, gap: 4 }}>
      <RailRow theme={theme} active={project === "all"} onPress={() => onProject("all")} label={`All projects, ${open.length} to review`}>
        <View style={{ width: 26, height: 26, borderRadius: 7, backgroundColor: theme.colors.foreground, alignItems: "center", justifyContent: "center" }}>
          <Text style={{ color: theme.colors.surface0, fontWeight: "800", fontSize: 13 }}>∗</Text>
        </View>
        <Text style={{ color: theme.colors.foreground, fontSize: FONT.row, fontWeight: "600", flex: 1 }}>All projects</Text>
        <Text style={{ color: theme.colors.foreground, fontSize: FONT.body, fontWeight: "600" }}>{open.length}</Text>
      </RailRow>

      <View style={{ paddingHorizontal: 8, paddingTop: 14, paddingBottom: 6 }}>
        <Caps theme={theme}>{snapshot.hostLabel.toUpperCase()} · THIS HOST</Caps>
      </View>
      {groups.length === 0 ? <Text style={[sub, { paddingHorizontal: 8 }]}>Nothing to review.</Text> : null}
      {groups.map((group) => (
        <RailRow key={group.key} theme={theme} active={project === group.key} onPress={() => onProject(group.key)} label={`${group.name}, ${group.items.length} to review`}>
          <Avatar theme={theme} name={group.name} />
          <Text style={{ color: theme.colors.foreground, fontSize: FONT.row, fontWeight: "600", flex: 1 }} numberOfLines={1}>
            {group.name}
          </Text>
          <View style={{ flexDirection: "row", gap: 1 }}>
            {group.items.slice(0, 5).map((item) => (
              <CheckGlyph key={item.id} theme={theme} palette={palette} state={checkState(item)} size={14} />
            ))}
            {group.items.length > 5 ? <Text style={sub}>+{group.items.length - 5}</Text> : null}
          </View>
        </RailRow>
      ))}

      {others.length > 0 ? (
        <>
          <View style={{ paddingHorizontal: 8, paddingTop: 14, paddingBottom: 6 }}>
            <Caps theme={theme}>OTHER HOSTS</Caps>
          </View>
          {others.map((host) => (
            <View key={host.serverId} style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 8, paddingVertical: 6 }} accessible accessibilityLabel={`${host.label}, ${host.status}. Switch host to review its work.`}>
              <LineIcon name="arrow-left-right" size={14} color={theme.colors.foregroundMuted} />
              <View style={{ flex: 1 }}>
                <Text style={{ color: theme.colors.foreground, fontSize: FONT.body, fontWeight: "600" }} numberOfLines={1}>
                  {host.label}
                </Text>
                <Text style={sub} numberOfLines={1}>
                  {host.status === "online" ? "Switch host to review" : host.status}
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

function FilterBar({ theme, palette, open, value, onChange }: { theme: PluginTheme; palette: ReviewPalette; open: InboxItem[]; value: ReviewFilter; onChange: (filter: ReviewFilter) => void }) {
  const count = (filter: ReviewFilter) => open.filter((item) => matchesReviewFilter(item, filter)).length;
  const options: ReviewFilter[] = ["all", ...STATES];
  return (
    <View style={{ flexDirection: "row", backgroundColor: theme.colors.surface2, borderRadius: 9, padding: 3, gap: 2 }} accessibilityRole="tablist">
      {options.map((option) => {
        const on = option === value;
        const n = count(option);
        return (
          <Pressable
            key={option}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            accessibilityLabel={option === "all" ? `All, ${n}` : `${CHECK_LABEL[option]}, ${n}`}
            onPress={() => onChange(option)}
            style={{ flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 9, height: 28, borderRadius: 7, backgroundColor: on ? theme.colors.surface0 : "transparent" }}
          >
            {option === "all" ? <Text style={{ color: on ? theme.colors.foreground : theme.colors.foregroundMuted, fontSize: FONT.body, fontWeight: "600" }}>All</Text> : <CheckGlyph theme={theme} palette={palette} state={option} size={14} />}
            <Text style={{ color: on ? theme.colors.foreground : theme.colors.foregroundMuted, fontSize: FONT.body, fontWeight: "600" }}>{n}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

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

function DoneStrip({ theme, items }: { theme: PluginTheme; items: InboxItem[] }) {
  if (items.length === 0) return null;
  return (
    <View style={{ gap: 8 }}>
      <Caps theme={theme}>LAST 24 HOURS</Caps>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        {items.map((item) => {
          const { title } = headline(item);
          const pr = item.state === "pr_opened";
          const inner = (
            <Chip theme={theme}>
              <LineIcon name={pr ? "git-pull-request" : "undo-2"} size={14} color={pr ? theme.colors.accent : theme.colors.statusWarning} />
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: FONT.meta, maxWidth: 200 }} numberOfLines={1}>
                {title}
              </Text>
            </Chip>
          );
          return (
            <View key={item.id} accessible accessibilityLabel={`${title}: ${pr ? "PR opened" : item.resolution ?? "sent back"}`}>
              {pr && item.prUrl ? (
                <ExternalLink href={item.prUrl} accessibilityLabel={`Open the PR for ${title}`}>
                  {inner}
                </ExternalLink>
              ) : (
                inner
              )}
            </View>
          );
        })}
      </View>
    </View>
  );
}

function ListPane({
  theme,
  palette,
  snapshot,
  open,
  resolved,
  filter,
  onFilter,
  project,
  selectedId,
  onSelect,
  compact,
  header,
}: {
  theme: PluginTheme;
  palette: ReviewPalette;
  snapshot: InboxSnapshot;
  open: InboxItem[];
  resolved: InboxItem[];
  filter: ReviewFilter;
  onFilter: (filter: ReviewFilter) => void;
  project: ProjectView;
  selectedId: string | null;
  onSelect: (id: string) => void;
  compact: boolean;
  header?: ReactNode;
}) {
  const groups = groupByProject(open).filter((group) => project === "all" || group.key === project);
  const shown = groups.map((group) => ({ ...group, items: group.items.filter((item) => matchesReviewFilter(item, filter)) })).filter((group) => group.items.length > 0);
  const title = project === "all" ? "All projects" : (groups[0]?.name ?? "All projects");
  return (
    <View style={{ gap: 6 }}>
      {header}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10, flexWrap: "wrap", paddingBottom: 4 }}>
        <Text style={{ color: theme.colors.foreground, fontSize: compact ? 17 : 20, fontWeight: "700", flex: 1, minWidth: 110 }} numberOfLines={1}>
          {title}
        </Text>
        <FilterBar theme={theme} palette={palette} open={open} value={filter} onChange={onFilter} />
      </View>
      {open.length === 0 ? (
        <View style={{ alignItems: "center", paddingVertical: 32, gap: 8 }}>
          <CheckGlyph theme={theme} palette={palette} state="pass" size={34} />
          <Text style={{ color: theme.colors.foreground, fontSize: FONT.row, fontWeight: "600" }}>Nothing to review on {snapshot.hostLabel}</Text>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: FONT.meta, textAlign: "center" }}>Agents that finish with changes in their worktree show up here.</Text>
        </View>
      ) : shown.length === 0 ? (
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: FONT.body, paddingVertical: 12 }}>Nothing matches this filter.</Text>
      ) : null}
      {shown.map((group) => (
        <View key={group.key} style={{ gap: 2 }}>
          {project === "all" ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 4, paddingTop: 10, paddingBottom: 2 }}>
              <Avatar theme={theme} name={group.name} size={18} />
              <Caps theme={theme}>{group.name.toUpperCase()}</Caps>
            </View>
          ) : null}
          {group.items.map((item) => (
            <Tile key={item.id} theme={theme} palette={palette} item={item} now={snapshot.generatedAt} selected={item.id === selectedId} compact={compact} onPress={() => onSelect(item.id)} />
          ))}
        </View>
      ))}
      {resolved.length > 0 ? (
        <View style={{ paddingTop: 16, marginTop: 8, borderTopWidth: 1, borderTopColor: theme.colors.border }}>
          <DoneStrip theme={theme} items={resolved} />
        </View>
      ) : null}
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

/** Commit → Push → Open PR, drawn before anything runs. Commit is greyed when there is nothing to commit. */
function PrPanel({ theme, item, onDone, onCancel }: { theme: PluginTheme; item: InboxItem; onDone: () => void; onCancel: () => void }) {
  const toast = useToast();
  const openPr = useRpc(commitAndOpenPr);
  const steps = prSteps(item);
  const [title, setTitle] = useState(headline(item).title);
  const [busy, setBusy] = useState(false);
  const stop = (icon: LineIconName, label: string, sub: string, color: string, skipped = false, mono = false) => (
    <View style={{ alignItems: "center", gap: 5, width: 112 }} accessible accessibilityLabel={`${label}: ${sub}`}>
      <View style={{ width: 34, height: 34, borderRadius: 17, borderWidth: 2, borderStyle: skipped ? "dashed" : "solid", borderColor: color, alignItems: "center", justifyContent: "center" }}>
        <LineIcon name={icon} size={16} color={color} />
      </View>
      <Text style={{ color: skipped ? theme.colors.foregroundMuted : theme.colors.foreground, fontSize: FONT.body, fontWeight: "600" }}>{label}</Text>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11.5, fontFamily: mono ? MONO : undefined, textAlign: "center" }} numberOfLines={1}>
        {sub}
      </Text>
    </View>
  );
  const arrow = <LineIcon name="arrow-right" size={18} color={theme.colors.border} />;

  async function go(): Promise<void> {
    setBusy(true);
    try {
      const result = await openPr({ itemId: item.id, title: title.trim() || item.title });
      if (result.ok) {
        toast.show(result.prUrl ? `PR opened: ${result.prUrl}` : result.message);
        onDone();
      } else toast.error(result.message);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={{ borderWidth: 1.5, borderColor: theme.colors.accent, borderRadius: 14, padding: 14, gap: 12, backgroundColor: theme.colors.surface1 }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", flexWrap: "wrap", rowGap: 8 }}>
        {stop("git-commit-horizontal", "Commit", steps.commit ? "uncommitted files" : "nothing to commit", steps.commit ? theme.colors.statusWarning : theme.colors.foregroundMuted, !steps.commit)}
        {arrow}
        {stop("arrow-up", "Push", item.branch ?? steps.pushLabel, theme.colors.foreground, false, true)}
        {arrow}
        {stop("git-pull-request", "Open PR", `→ ${steps.base}`, theme.colors.accent)}
      </View>
      <TextInput accessibilityLabel={steps.commit ? "Commit message and PR title" : "PR title"} autoFocus value={title} onChangeText={setTitle} style={{ borderWidth: 1, borderColor: theme.colors.border, borderRadius: 9, paddingHorizontal: 10, paddingVertical: 8, fontSize: FONT.body, color: theme.colors.foreground, backgroundColor: theme.colors.surface0 }} />
      <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
        <Button theme={theme} primary icon="git-pull-request" label={steps.commit ? "Commit, push, open PR" : "Push and open PR"} busy={busy} disabled={busy || title.trim().length === 0} onPress={() => void go()} />
        <Button theme={theme} label="Cancel" disabled={busy} onPress={onCancel} />
      </View>
    </View>
  );
}

function SendBackPanel({ theme, item, onDone, onCancel }: { theme: PluginTheme; item: InboxItem; onDone: () => void; onCancel: () => void }) {
  const toast = useToast();
  const back = useRpc(sendBack);
  const [note, setNote] = useState("");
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
      {mode === "back" ? <SendBackPanel theme={theme} item={item} onDone={() => setMode("idle")} onCancel={() => setMode("idle")} /> : null}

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
  hostId,
  onOpenChat,
}: {
  theme: PluginTheme;
  compact: boolean;
  snapshot: InboxSnapshot;
  hostId: string;
  onOpenChat: ((agentId: string) => void) | null;
}) {
  const palette = useMemo(() => reviewPalette(theme), [theme]);
  const open = useMemo(() => snapshot.items.filter((item) => item.state === "open"), [snapshot]);
  const resolved = useMemo(() => snapshot.items.filter((item) => item.state !== "open"), [snapshot]);
  const [project, setProject] = useState<ProjectView>("all");
  const [filter, setFilter] = useState<ReviewFilter>("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>("idle");
  const [detailWidth, setDetailWidth] = useState(560);

  const visible = useMemo(
    () => groupByProject(open).filter((group) => project === "all" || group.key === project).flatMap((group) => group.items.filter((item) => matchesReviewFilter(item, filter))),
    [open, project, filter],
  );
  // On a desk something is always selected: the chosen item, else the first one shown.
  const selected = open.find((item) => item.id === selectedId) ?? (compact ? undefined : visible[0]);
  const select = (id: string) => {
    setSelectedId(id);
    setMode("idle");
  };

  if (compact) {
    if (selected) {
      const { title } = headline(selected);
      return (
        <View style={{ flex: 1 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 12, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: theme.colors.border }}>
            <Pressable accessibilityRole="button" accessibilityLabel="Back to the list" onPress={() => setSelectedId(null)} hitSlop={10}>
              <LineIcon name="chevron-left" size={20} color={theme.colors.foreground} />
            </Pressable>
            <CheckGlyph theme={theme} palette={palette} state={checkState(selected)} size={20} />
            <Text accessibilityRole="header" style={{ color: theme.colors.foreground, fontSize: FONT.title, fontWeight: "700", flex: 1 }} numberOfLines={2}>
              {title}
            </Text>
          </View>
          <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 12 }}>
            <Detail theme={theme} palette={palette} item={selected} now={snapshot.generatedAt} compact width={320} mode={mode} setMode={setMode} onOpenChat={onOpenChat} />
          </ScrollView>
          {mode === "idle" ? <Actions theme={theme} item={selected} mode={mode} setMode={setMode} onOpenChat={onOpenChat} compact /> : null}
        </View>
      );
    }
    const groups = groupByProject(open);
    return (
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 12, gap: 8 }}>
        {groups.length > 1 ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
            {[{ key: "all", name: "All" }, ...groups].map((group) => {
              const on = project === group.key;
              return (
                <Pressable key={group.key} accessibilityRole="button" accessibilityState={{ selected: on }} onPress={() => setProject(group.key)} style={{ height: 32, paddingHorizontal: 12, borderRadius: 999, justifyContent: "center", backgroundColor: on ? theme.colors.foreground : theme.colors.surface2 }}>
                  <Text style={{ color: on ? theme.colors.surface0 : theme.colors.foreground, fontSize: FONT.body, fontWeight: "600" }}>{group.name}</Text>
                </Pressable>
              );
            })}
          </ScrollView>
        ) : null}
        <ListPane theme={theme} palette={palette} snapshot={snapshot} open={open} resolved={resolved} filter={filter} onFilter={setFilter} project={project} selectedId={null} onSelect={select} compact />
        <View style={{ paddingTop: 12 }}>
          <Legend theme={theme} palette={palette} />
        </View>
      </ScrollView>
    );
  }

  return (
    <View style={{ flex: 1, flexDirection: "row" }}>
      <Rail theme={theme} palette={palette} snapshot={snapshot} open={open} project={project} onProject={(key) => setProject(key)} hostId={hostId} />
      <ScrollView style={{ width: 384, flexGrow: 0, borderRightWidth: 1, borderRightColor: theme.colors.border }} contentContainerStyle={{ padding: 16, gap: 4 }}>
        <ListPane theme={theme} palette={palette} snapshot={snapshot} open={open} resolved={resolved} filter={filter} onFilter={setFilter} project={project} selectedId={selected?.id ?? null} onSelect={select} compact={false} />
      </ScrollView>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 24 }} onLayout={(event) => setDetailWidth(event.nativeEvent.layout.width - 48)}>
        {selected ? (
          <Detail theme={theme} palette={palette} item={selected} now={snapshot.generatedAt} compact={false} width={detailWidth} mode={mode} setMode={setMode} onOpenChat={onOpenChat} />
        ) : (
          <View style={{ alignItems: "center", paddingTop: 80, gap: 8 }}>
            <LineIcon name="mouse-pointer-click" size={28} color={theme.colors.foregroundMuted} />
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: FONT.body }}>{open.length === 0 ? "Nothing to review." : "Pick something to review."}</Text>
          </View>
        )}
      </ScrollView>
    </View>
  );
}
