/**
 * Specs tab: every project's `docs/specs` on this host. A toolbar (project chips, status counts that
 * filter, search, list or map, New spec), a list grouped by project, and a reader for the selected
 * spec with its status switch, goal, stories, acceptance, links and PRs. Edit opens the raw file.
 * The map draws each project's specs as chains from their `after:` lines.
 *
 * On a phone the list fills the screen and a spec opens over it with a back button.
 * Data comes from `specs.watch`; every change is an RPC that writes the file (never commits).
 */
import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc, useSubscription, type PluginScreenProps } from "@getpaseo/plugin/client";
import { Modal, ScrollView, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Pressable, Text, TextInput as RNTextInput, View } from "react-native";
import type { StepStatus } from "../shared/queue";
import {
  SPEC_STAGE_LABEL,
  SPEC_STATUSES,
  isClosed,
  SPEC_STATUS_LABEL,
  specCreate,
  specRead,
  specSave,
  specSetStatus,
  specsWatch,
  type SpecEntry,
  type SpecFileStatus,
  type SpecProject,
  type SpecStage,
  type SpecStatus,
  type SpecsSnapshot,
} from "../shared/specs";
import { projectSlot } from "./board-model";
import { Button, FONT, LineIcon, MONO, ScreenState, formatElapsed, tint } from "./parts";
import { glyphSvg } from "./queue-art";
import { SvgBox, artPalette } from "./queue-board";
import { MAP_NODE, layoutMap, mapEdgesSvg, specGlyphSvg, storyDotsSvg, warnSvg, type SpecPalette } from "./specs-art";

const PROJECT_COLORS = ["#2f8a57", "#3a6ad0", "#8a5fd0", "#c27a1a", "#c4486a", "#1f8f9a", "#7a8a2a", "#9a6a4a"];
const STATUS_ORDER: SpecStatus[] = [...SPEC_STATUSES];

type Filter = SpecStatus | "problems" | null;
type ActionResult = { ok: boolean; message: string };

export function specPalette(theme: PluginTheme): SpecPalette {
  const c = theme.colors;
  return {
    draft: c.foregroundMuted,
    ready: c.foreground,
    implementing: c.accent,
    review: c.statusWarning,
    done: c.statusSuccess,
    superseded: c.foregroundMuted,
    warn: c.statusWarning,
    line: c.border,
    doneLine: tint(c.statusSuccess, 0.6),
    bg: c.surface1,
    onFill: c.surface0,
  };
}

function projectColor(name: string): string {
  return PROJECT_COLORS[projectSlot(name, PROJECT_COLORS.length)] as string;
}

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

function matches(spec: SpecEntry, filter: Filter, query: string): boolean {
  if (filter === "problems" && spec.problems.length === 0) return false;
  if (filter && filter !== "problems" && spec.status !== filter) return false;
  if (!query) return true;
  const q = query.toLowerCase();
  return spec.title.toLowerCase().includes(q) || spec.id.toLowerCase().includes(q) || spec.path.toLowerCase().includes(q) || spec.stories.some((story) => story.toLowerCase().includes(q));
}

/** Groups a project's specs by SPEC-AANN scope, in file order; plain names make one group. */
function scopeGroups(specs: readonly SpecEntry[]): { scope: string | null; specs: SpecEntry[] }[] {
  const groups: { scope: string | null; specs: SpecEntry[] }[] = [];
  for (const spec of specs) {
    const group = groups.find((entry) => entry.scope === spec.scope);
    if (group) group.specs.push(spec);
    else groups.push({ scope: spec.scope, specs: [spec] });
  }
  return groups;
}

function ago(now: number, at: number): string {
  const ms = now - at;
  if (ms < 60_000) return "just now";
  if (ms < 3_600_000) return `${Math.floor(ms / 60_000)}m ago`;
  if (ms < 86_400_000) return `${Math.floor(ms / 3_600_000)}h ago`;
  return `${Math.floor(ms / 86_400_000)}d ago`;
}

function stageStep(stage: SpecStage): StepStatus | null {
  switch (stage) {
    case "queued":
      return "waiting";
    case "blocked":
      return "blocked";
    case "running":
      return "running";
    case "needs":
      return "held";
    case "review":
      return "review";
    case "merged":
    case "finished":
      return "done";
    case "pr":
      return null;
  }
}

// ---------------------------------------------------------------------------------------------
// Small drawings
// ---------------------------------------------------------------------------------------------

function SpecGlyph({ theme, status, size = 15 }: { theme: PluginTheme; status: SpecStatus; size?: number }) {
  const palette = specPalette(theme);
  return <SvgBox svg={specGlyphSvg(palette, status, size)} width={size} height={size} color={theme.colors.foreground} />;
}

function Warn({ theme, size = 14 }: { theme: PluginTheme; size?: number }) {
  return <SvgBox svg={warnSvg(specPalette(theme), size)} width={size} height={size} color={theme.colors.statusWarning} />;
}

function StageGlyph({ theme, stage, size = 16 }: { theme: PluginTheme; stage: SpecStage; size?: number }) {
  const step = stageStep(stage);
  if (!step) return <LineIcon name="git-pull-request" size={size} color={theme.colors.accent} />;
  return <SvgBox svg={glyphSvg(artPalette(theme), step, size)} width={size} height={size} color={theme.colors.foreground} />;
}

