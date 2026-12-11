/**
 * The Specs navigator, left of the spec page: find, Needs you, Working, then every project with
 * its modules. Projects are tags (a coloured letter), never a switcher: the lists above span all of
 * them. Only an open project's modules and an open module's specs are drawn, so 1,000 specs stay
 * quick. Finished modules fold into one line.
 */
import { CheckoutPicker, WorktreeMark } from "./checkout-picker";
import type { PluginTheme } from "@getpaseo/plugin";
import { ScrollView } from "@getpaseo/plugin/client/ui";
import { useMemo, useState } from "react";
import { Pressable, TextInput as RNTextInput, Text, View } from "react-native";
import { SPEC_STAGE_LABEL, SPEC_STATUS_LABEL, isClosed, type SpecEntry, type SpecProject, type SpecStatus } from "../shared/specs";
import { FONT, LineIcon, MONO, formatElapsed, tint } from "./parts";
import { ProjectDot, ProjectTag, SpecGlyph, StageGlyph, Warn } from "./spec-parts";
import { byProject, counts, hereFirst, modules, needsYou, rowShape, search, working, type Module, type NavItem } from "./spec-nav-model";
import { SvgBox } from "./queue-board";
import { ringSvg } from "./specs-art";

/** How much of a project is finished, as a ring; the numbers sit beside it. */
function Ring({ theme, done, total, size = 14 }: { theme: PluginTheme; done: number; total: number; size?: number }) {
  const c = theme.colors;
  return <SvgBox svg={ringSvg(tint(c.foreground, 0.16), c.foregroundMuted, total ? done / total : 0, size)} width={size} height={size} color={c.foreground} />;
}

/** One square per spec in a module: filled when finished, blue while an agent builds it. */
function Squares({ theme, specs }: { theme: PluginTheme; specs: readonly SpecEntry[] }) {
  const c = theme.colors;
  const shown = specs.slice(0, 8);
  return (
    <View style={{ flexDirection: "row", gap: 2 }}>
      {shown.map((spec) => {
        const done = isClosed(spec.status);
        const building = !done && (spec.stage === "running" || spec.stage === "queued" || spec.stage === "review" || spec.stage === "pr");
        return <View key={spec.key} style={{ width: 7, height: 7, borderRadius: 2, backgroundColor: done ? c.foregroundMuted : building ? c.accent : "transparent", borderWidth: done || building ? 0 : 1, borderColor: tint(c.foreground, 0.25) }} />;
      })}
      {specs.length > shown.length ? <Text style={{ color: c.foregroundMuted, fontSize: 10, marginLeft: 1 }}>+</Text> : null}
    </View>
  );
}

function Section({ theme, title, count }: { theme: PluginTheme; title: string; count?: number }) {
  const c = theme.colors;
  return (
    <View accessibilityRole="header" style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 14, paddingTop: 16, paddingBottom: 6 }}>
      <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta, fontWeight: "600" }}>{title}</Text>
      {count !== undefined ? <Text style={{ marginLeft: "auto", color: c.foregroundMuted, fontSize: FONT.meta, fontVariant: ["tabular-nums"] }}>{count}</Text> : null}
    </View>
  );
}

/** The one leading shape of a row: bubble = questions, check = approve, triangle = problem. */
function shapeFor(theme: PluginTheme, spec: SpecEntry) {
  const c = theme.colors;
  switch (rowShape(spec)) {
    case "warn":
      return <Warn theme={theme} size={14} />;
    case "held":
    case "stage":
      return <StageGlyph theme={theme} stage={spec.stage!} size={14} />;
    case "questions":
      return <LineIcon name="message-square" size={13} color={c.foreground} />;
    case "approve":
      return <LineIcon name="check" size={14} color={c.statusSuccess} />;
    default:
      return <SpecGlyph theme={theme} status={spec.status} size={14} />;
  }
}