function Dots({ theme, spec }: { theme: PluginTheme; spec: SpecEntry }) {
  const dots = storyDotsSvg(specPalette(theme), spec.stories.length, spec.status);
  return (
    <View accessible accessibilityLabel={`${spec.stories.length} stories`}>
      <SvgBox svg={dots.svg} width={dots.width} height={dots.height} color={theme.colors.foreground} />
    </View>
  );
}

function ProjectMark({ name, height = 11 }: { name: string; height?: number }) {
  return <View style={{ width: 3, height, borderRadius: 2, backgroundColor: projectColor(name) }} />;
}

function Chip({ theme, on, onPress, label, children }: { theme: PluginTheme; on: boolean; onPress: () => void; label: string; children: ReactNode }) {
  const c = theme.colors;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      accessibilityLabel={label}
      onPress={onPress}
      style={({ hovered }: { pressed: boolean; hovered?: boolean }) => ({
        height: 28,
        paddingHorizontal: 10,
        borderRadius: 7,
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        backgroundColor: on ? c.surface2 : hovered ? tint(c.foreground, 0.05) : "transparent",
      })}
    >
      {children}
    </Pressable>
  );
}

// ---------------------------------------------------------------------------------------------
// Screen
// ---------------------------------------------------------------------------------------------

export function SpecsScreen(props: PluginScreenProps & { onShowBoard: () => void }) {
  const { theme, layout, host } = props;
  const c = theme.colors;
  const compact = layout.compact;
  const [snapshot, setSnapshot] = useState<SpecsSnapshot | null>(null);
  const subscription = useSubscription(specsWatch, {}, setSnapshot);
  const [project, setProject] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>(null);
  const [query, setQuery] = useState("");
  const [view, setView] = useState<"list" | "map">("list");
  const [selected, setSelected] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());

  const all = useMemo(() => snapshot?.projects.flatMap((entry) => entry.specs.map((spec) => ({ spec, project: entry }))) ?? [], [snapshot]);
  const byKey = useMemo(() => new Map(all.map((item) => [item.spec.key, item])), [all]);
  const inProject = all.filter((item) => project === null || item.project.id === project);
  const counts = useMemo(() => {
    const out: Record<SpecStatus | "problems", number> = { draft: 0, ready: 0, implementing: 0, review: 0, done: 0, superseded: 0, problems: 0 };
    for (const item of inProject) {
      out[item.spec.status] += 1;
      if (item.spec.problems.length > 0) out.problems += 1;
    }
    return out;
  }, [inProject]);

  // Select the first in-progress spec on desk so the reader isn't empty.
  useEffect(() => {
    if (compact || selected || all.length === 0) return;
    const first = all.find((item) => item.spec.status === "implementing") ?? all.find((item) => !isClosed(item.spec.status)) ?? all[0];
    if (first) setSelected(first.spec.key);
  }, [all, compact, selected]);

  if (!snapshot || !snapshot.ready) {
    return <ScreenState theme={theme} hostLabel={host.label} error={subscription.status === "error" ? subscription.error.message : snapshot?.error ?? null} />;
  }

  const projects = snapshot.projects;
  const visibleProjects = projects.filter((entry) => project === null || entry.id === project);
  const current = selected ? byKey.get(selected) : undefined;
  const pad = compact ? 10 : 18;

  const toolbar = (
    <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 4, paddingHorizontal: pad, paddingTop: compact ? 10 : 14, paddingBottom: 10, borderBottomWidth: 1, borderBottomColor: c.border }}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={compact ? { flexBasis: "100%", flexGrow: 0 } : { flexGrow: 0, flexShrink: 1 }} contentContainerStyle={{ gap: 4, alignItems: "center" }}>
        <Chip theme={theme} on={project === null} onPress={() => setProject(null)} label="All projects">
          <Text style={{ color: project === null ? c.foreground : c.foregroundMuted, fontSize: FONT.body, fontWeight: project === null ? "600" : "500" }}>All projects</Text>
        </Chip>
        {projects
          .filter((entry) => entry.specs.length > 0 || entry.folder)
          .map((entry) => (
            <Chip key={entry.id} theme={theme} on={project === entry.id} onPress={() => setProject(project === entry.id ? null : entry.id)} label={`Project ${entry.name}`}>
              <View style={{ width: 8, height: 8, borderRadius: 2, backgroundColor: projectColor(entry.name) }} />
              <Text style={{ color: project === entry.id ? c.foreground : c.foregroundMuted, fontSize: FONT.body, fontWeight: project === entry.id ? "600" : "500" }}>{entry.name}</Text>
            </Chip>
          ))}
        <View style={{ width: 1, height: 18, backgroundColor: c.border, marginHorizontal: 6 }} />
        {STATUS_ORDER.filter((status) => counts[status] > 0 || filter === status).map((status) => (
          <Chip key={status} theme={theme} on={filter === status} onPress={() => setFilter(filter === status ? null : status)} label={`${SPEC_STATUS_LABEL[status]}: ${counts[status]}. Show only these`}>
            <SpecGlyph theme={theme} status={status} size={14} />
            <Text style={{ color: filter === status ? c.foreground : c.foregroundMuted, fontSize: FONT.body, fontWeight: "600", fontVariant: ["tabular-nums"] }}>{counts[status]}</Text>
          </Chip>
        ))}
        {counts.problems > 0 ? (
          <Chip theme={theme} on={filter === "problems"} onPress={() => setFilter(filter === "problems" ? null : "problems")} label={`${counts.problems} specs to fix. Show only these`}>
            <Warn theme={theme} size={14} />
            <Text style={{ color: filter === "problems" ? c.foreground : c.foregroundMuted, fontSize: FONT.body, fontWeight: "600" }}>{counts.problems}</Text>
          </Chip>
        ) : null}
      </ScrollView>
      {compact ? null : <View style={{ flex: 1, minWidth: 8 }} />}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6, height: 30, minWidth: compact ? 0 : 200, flexBasis: compact ? 0 : "auto", flexShrink: 1, flexGrow: compact ? 1 : 0, borderWidth: 1, borderColor: c.border, borderRadius: 8, paddingHorizontal: 9 }}>
        <LineIcon name="search" size={14} color={c.foregroundMuted} />
        <RNTextInput
          accessibilityLabel="Find a spec"
          value={query}
          onChangeText={setQuery}
          placeholder="Find a spec"
          placeholderTextColor={c.foregroundMuted}
          style={{ flex: 1, color: c.foreground, fontSize: FONT.body, paddingVertical: 0, outlineStyle: "none" } as never}
        />
      </View>
      <Chip theme={theme} on={view === "list"} onPress={() => setView("list")} label="List">
        <LineIcon name="list" size={15} color={view === "list" ? c.foreground : c.foregroundMuted} />
      </Chip>
      <Chip theme={theme} on={view === "map"} onPress={() => setView("map")} label="Map of what waits for what">
        <LineIcon name="share-2" size={15} color={view === "map" ? c.foreground : c.foregroundMuted} />
      </Chip>
      <Button theme={theme} primary icon="plus" label={compact ? "" : "New spec"} accessibilityLabel="New spec" onPress={() => setCreating(true)} />
    </View>
  );

  const anyFolder = projects.some((entry) => entry.folder);
  const empty = !anyFolder ? (
    <View style={{ padding: 28, gap: 8, alignItems: "flex-start" }}>
      <Text style={{ color: c.foreground, fontSize: FONT.title, fontWeight: "600" }}>No spec folders yet</Text>
      <Text style={{ color: c.foregroundMuted, fontSize: FONT.body, maxWidth: 520 }}>
        Mission Control reads docs/specs (or specs) in each project on {snapshot.hostLabel}. New spec creates docs/specs with your first spec in it.
      </Text>
    </View>
  ) : null;

  const list = (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingVertical: 6 }}>
      {visibleProjects.map((entry) => {
        const specs = entry.specs.filter((spec) => matches(spec, filter, query.trim()));
        if (specs.length === 0) return null;
        const groups = scopeGroups(specs);
        return (
          <View key={entry.id}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 7, paddingHorizontal: pad, paddingTop: 12, paddingBottom: 6 }}>
              <View style={{ width: 8, height: 8, borderRadius: 2, backgroundColor: projectColor(entry.name) }} />
              <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta, fontWeight: "600" }}>{entry.name}</Text>
              <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta, fontFamily: MONO, opacity: 0.8 }}>{entry.folder}</Text>
              <Text style={{ marginLeft: "auto", color: c.foregroundMuted, fontSize: FONT.meta }}>{entry.specs.length}</Text>
            </View>
            {groups.map((group) => {
              const groupKey = `${entry.id}:${group.scope ?? ""}`;
              const open = group.specs.filter((spec) => !isClosed(spec.status));
              const closed = group.specs.filter((spec) => isClosed(spec.status));
              const showClosed = expanded.has(groupKey) || filter === "done" || filter === "superseded" || query.trim() !== "";
              return (
                <View key={groupKey}>
                  {group.scope !== null ? <ScopeHeader theme={theme} scope={group.scope} specs={group.specs} pad={pad} /> : null}
                  {open.map((spec) => (
                    <Row key={spec.key} theme={theme} spec={spec} byKey={byKey} pad={pad} selected={selected === spec.key} onPress={() => setSelected(spec.key)} />
                  ))}
                  {showClosed
                    ? closed.map((spec) => <Row key={spec.key} theme={theme} spec={spec} byKey={byKey} pad={pad} selected={selected === spec.key} onPress={() => setSelected(spec.key)} />)
                    : null}
                  {closed.length > 0 && !(filter === "done" || filter === "superseded" || query.trim() !== "") ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{ expanded: showClosed }}
                      onPress={() => setExpanded((prev) => { const next = new Set(prev); if (next.has(groupKey)) next.delete(groupKey); else next.add(groupKey); return next; })}
                      style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: pad, height: 30 }}
                    >
                      <SpecGlyph theme={theme} status="done" size={13} />
                      <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta }}>{showClosed ? "Hide finished" : `${closed.length} finished`}</Text>
                    </Pressable>
                  ) : null}
                </View>
              );
            })}
          </View>
        );
      })}
    </ScrollView>
  );

  const createModal = (
    <NewSpec
      theme={theme}
      open={creating}
      projects={projects}
      initialProject={project ?? current?.spec.projectId ?? null}
      initialScope={current?.spec.scope ?? null}
      onClose={() => setCreating(false)}
      onCreated={(projectId, path) => {
        setCreating(false);
        setSelected(`${projectId}:${path}`);
        setFilter(null);
      }}
    />
  );

  if (view === "map") {
    return (
      <View style={{ flex: 1, backgroundColor: c.surface0 }}>
        {toolbar}
        {empty ?? (
          <SpecMap
            theme={theme}
            projects={visibleProjects}
            filter={filter}
            query={query.trim()}
            selected={selected}
            onSelect={(key) => {
              setSelected(key);
              setView("list");
            }}
          />
        )}
        {createModal}
      </View>
    );
  }

  if (compact) {
    return (
      <View style={{ flex: 1, backgroundColor: c.surface0 }}>
        {current ? (
          <Reader theme={theme} compact item={current} byKey={byKey} now={snapshot.generatedAt} onSelect={setSelected} onBack={() => setSelected(null)} onShowBoard={props.onShowBoard} />
        ) : (
          <>
            {toolbar}
            {empty ?? list}
          </>
        )}
        {createModal}
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: c.surface0 }}>
      {toolbar}
      {empty ?? (
        <View style={{ flex: 1, flexDirection: "row" }}>
          <View style={{ width: 400, borderRightWidth: 1, borderRightColor: c.border }}>{list}</View>
          <View style={{ flex: 1, minWidth: 0 }}>
            {current ? (
              <Reader theme={theme} compact={false} item={current} byKey={byKey} now={snapshot.generatedAt} onSelect={setSelected} onBack={null} onShowBoard={props.onShowBoard} />
            ) : (
              <View style={{ padding: 28 }}>
                <Text style={{ color: c.foregroundMuted, fontSize: FONT.body }}>Pick a spec.</Text>
              </View>
            )}
          </View>
        </View>
      )}
      {createModal}
    </View>
  );
}

function ScopeHeader({ theme, scope, specs, pad }: { theme: PluginTheme; scope: string; specs: SpecEntry[]; pad: number }) {
  const c = theme.colors;
  const closed = specs.filter((spec) => isClosed(spec.status)).length;
  const total = specs.length;
  return (
    <View accessibilityRole="header" accessibilityLabel={`Module ${scope}, ${closed} of ${total} finished`} style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: pad, paddingTop: 10, paddingBottom: 4 }}>
      <Text style={{ color: c.foreground, fontSize: 11.5, fontFamily: MONO, fontWeight: "700" }}>{scope}xx</Text>
      <View style={{ flex: 1, height: 4, borderRadius: 2, backgroundColor: c.surface2, overflow: "hidden", maxWidth: 160 }}>
        <View style={{ width: `${total ? Math.round((closed / total) * 100) : 0}%`, height: 4, backgroundColor: c.statusSuccess }} />
      </View>
      <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta, fontVariant: ["tabular-nums"] }}>
        {closed}/{total}
      </Text>
    </View>
  );
}

// ---------------------------------------------------------------------------------------------
// List row
// ---------------------------------------------------------------------------------------------

type Item = { spec: SpecEntry; project: SpecProject };

function Row({ theme, spec, byKey, pad, selected, onPress }: { theme: PluginTheme; spec: SpecEntry; byKey: Map<string, Item>; pad: number; selected: boolean; onPress: () => void }) {
  const c = theme.colors;
  const waitingOn = !isClosed(spec.status) ? spec.waitsFor.map((key) => byKey.get(key)?.spec).filter((other): other is SpecEntry => !!other && !isClosed(other.status)) : [];
  let right: ReactNode = null;
  if (spec.problems.length > 0) right = <Warn theme={theme} size={14} />;
  else if (spec.stage) right = <StageGlyph theme={theme} stage={spec.stage} size={14} />;
  else if (waitingOn.length > 0)
    right = (
      <View style={{ flexDirection: "row", alignItems: "center", gap: 3 }}>
        <LineIcon name="lock" size={11} color={c.foregroundMuted} />
        <Text numberOfLines={1} style={{ color: c.foregroundMuted, fontSize: FONT.meta, fontFamily: MONO }}>{waitingOn.slice(0, 2).map((other) => other.num).join(", ")}{waitingOn.length > 2 ? ` +${waitingOn.length - 2}` : ""}</Text>
      </View>
    );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={`${spec.id} ${spec.title}, ${SPEC_STATUS_LABEL[spec.status]}${spec.problems.length ? ", needs a fix" : ""}`}
      onPress={onPress}
      style={({ hovered }: { pressed: boolean; hovered?: boolean }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        height: 40,
        paddingHorizontal: pad,
        backgroundColor: selected ? c.surface2 : hovered ? tint(c.foreground, 0.04) : "transparent",
      })}
    >
      <SpecGlyph theme={theme} status={spec.status} />
      <Text numberOfLines={1} style={{ minWidth: 26, color: c.foregroundMuted, fontSize: 11.5, fontWeight: "600", fontFamily: MONO }}>{spec.num}</Text>
      <Text numberOfLines={1} style={{ flex: 1, color: spec.status === "draft" || spec.status === "superseded" ? c.foregroundMuted : c.foreground, fontSize: FONT.row, fontWeight: "500", textDecorationLine: spec.status === "superseded" ? "line-through" : "none" }}>
        {spec.title}
      </Text>
      {spec.stories.length > 1 ? <Dots theme={theme} spec={spec} /> : null}
      {right}
    </Pressable>
  );
}