function SpecRow({ theme, item, selected, onPress, now, indent = 0, showProject = true }: { theme: PluginTheme; item: NavItem; selected: boolean; onPress: () => void; now: number; indent?: number; showProject?: boolean }) {
  const c = theme.colors;
  const { spec, project } = item;
  const right = spec.stage ? (spec.stageSince ? formatElapsed(now - spec.stageSince) : SPEC_STAGE_LABEL[spec.stage].toLowerCase()) : "";
  const questions = !spec.stage && spec.questionCount > 0 ? spec.questionCount : 0;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={`${spec.id} ${spec.title}, ${SPEC_STATUS_LABEL[spec.status]}${spec.stage ? `, ${SPEC_STAGE_LABEL[spec.stage]}` : ""}, ${project.name}`}
      onPress={onPress}
      style={({ hovered }: { pressed: boolean; hovered?: boolean }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        minHeight: 34,
        marginHorizontal: 6,
        paddingLeft: 8 + indent,
        paddingRight: 8,
        borderRadius: 8,
        backgroundColor: selected ? c.surface2 : hovered ? tint(c.foreground, 0.04) : "transparent",
      })}
    >
      <View style={{ width: 16, alignItems: "center" }}>{shapeFor(theme, spec)}</View>
      {showProject ? <ProjectDot name={project.name} /> : null}
      <Text style={{ color: c.foregroundMuted, fontSize: 12, fontFamily: MONO }}>{spec.num}</Text>
      <Text style={{ flex: 1, color: isClosed(spec.status) ? c.foregroundMuted : c.foreground, fontSize: FONT.body, fontWeight: selected ? "600" : "500" }} numberOfLines={1}>
        {spec.title}
      </Text>
      {spec.elsewhere.length > 0 ? <WorktreeMark count={spec.elsewhere.length} /> : null}
      {right ? <Text style={{ color: spec.stage === "needs" ? c.statusDanger : c.foregroundMuted, fontSize: FONT.meta, fontVariant: ["tabular-nums"] }}>{right}</Text> : null}
      {!right && questions ? <Text accessibilityLabel={`${questions} open questions`} style={{ color: c.foregroundMuted, fontSize: FONT.meta, fontVariant: ["tabular-nums"] }}>{questions}</Text> : null}
    </Pressable>
  );
}

function ModuleRow({ theme, module, open, onPress }: { theme: PluginTheme; module: Module; open: boolean; onPress: () => void }) {
  const c = theme.colors;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: open }}
      accessibilityLabel={`Module ${module.scope}, ${module.closed} of ${module.specs.length} finished`}
      onPress={onPress}
      style={({ hovered }: { pressed: boolean; hovered?: boolean }) => ({ flexDirection: "row", alignItems: "center", gap: 8, height: 30, marginHorizontal: 6, paddingLeft: 26, paddingRight: 8, borderRadius: 8, backgroundColor: hovered ? tint(c.foreground, 0.04) : "transparent" })}
    >
      <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: module.attention ? c.statusDanger : module.finished ? c.statusSuccess : c.foregroundMuted }} />
      <Text style={{ flex: 1, color: c.foreground, fontSize: FONT.body }} numberOfLines={1}>
        Module {module.scope}
      </Text>
      <Squares theme={theme} specs={module.specs} />
      <Text style={{ color: c.foregroundMuted, fontSize: 11.5, minWidth: 28, textAlign: "right", fontVariant: ["tabular-nums"] }}>{module.closed}/{module.specs.length}</Text>
    </Pressable>
  );
}