// ---------------------------------------------------------------------------------------------
// Reader
// ---------------------------------------------------------------------------------------------

function Reader({
  theme,
  compact,
  item,
  byKey,
  now,
  onSelect,
  onBack,
  onShowBoard,
}: {
  theme: PluginTheme;
  compact: boolean;
  item: Item;
  byKey: Map<string, Item>;
  now: number;
  onSelect: (key: string) => void;
  onBack: (() => void) | null;
  onShowBoard: () => void;
}) {
  const c = theme.colors;
  const { spec, project } = item;
  const setStatus = useRpc(specSetStatus);
  const read = useRpc(specRead);
  const save = useRpc(specSave);
  const { busy, run } = useAction();
  const toast = useToast();
  const [editing, setEditing] = useState<{ text: string; editedAt: number } | null>(null);
  useEffect(() => setEditing(null), [spec.key]);

  async function startEdit() {
    try {
      const result = await read({ projectId: spec.projectId, path: spec.path });
      if (!result.ok) toast.error(result.message);
      else setEditing({ text: result.text, editedAt: result.editedAt });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  }

  const pad = compact ? 14 : 28;
  const statuses = SPEC_STATUSES.map((key) => ({ key, label: SPEC_STATUS_LABEL[key] }));
  // A queued task moved it on; the file still says something else.
  const moved = spec.status !== spec.fileStatus;
  const waits = spec.waitsFor.map((key) => byKey.get(key)?.spec).filter((other): other is SpecEntry => !!other);
  const unblocks = spec.unblocks.map((key) => byKey.get(key)?.spec).filter((other): other is SpecEntry => !!other);

  const header = (
    <View style={{ paddingHorizontal: pad, paddingTop: compact ? 12 : 18, paddingBottom: 14, gap: 8, borderBottomWidth: 1, borderBottomColor: c.border }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        {onBack ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Back to specs" onPress={onBack} style={{ flexDirection: "row", alignItems: "center", gap: 2, marginLeft: -4 }}>
            <LineIcon name="chevron-left" size={16} color={c.foregroundMuted} />
            <Text style={{ color: c.foregroundMuted, fontSize: FONT.body }}>Specs</Text>
          </Pressable>
        ) : null}
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <ProjectMark name={project.name} />
          <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta }}>{project.name}</Text>
        </View>
        <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta, fontFamily: MONO }} numberOfLines={1}>
          {spec.path}
        </Text>
        <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta }}>edited {ago(now, spec.editedAt)}</Text>
      </View>
      <Text style={{ color: c.foreground, fontSize: compact ? 19 : 22, fontWeight: "700", letterSpacing: -0.2 }}>
        <Text style={{ color: c.foregroundMuted, fontFamily: MONO, fontSize: compact ? 13 : 15, fontWeight: "600" }}>{spec.id} </Text>
        {spec.title}
      </Text>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap", marginTop: 2 }}>
        <View accessibilityRole="radiogroup" accessibilityLabel="Status, written to the spec file" style={{ flexDirection: "row", flexWrap: "wrap", borderWidth: 1, borderColor: c.border, borderRadius: 8, overflow: "hidden", height: 30 }}>
          {statuses.map((entry, index) => {
            const on = entry.key === spec.status;
            const fixed = false;
            return (
              <Pressable
                key={entry.key}
                accessibilityRole="radio"
                accessibilityState={{ selected: on, disabled: fixed }}
                accessibilityLabel={`Mark ${entry.label.toLowerCase()}`}
                disabled={(on && !moved) || entry.key === spec.fileStatus || busy !== null}
                onPress={() => void run(entry.key, () => setStatus({ projectId: spec.projectId, path: spec.path, status: entry.key }))}
                style={({ hovered }: { pressed: boolean; hovered?: boolean }) => ({
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 6,
                  paddingHorizontal: 11,
                  borderLeftWidth: index === 0 ? 0 : 1,
                  borderLeftColor: c.border,
                  backgroundColor: on ? c.surface2 : hovered && !fixed ? tint(c.foreground, 0.05) : "transparent",
                })}
              >
                <SpecGlyph theme={theme} status={entry.key} size={13} />
                <Text style={{ color: on ? c.foreground : c.foregroundMuted, fontSize: FONT.meta, fontWeight: "600" }}>{entry.label}</Text>
              </Pressable>
            );
          })}
        </View>
        {moved ? (
          <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta }}>file says {SPEC_STATUS_LABEL[spec.fileStatus].toLowerCase()}</Text>
        ) : null}
        {spec.stage ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 8, height: 30 }}>
            <StageGlyph theme={theme} stage={spec.stage} size={15} />
            <Text style={{ color: c.foreground, fontSize: FONT.meta, fontWeight: "600" }}>{SPEC_STAGE_LABEL[spec.stage]}</Text>
            {spec.stageSince ? <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta }}>{formatElapsed(now - spec.stageSince)}</Text> : null}
          </View>
        ) : null}
        <View style={{ flex: 1 }} />
        {editing ? null : <Button theme={theme} icon="pencil" label="Edit" onPress={() => void startEdit()} accessibilityLabel={`Edit ${spec.path}`} />}
        {spec.stage ? <Button theme={theme} icon="columns-3" label="Show on board" onPress={onShowBoard} /> : null}
      </View>
    </View>
  );

  if (editing) {
    return (
      <View style={{ flex: 1 }}>
        {header}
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
            <Button theme={theme} label="Cancel" onPress={() => setEditing(null)} />
            <Button
              theme={theme}
              primary
              label="Save"
              busy={busy === "save"}
              onPress={() =>
                void run("save", () => save({ projectId: spec.projectId, path: spec.path, text: editing.text, editedAt: editing.editedAt })).then((ok) => {
                  if (ok) setEditing(null);
                })
              }
            />
          </View>
        </View>
      </View>
    );
  }

  const body = (
    <View style={{ flex: 1, minWidth: 0, gap: 6, maxWidth: 680 }}>
      {spec.problems.length > 0 ? (
        <View style={{ borderWidth: 1, borderColor: tint(c.statusWarning, 0.5), backgroundColor: tint(c.statusWarning, 0.08), borderRadius: 8, padding: 10, gap: 6, marginBottom: 8 }}>
          {spec.problems.map((problem) => (
            <View key={problem} style={{ flexDirection: "row", gap: 8, alignItems: "flex-start" }}>
              <Warn theme={theme} size={14} />
              <Text style={{ flex: 1, color: c.foreground, fontSize: FONT.body }}>{problem}</Text>
            </View>
          ))}
        </View>
      ) : null}
      {spec.goal ? (
        <>
          <Heading theme={theme}>Goal</Heading>
          <Text style={{ color: c.foregroundMuted, fontSize: 14, lineHeight: 22 }}>{spec.goal}</Text>
        </>
      ) : null}
      <Heading theme={theme}>{spec.stories.length > 0 ? `User stories · ${spec.stories.length}` : "User stories"}</Heading>
      {spec.stories.length === 0 ? (
        <Text style={{ color: c.foregroundMuted, fontSize: FONT.body }}>None listed. One agent does the whole spec.</Text>
      ) : (
        spec.stories.map((story, index) => (
          <View key={`${index}-${story}`} style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 38, paddingHorizontal: 10, borderWidth: 1, borderColor: c.border, borderRadius: 8, backgroundColor: c.surface1 }}>
            <SpecGlyph theme={theme} status={isClosed(spec.status) || spec.status === "draft" ? spec.status : "ready"} size={15} />
            <Text style={{ flex: 1, color: c.foreground, fontSize: FONT.row, fontWeight: "500" }} numberOfLines={2}>
              {story}
            </Text>
            <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta, fontFamily: MONO }}>{index + 1}</Text>
          </View>
        ))
      )}
      {spec.acceptance.length > 0 ? (
        <>
          <Heading theme={theme}>Acceptance</Heading>
          {spec.acceptance.map((line, index) => (
            <View key={`${index}-${line}`} style={{ flexDirection: "row", gap: 8, paddingLeft: 2 }}>
              <Text style={{ color: c.foregroundMuted, fontSize: 14 }}>•</Text>
              <Text style={{ flex: 1, color: c.foregroundMuted, fontSize: 14, lineHeight: 21 }}>{line}</Text>
            </View>
          ))}
        </>
      ) : null}
    </View>
  );

  const aside = (
    <View style={{ width: compact ? undefined : 290, gap: 12 }}>
      {spec.supersededBy && byKey.get(spec.supersededBy) ? (
        <Box theme={theme} icon="arrow-right" title="Superseded by">
          <LinkRow theme={theme} spec={(byKey.get(spec.supersededBy) as Item).spec} onPress={() => onSelect(spec.supersededBy as string)} />
        </Box>
      ) : null}
      <Box theme={theme} icon="lock" title="Waits for">
        {waits.length === 0 ? <Text style={{ color: c.foregroundMuted, fontSize: FONT.body }}>Nothing</Text> : waits.map((other) => <LinkRow key={other.key} theme={theme} spec={other} onPress={() => onSelect(other.key)} />)}
      </Box>
      <Box theme={theme} icon="share-2" title="Unblocks">
        {unblocks.length === 0 ? <Text style={{ color: c.foregroundMuted, fontSize: FONT.body }}>Nothing</Text> : unblocks.map((other) => <LinkRow key={other.key} theme={theme} spec={other} onPress={() => onSelect(other.key)} />)}
      </Box>
      {spec.prs.length > 0 ? (
        <Box theme={theme} icon="git-pull-request" title="Pull requests">
          <View style={{ flexDirection: "row", gap: 6, flexWrap: "wrap" }}>
            {spec.prs.map((pr) => (
              <View key={pr.label} style={{ flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 6, height: 22, borderRadius: 5, backgroundColor: c.surface2 }}>
                <LineIcon name={pr.merged ? "git-merge" : "git-pull-request"} size={12} color={pr.merged ? c.statusSuccess : c.accent} />
                <Text style={{ color: c.foreground, fontSize: FONT.meta, fontFamily: MONO, fontWeight: "600" }}>{pr.label}</Text>
              </View>
            ))}
          </View>
        </Box>
      ) : null}
    </View>
  );

  return (
    <View style={{ flex: 1 }}>
      {header}
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: pad, gap: 24, flexDirection: compact ? "column" : "row", alignItems: "flex-start" }}>
        {body}
        {aside}
      </ScrollView>
    </View>
  );
}

function Heading({ theme, children }: { theme: PluginTheme; children: ReactNode }) {
  return (
    <Text accessibilityRole="header" style={{ color: theme.colors.foregroundMuted, fontSize: FONT.meta, fontWeight: "700", letterSpacing: 0.4, textTransform: "uppercase", marginTop: 14, marginBottom: 4 }}>
      {children}
    </Text>
  );
}

function Box({ theme, icon, title, children }: { theme: PluginTheme; icon: "lock" | "share-2" | "git-pull-request" | "arrow-right"; title: string; children: ReactNode }) {
  const c = theme.colors;
  return (
    <View style={{ borderWidth: 1, borderColor: c.border, borderRadius: 10, padding: 12, gap: 8, alignSelf: "stretch" }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <LineIcon name={icon} size={12} color={c.foregroundMuted} />
        <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta, fontWeight: "600" }}>{title}</Text>
      </View>
      {children}
    </View>
  );
}

function LinkRow({ theme, spec, onPress }: { theme: PluginTheme; spec: SpecEntry; onPress: () => void }) {
  const c = theme.colors;
  return (
    <Pressable accessibilityRole="link" accessibilityLabel={`${spec.id} ${spec.title}, ${SPEC_STATUS_LABEL[spec.status]}`} onPress={onPress} style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 24 }}>
      <SpecGlyph theme={theme} status={spec.status} size={14} />
      <Text style={{ color: c.foregroundMuted, fontSize: 11.5, fontFamily: MONO, fontWeight: "600" }}>{spec.id}</Text>
      <Text style={{ flex: 1, color: c.foreground, fontSize: FONT.body }} numberOfLines={1}>
        {spec.title}
      </Text>
      <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta }}>{SPEC_STATUS_LABEL[spec.status].toLowerCase()}</Text>
    </Pressable>
  );
}