export function SpecNav({
  theme,
  projects,
  selected,
  onSelect,
  now,
  onShowMap,
  here = null,
}: {
  theme: PluginTheme;
  projects: SpecProject[];
  selected: string | null;
  onSelect: (key: string) => void;
  now: number;
  /** Null hides the map button (the sidebar view has no room for the map). */
  onShowMap: (() => void) | null;
  /** The project of the workspace you are in: listed first, open, and marked. */
  here?: string | null;
}) {
  const c = theme.colors;
  const [query, setQuery] = useState("");
  const selectedProject = useMemo(() => projects.find((project) => project.specs.some((spec) => spec.key === selected))?.id ?? null, [projects, selected]);
  const selectedScope = useMemo(() => {
    for (const project of projects) for (const spec of project.specs) if (spec.key === selected) return `${project.id}:${spec.scope ?? ""}`;
    return null;
  }, [projects, selected]);
  // Open by hand, plus wherever the selected spec lives.
  const [openProjects, setOpenProjects] = useState<Set<string>>(() => new Set());
  const [closedProjects, setClosedProjects] = useState<Set<string>>(() => new Set());
  const [openModules, setOpenModules] = useState<Set<string>>(() => new Set());
  const [showFinished, setShowFinished] = useState<Set<string>>(() => new Set());
  const [list, setList] = useState<"needs" | "working">("needs");
  const [moreOpen, setMoreOpen] = useState<Set<string>>(() => new Set());
  const toggle = (set: Set<string>, key: string) => {
    const next = new Set(set);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    return next;
  };

  const needs = useMemo(() => needsYou(projects), [projects]);
  const busy = useMemo(() => working(projects), [projects]);
  const found = useMemo(() => search(projects, query), [projects, query]);
  const listed = hereFirst(projects.filter((project) => project.specs.length > 0 || project.folder), here);

  return (
    <View style={{ flex: 1 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 10, paddingTop: 12 }}>
        <View style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 7, height: 32, borderWidth: 1, borderColor: c.border, borderRadius: 8, paddingHorizontal: 9, backgroundColor: c.surface0 }}>
          <LineIcon name="search" size={14} color={c.foregroundMuted} />
          <RNTextInput
            accessibilityLabel="Find a spec"
            value={query}
            onChangeText={setQuery}
            placeholder="Find a spec"
            placeholderTextColor={c.foregroundMuted}
            style={{ flex: 1, color: c.foreground, fontSize: FONT.body, paddingVertical: 0, outlineStyle: "none" } as never}
          />
          {query ? (
            <Pressable accessibilityRole="button" accessibilityLabel="Clear search" onPress={() => setQuery("")}>
              <LineIcon name="x" size={13} color={c.foregroundMuted} />
            </Pressable>
          ) : null}
        </View>
        {onShowMap ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Map of what waits for what" onPress={onShowMap} style={({ hovered }: { pressed: boolean; hovered?: boolean }) => ({ width: 32, height: 32, borderRadius: 8, alignItems: "center", justifyContent: "center", backgroundColor: hovered ? tint(c.foreground, 0.06) : "transparent" })}>
            <LineIcon name="share-2" size={15} color={c.foregroundMuted} />
          </Pressable>
        ) : null}
      </View>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 18 }}>
        {query.trim() ? (
          <>
            <Section theme={theme} title={found.length >= 50 ? "First 50 matches" : "Matches"} count={found.length} />
            {found.length === 0 ? <Text style={{ color: c.foregroundMuted, fontSize: FONT.body, paddingHorizontal: 14 }}>No spec matches.</Text> : null}
            {found.map((item) => (
              <SpecRow key={item.spec.key} theme={theme} item={item} selected={selected === item.spec.key} onPress={() => onSelect(item.spec.key)} now={now} />
            ))}
          </>
        ) : (
          <>
            {needs.length + busy.length > 0 ? (
              <View accessibilityRole="tablist" style={{ flexDirection: "row", gap: 2, marginHorizontal: 10, marginTop: 12, marginBottom: 4, padding: 3, borderRadius: 9, backgroundColor: c.surface2 }}>
                {(["needs", "working"] as const).map((tab) => {
                  const on = list === tab;
                  const n = tab === "needs" ? needs.length : busy.length;
                  return (
                    <Pressable key={tab} accessibilityRole="tab" accessibilityState={{ selected: on }} accessibilityLabel={`${tab === "needs" ? "Needs you" : "Working"}, ${n}`} onPress={() => setList(tab)} style={{ flex: 1, height: 26, borderRadius: 7, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, backgroundColor: on ? c.surface0 : "transparent" }}>
                      <Text style={{ color: on ? c.foreground : c.foregroundMuted, fontSize: FONT.meta, fontWeight: "600" }}>{tab === "needs" ? "Needs you" : "Working"}</Text>
                      <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta, fontVariant: ["tabular-nums"] }}>{n}</Text>
                    </Pressable>
                  );
                })}
              </View>
            ) : null}
            {list === "needs" && needs.length === 0 && busy.length > 0 ? <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta, paddingHorizontal: 14, paddingVertical: 6 }}>Nothing waits on you.</Text> : null}
            {list === "working" && busy.length === 0 && needs.length > 0 ? <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta, paddingHorizontal: 14, paddingVertical: 6 }}>No agent is building a spec.</Text> : null}
            {byProject(list === "needs" ? needs : busy).map((group) => {
              const all = moreOpen.has(group.project.id);
              const rows = all ? group.items : group.items.slice(0, 3);
              return (
                <View key={group.project.id} style={{ paddingTop: 6 }}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 7, paddingHorizontal: 14, height: 24 }}>
                    <ProjectTag name={group.project.name} size={15} />
                    <Text style={{ flex: 1, color: c.foregroundMuted, fontSize: FONT.meta, fontWeight: "600" }} numberOfLines={1}>{group.project.name}</Text>
                    <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta, fontVariant: ["tabular-nums"] }}>{group.items.length}</Text>
                  </View>
                  {rows.map((item) => (
                    <SpecRow key={item.spec.key} theme={theme} item={item} selected={selected === item.spec.key} onPress={() => onSelect(item.spec.key)} now={now} showProject={false} />
                  ))}
                  {group.items.length > 3 ? (
                    <Pressable accessibilityRole="button" accessibilityState={{ expanded: all }} onPress={() => setMoreOpen((prev) => toggle(prev, group.project.id))} style={{ paddingLeft: 38, height: 24, justifyContent: "center" }}>
                      <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta }}>{all ? "Show fewer" : `+ ${group.items.length - 3} more`}</Text>
                    </Pressable>
                  ) : null}
                </View>
              );
            })}
            <Section theme={theme} title="Projects" />
            {listed.map((project) => {
              const auto = (project.id === selectedProject || project.id === here) && !closedProjects.has(project.id);
              const open = openProjects.has(project.id) || auto;
              const closed = project.specs.filter((spec) => isClosed(spec.status)).length;
              const groups = open ? modules(project.specs) : [];
              const finished = groups.filter((group) => group.finished);
              const finishedOpen = showFinished.has(project.id);
              return (
                <View key={project.id} style={{ paddingBottom: open ? 6 : 0 }}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ expanded: open }}
                    accessibilityLabel={`${project.name}, ${closed} of ${project.specs.length} specs finished`}
                    onPress={() => {
                      if (open) {
                        setOpenProjects((prev) => { const next = new Set(prev); next.delete(project.id); return next; });
                        if (project.id === selectedProject || project.id === here) setClosedProjects((prev) => new Set(prev).add(project.id));
                      } else {
                        setOpenProjects((prev) => new Set(prev).add(project.id));
                        setClosedProjects((prev) => { const next = new Set(prev); next.delete(project.id); return next; });
                      }
                    }}
                    style={({ hovered }: { pressed: boolean; hovered?: boolean }) => ({ marginHorizontal: 6, paddingHorizontal: 8, paddingVertical: 7, borderRadius: 8, backgroundColor: hovered ? tint(c.foreground, 0.04) : "transparent" })}
                  >
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 9 }}>
                      <ProjectTag name={project.name} />
                      <Text style={{ flex: 1, color: c.foreground, fontSize: FONT.row, fontWeight: "600" }} numberOfLines={1}>
                        {project.name}
                      </Text>
                      {project.id === here ? (
                        <View accessibilityLabel="The project you are in" style={{ flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 6, height: 18, borderRadius: 9, backgroundColor: tint(c.accent, 0.14) }}>
                          <LineIcon name="map-pin" size={10} color={c.accent} />
                          <Text style={{ color: c.accent, fontSize: 11, fontWeight: "700" }}>here</Text>
                        </View>
                      ) : null}
                      {project.specs.length > 0 ? <Ring theme={theme} done={closed} total={project.specs.length} /> : null}
                      <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta, fontVariant: ["tabular-nums"] }}>
                        {project.folder ? `${closed}/${project.specs.length}` : "no specs"}
                      </Text>
                    </View>
                  </Pressable>
                  {open ? <CheckoutPicker theme={theme} project={project} /> : null}
                  {open && project.error ? <Text style={{ color: c.statusDanger, fontSize: FONT.meta, paddingHorizontal: 20 }}>{project.error}</Text> : null}
                  {groups
                    .filter((group) => !group.finished || finishedOpen)
                    .map((group) => {
                      const moduleKey = `${project.id}:${group.scope ?? ""}`;
                      if (group.scope === null) {
                        return group.specs.map((spec) => (
                          <SpecRow key={spec.key} theme={theme} item={{ spec, project }} selected={selected === spec.key} onPress={() => onSelect(spec.key)} now={now} indent={18} showProject={false} />
                        ));
                      }
                      const moduleOpen = openModules.has(moduleKey) !== (moduleKey === selectedScope);
                      return (
                        <View key={moduleKey}>
                          <ModuleRow theme={theme} module={group} open={moduleOpen} onPress={() => setOpenModules((prev) => toggle(prev, moduleKey))} />
                          {moduleOpen
                            ? group.specs.map((spec) => (
                                <SpecRow key={spec.key} theme={theme} item={{ spec, project }} selected={selected === spec.key} onPress={() => onSelect(spec.key)} now={now} indent={30} showProject={false} />
                              ))
                            : null}
                        </View>
                      );
                    })}
                  {finished.length > 0 ? (
                    <Pressable accessibilityRole="button" accessibilityState={{ expanded: finishedOpen }} onPress={() => setShowFinished((prev) => toggle(prev, project.id))} style={{ flexDirection: "row", alignItems: "center", gap: 8, height: 28, paddingLeft: 32 }}>
                      <SpecGlyph theme={theme} status="done" size={12} />
                      <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta }}>{finishedOpen ? "Hide finished modules" : `${finished.length} finished ${finished.length === 1 ? "module" : "modules"}`}</Text>
                    </Pressable>
                  ) : null}
                </View>
              );
            })}
          </>
        )}
      </ScrollView>
    </View>
  );
}