// ---------------------------------------------------------------------------------------------
// Map
// ---------------------------------------------------------------------------------------------

function SpecMap({
  theme,
  projects,
  filter,
  query,
  selected,
  onSelect,
}: {
  theme: PluginTheme;
  projects: SpecProject[];
  filter: Filter;
  query: string;
  selected: string | null;
  onSelect: (key: string) => void;
}) {
  const c = theme.colors;
  const palette = specPalette(theme);
  const problems = projects.flatMap((entry) => entry.specs.filter((spec) => spec.problems.length > 0).map((spec) => ({ spec, project: entry })));
  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 18, paddingBottom: 24 }}>
      {projects
        .filter((entry) => entry.specs.length > 0)
        .map((entry) => {
          const nodes = entry.specs.map((spec) => ({ key: spec.key, waitsFor: spec.waitsFor }));
          const { places, width, height } = layoutMap(nodes);
          const done = new Set(entry.specs.filter((spec) => isClosed(spec.status)).map((spec) => spec.key));
          const svg = mapEdgesSvg(palette, nodes, places, width, height, done);
          const at = new Map(places.map((place) => [place.key, place]));
          return (
            <View key={entry.id} style={{ flexDirection: "row", alignItems: "center", gap: 16, paddingVertical: 22, borderBottomWidth: 1, borderBottomColor: c.border }}>
              <View style={{ width: 110, flexDirection: "row", alignItems: "center", gap: 7 }}>
                <View style={{ width: 8, height: 8, borderRadius: 2, backgroundColor: projectColor(entry.name) }} />
                <Text style={{ color: c.foreground, fontSize: FONT.body, fontWeight: "600" }} numberOfLines={1}>
                  {entry.name}
                </Text>
              </View>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flex: 1 }}>
                <View style={{ width, height }}>
                  <SvgBox svg={svg} width={width} height={height} color={c.foreground} />
                  {entry.specs.map((spec) => {
                    const place = at.get(spec.key);
                    if (!place) return null;
                    const dim = !matches(spec, filter, query);
                    const on = selected === spec.key;
                    return (
                      <Pressable
                        key={spec.key}
                        accessibilityRole="button"
                        accessibilityLabel={`${spec.num} ${spec.title}, ${SPEC_STATUS_LABEL[spec.status]}. Open`}
                        onPress={() => onSelect(spec.key)}
                        style={({ hovered }: { pressed: boolean; hovered?: boolean }) => ({
                          position: "absolute",
                          left: place.x,
                          top: place.y,
                          width: MAP_NODE.W,
                          height: MAP_NODE.H,
                          borderRadius: 9,
                          borderWidth: on ? 2 : 1,
                          borderStyle: spec.status === "draft" ? "dashed" : "solid",
                          borderColor: on ? c.foreground : hovered ? c.foregroundMuted : c.border,
                          backgroundColor: spec.status === "draft" ? "transparent" : c.surface1,
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 8,
                          paddingHorizontal: 11,
                          opacity: dim ? 0.3 : 1,
                        })}
                      >
                        <SpecGlyph theme={theme} status={spec.status} size={15} />
                        <Text style={{ color: c.foregroundMuted, fontSize: 11, fontFamily: MONO, fontWeight: "600" }}>{spec.num}</Text>
                        <Text style={{ flex: 1, color: spec.status === "draft" ? c.foregroundMuted : c.foreground, fontSize: FONT.body, fontWeight: "600" }} numberOfLines={1}>
                          {spec.title}
                        </Text>
                        {spec.problems.length > 0 ? <Warn theme={theme} size={13} /> : null}
                      </Pressable>
                    );
                  })}
                </View>
              </ScrollView>
            </View>
          );
        })}
      {problems.map(({ spec, project }) => (
        <Pressable key={spec.key} accessibilityRole="button" onPress={() => onSelect(spec.key)} style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingTop: 12 }}>
          <Warn theme={theme} size={14} />
          <Text style={{ color: c.foreground, fontSize: FONT.body, fontWeight: "600" }}>
            {spec.id} {spec.title}
          </Text>
          <Text style={{ color: c.foregroundMuted, fontSize: FONT.body, flexShrink: 1 }} numberOfLines={1}>
            {project.name} · {spec.problems[0]}
          </Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

// ---------------------------------------------------------------------------------------------
// New spec
// ---------------------------------------------------------------------------------------------

function NewSpec({
  theme,
  open,
  projects,
  initialProject,
  initialScope,
  onClose,
  onCreated,
}: {
  theme: PluginTheme;
  open: boolean;
  projects: SpecProject[];
  initialProject: string | null;
  /** Module of the spec in view, to start a sibling. */
  initialScope: string | null;
  onClose: () => void;
  onCreated: (projectId: string, path: string) => void;
}) {
  const c = theme.colors;
  const create = useRpc(specCreate);
  const toast = useToast();
  const [projectId, setProjectId] = useState<string | null>(initialProject);
  const [title, setTitle] = useState("");
  const [scope, setScope] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) {
      setProjectId(initialProject ?? projects.find((entry) => entry.folder)?.id ?? projects[0]?.id ?? null);
      setTitle("");
      const startProject = initialProject ?? projects.find((entry) => entry.folder)?.id ?? null;
      setScope(startProject === initialProject && initialScope ? initialScope : "");
    }
  }, [open, initialProject, initialScope, projects]);
  const target = projects.find((entry) => entry.id === projectId);
  const scoped = !!target?.prefix;
  const scopeOk = !scoped || /^\d{2}$/.test(scope);
  const nextInScope = (() => {
    if (!target?.prefix || !/^\d{2}$/.test(scope)) return "NN";
    const used = target.specs.filter((spec) => spec.scope === scope).map((spec) => Number(spec.num.slice(2)));
    return String(Math.max(0, ...used) + 1).padStart(2, "0");
  })();
  const slug = title.trim() ? title.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") : "title";
  const preview = scoped ? `${target?.folder}/${target?.prefix}-${/^\d{2}$/.test(scope) ? scope : "AA"}${nextInScope}-${slug}.md` : `${target?.folder ?? "docs/specs"}/NN-${slug}.md`;

  async function submit() {
    if (!projectId || !title.trim() || !scopeOk) return;
    setBusy(true);
    try {
      const result = await create({ projectId, title: title.trim(), scope: scoped ? scope : null });
      if (result.ok && result.path) {
        toast.show(result.message);
        onCreated(projectId, result.path);
      } else toast.error(result.message);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="New spec" open={open} onOpenChange={(next) => (next ? null : onClose())}>
      <Modal.Content>
        <View style={{ gap: 12, minWidth: 320 }}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {projects.map((entry) => {
              const on = entry.id === projectId;
              return (
                <Pressable
                  key={entry.id}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: on }}
                  onPress={() => setProjectId(entry.id)}
                  style={{ flexDirection: "row", alignItems: "center", gap: 6, height: 30, paddingHorizontal: 10, borderRadius: 7, borderWidth: 1, borderColor: on ? c.foreground : c.border }}
                >
                  <View style={{ width: 8, height: 8, borderRadius: 2, backgroundColor: projectColor(entry.name) }} />
                  <Text style={{ color: c.foreground, fontSize: FONT.body, fontWeight: on ? "600" : "500" }}>{entry.name}</Text>
                </Pressable>
              );
            })}
          </View>
          <TextInput
            accessibilityLabel="Spec title"
            value={title}
            onChangeText={setTitle}
            placeholder="Title, e.g. Partial refunds"
            placeholderTextColor={c.foregroundMuted}
            onSubmitEditing={() => void submit()}
            style={{ height: 36, borderWidth: 1, borderColor: c.border, borderRadius: 8, paddingHorizontal: 10, color: c.foreground, fontSize: FONT.row, backgroundColor: c.surface1 }}
          />
          {scoped ? (
            <View style={{ gap: 6 }}>
              <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta, fontWeight: "600" }}>Module</Text>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
                {(target?.scopes ?? []).map((entry) => {
                  const on = entry === scope;
                  return (
                    <Pressable
                      key={entry}
                      accessibilityRole="radio"
                      accessibilityState={{ selected: on }}
                      accessibilityLabel={`Module ${entry}`}
                      onPress={() => setScope(entry)}
                      style={{ height: 28, minWidth: 40, paddingHorizontal: 8, borderRadius: 7, borderWidth: 1, borderColor: on ? c.foreground : c.border, alignItems: "center", justifyContent: "center" }}
                    >
                      <Text style={{ color: c.foreground, fontSize: FONT.body, fontFamily: MONO, fontWeight: on ? "700" : "500" }}>{entry}</Text>
                    </Pressable>
                  );
                })}
                <TextInput
                  accessibilityLabel="Other module, two digits"
                  value={target?.scopes.includes(scope) ? "" : scope}
                  onChangeText={(text: string) => setScope(text.replace(/\D/g, "").slice(0, 2))}
                  placeholder="new"
                  placeholderTextColor={c.foregroundMuted}
                  style={{ width: 56, height: 28, borderWidth: 1, borderColor: c.border, borderRadius: 7, paddingHorizontal: 8, color: c.foreground, fontFamily: MONO, fontSize: FONT.body, backgroundColor: c.surface1 }}
                />
              </View>
            </View>
          ) : null}
          <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta }}>
            Creates <Text style={{ fontFamily: MONO }}>{preview}</Text> as a draft, with Goal, User stories and Acceptance. Not committed.
          </Text>
          <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
            <Button theme={theme} label="Cancel" onPress={onClose} />
            <Button theme={theme} primary icon="plus" label="Create" busy={busy} disabled={!projectId || !title.trim() || !scopeOk} onPress={() => void submit()} />
          </View>
        </View>
      </Modal.Content>
    </Modal>
  );
}
