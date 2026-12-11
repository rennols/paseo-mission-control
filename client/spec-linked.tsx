/**
 * The spec page's parts under the tabs (Stories, Acceptance, Contract, Design, Known gaps,
 * Changelog). What a spec links to comes from `specs.linked` when the page opens and again after a
 * write; nothing here polls.
 *
 * Writes only through clicks: a gap's decision (KNOWN-GAPS.md's Decision line), and asks to the
 * spec agent, whose answer comes back as a proposal you accept or discard.
 */
import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc, useWorkspaceLayout } from "@getpaseo/plugin/client";
import * as HostUi from "@getpaseo/plugin/client/ui";
import { ScrollView } from "@getpaseo/plugin/client/ui";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Image, Pressable, Text, View } from "react-native";
import {
  specAsk,
  specGapDecide,
  specLinked,
  type ContractOp,
  type DesignFrame,
  type GapDecision,
  type SpecEntry,
  type SpecGap,
  type SpecLinked,
} from "../shared/specs";
import { FONT, LineIcon, MONO, tint } from "./parts";
import { callGroups, callStories, contractChanged, contractOutline, orphanAccept, pathParts, requestParts, ruleCounts, sentence, traceRows, type OutlineRow, type Part, type PartState, type TraceRow } from "./spec-linked-model";
import { IdChip, StoryText, TextButton, useAction } from "./spec-parts";
import { DecideMark } from "./spec-header";
import { DesignTile, DesignViewer, kindWord, type ViewerItem } from "./design-viewer";

type IconName = Parameters<typeof LineIcon>[0]["name"];
type Hover = { pressed: boolean; hovered?: boolean };


/** The open spec's links, read on open, when the file changes and after each write. */
export function useLinked(spec: SpecEntry): { linked: SpecLinked | null; error: string | null; reload: () => void } {
  const read = useRpc(specLinked);
  const [linked, setLinked] = useState<SpecLinked | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    setLinked(null);
    setError(null);
  }, [spec.key]);
  useEffect(() => {
    let live = true;
    void read({ key: spec.key })
      .then((result) => {
        if (!live) return;
        setLinked(result.linked);
        setError(result.ok ? null : result.message);
      })
      .catch((caught: unknown) => live && setError(caught instanceof Error ? caught.message : String(caught)));
    return () => {
      live = false;
    };
    // `read` is stable for the screen's life.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spec.key, spec.editedAt, tick]);
  return { linked, error, reload: useCallback(() => setTick((n) => n + 1), []) };
}

/** Ready, partly, needs a look, or missing: four different shapes, so colour is never the only cue. */
export function StateMark({ theme, state, size = 14 }: { theme: PluginTheme; state: PartState; size?: number }) {
  const c = theme.colors;
  const label = state === "ok" ? "ready" : state === "part" ? "partly there" : state === "warn" ? "needs a look" : "not there";
  if (state === "ok") {
    return (
      <View accessible accessibilityLabel={label} style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: c.statusSuccess, alignItems: "center", justifyContent: "center" }}>
        <LineIcon name="check" size={size - 5} color={c.surface0} />
      </View>
    );
  }
  if (state === "part") {
    return (
      <View accessible accessibilityLabel={label} style={{ width: size, height: size, borderRadius: size / 2, borderWidth: 1.5, borderColor: c.statusWarning, overflow: "hidden", flexDirection: "row" }}>
        <View style={{ flex: 1 }} />
        <View style={{ flex: 1, backgroundColor: c.statusWarning }} />
      </View>
    );
  }
  if (state === "warn") {
    return (
      <View accessible accessibilityLabel={label}>
        <LineIcon name="triangle-alert" size={size + 1} color={c.statusWarning} />
      </View>
    );
  }
  return <View accessible accessibilityLabel={label} style={{ width: size, height: size, borderRadius: size / 2, borderWidth: 1.5, borderStyle: "dashed", borderColor: c.foregroundMuted }} />;
}

/** A gap's decision as a shape: diamond to decide, ring for later, tick when accepted. */
function DecisionMark({ theme, decision, size = 15 }: { theme: PluginTheme; decision: GapDecision | null; size?: number }) {
  const c = theme.colors;
  if (decision === "accepted") return <StateMark theme={theme} state="ok" size={size} />;
  if (decision === "later") return <View accessible accessibilityLabel="fix later" style={{ width: size - 1, height: size - 1, borderRadius: size, borderWidth: 2, borderColor: c.foregroundMuted }} />;
  return <DecideMark color={c.statusWarning} size={size} />;
}

function Empty({ theme, icon, children }: { theme: PluginTheme; icon: IconName; children: ReactNode }) {
  const c = theme.colors;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 10, padding: 14, borderRadius: 10, borderWidth: 1.5, borderStyle: "dashed", borderColor: c.border }}>
      <LineIcon name={icon} size={15} color={c.foregroundMuted} />
      <Text style={{ flex: 1, color: c.foregroundMuted, fontSize: FONT.body, lineHeight: 19 }}>{children}</Text>
    </View>
  );
}

function Mono({ theme, children, muted = false }: { theme: PluginTheme; children: ReactNode; muted?: boolean }) {
  return <Text style={{ color: muted ? theme.colors.foregroundMuted : theme.colors.foreground, fontFamily: MONO, fontSize: 12.5 }}>{children}</Text>;
}

function Method({ theme, method, dashed = false }: { theme: PluginTheme; method: string; dashed?: boolean }) {
  const c = theme.colors;
  return (
    <View style={{ width: 62, height: 22, borderRadius: 5, borderWidth: 1, borderStyle: dashed ? "dashed" : "solid", borderColor: c.border, alignItems: "center", justifyContent: "center", backgroundColor: dashed ? "transparent" : c.surface1 }}>
      <Text style={{ color: dashed ? c.foregroundMuted : c.foreground, fontFamily: MONO, fontSize: 10.5, fontWeight: "700" }}>{method}</Text>
    </View>
  );
}

const chips = (theme: PluginTheme, ids: readonly string[]) => ids.map((id) => <IdChip key={id} theme={theme} id={id} />);

/** A file link that opens in Paseo's file tab. Needs Paseo 0.19+ and a workspace on the project. */
function FileOpener({ theme, workspaceId, path, line, label, openWorkspace }: { theme: PluginTheme; workspaceId: string; path: string; line?: number | null; label: string; openWorkspace: (workspaceId: string) => void }) {
  const layout = useWorkspaceLayout(workspaceId);
  const c = theme.colors;
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`Open ${path}${line ? ` at line ${line}` : ""} in Paseo`}
      onPress={() => {
        try {
          layout.open({ panelId: "paseo/file", params: line ? { path, lineStart: line } : { path } });
          openWorkspace(workspaceId);
        } catch {
          // The workspace isn't loaded on this client yet: the path stays readable.
        }
      }}
    >
      <Text style={{ color: c.accent, fontFamily: MONO, fontSize: 12, textDecorationLine: "underline" }}>{label}</Text>
    </Pressable>
  );
}

export interface FileOpen {
  workspaceId: string | null;
  openWorkspace: ((workspaceId: string) => void) | null;
}

function FileLink({ theme, open, path, line, label }: { theme: PluginTheme; open: FileOpen; path: string; line?: number | null; label?: string }) {
  const text = label ?? (line ? `${path}:${line}` : path);
  if (open.workspaceId && open.openWorkspace && typeof useWorkspaceLayout === "function") {
    return <FileOpener theme={theme} workspaceId={open.workspaceId} path={path} line={line} label={text} openWorkspace={open.openWorkspace} />;
  }
  return (
    <Text selectable style={{ color: theme.colors.foregroundMuted, fontFamily: MONO, fontSize: 12 }}>
      {text}
    </Text>
  );
}


function FileChipBody({ theme, icon, label, hovered }: { theme: PluginTheme; icon: IconName; label: string; hovered: boolean }) {
  const c = theme.colors;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 5, height: 26, paddingHorizontal: 8, borderRadius: 7, backgroundColor: hovered ? tint(c.foreground, 0.06) : "transparent" }}>
      <LineIcon name={icon} size={12} color={c.foregroundMuted} />
      <Text numberOfLines={1} style={{ color: c.foregroundMuted, fontSize: FONT.meta, fontWeight: "500" }}>
        {label}
      </Text>
    </View>
  );
}

function OpenableFileChip({ theme, workspaceId, path, icon, label, openWorkspace }: { theme: PluginTheme; workspaceId: string; path: string; icon: IconName; label: string; openWorkspace: (workspaceId: string) => void }) {
  const layout = useWorkspaceLayout(workspaceId);
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`${label}: open ${path} in Paseo`}
      onPress={() => {
        try {
          layout.open({ panelId: "paseo/file", params: { path } });
          openWorkspace(workspaceId);
        } catch {
          // The workspace isn't loaded on this client yet.
        }
      }}
    >
      {({ hovered }: { pressed: boolean; hovered?: boolean }) => <FileChipBody theme={theme} icon={icon} label={label} hovered={Boolean(hovered)} />}
    </Pressable>
  );
}

/**
 * The spec's linked files (brief, PRD, contract, design system) as short named links. The path is
 * the link's label for screen readers; on screen the name is enough. Opens in Paseo's file tab
 * where the client can, otherwise it only names the file.
 */
export function SpecFiles({ theme, meta, open, showDesignSystem, variant = "chips" }: { theme: PluginTheme; meta: SpecEntry["meta"]; open: FileOpen; showDesignSystem: boolean; variant?: "chips" | "menu" | "box" }) {
  const c = theme.colors;
  const [menu, setMenu] = useState(false);
  const files: { icon: IconName; label: string; path: string }[] = [];
  if (meta.brief) files.push({ icon: "file", label: "Brief", path: meta.brief });
  if (meta.prd) files.push({ icon: "files", label: "PRD", path: meta.prd });
  if (meta.contract) files.push({ icon: "arrow-left-right", label: "Contract", path: meta.contract });
  if (meta.designSystem && showDesignSystem) files.push({ icon: "columns-3", label: "Design system", path: meta.designSystem });
  if (files.length === 0) return null;
  const openable = Boolean(open.workspaceId && open.openWorkspace && typeof useWorkspaceLayout === "function");
  const list = files.map((file) =>
    openable ? (
      <OpenableFileChip key={file.label} theme={theme} workspaceId={open.workspaceId as string} path={file.path} icon={file.icon} label={file.label} openWorkspace={open.openWorkspace as (workspaceId: string) => void} />
    ) : (
      <View key={file.label} accessible accessibilityLabel={`${file.label}: ${file.path}`}>
        <FileChipBody theme={theme} icon={file.icon} label={file.label} hovered={false} />
      </View>
    ),
  );
  if (variant === "box") {
    return (
      <View accessibilityRole="list" accessibilityLabel="Linked files" style={{ paddingVertical: 4, paddingHorizontal: 2, borderRadius: 10, borderWidth: 1, borderColor: c.border }}>
        {list}
      </View>
    );
  }
  if (variant === "menu") {
    return (
      <View style={{ zIndex: menu ? 40 : 0 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: menu }}
          accessibilityLabel={`Linked files: ${files.map((file) => file.label).join(", ")}`}
          onPress={() => setMenu(!menu)}
          style={({ hovered }: { pressed: boolean; hovered?: boolean }) => ({ flexDirection: "row", alignItems: "center", gap: 6, height: 28, paddingHorizontal: 9, borderRadius: 7, backgroundColor: hovered || menu ? tint(c.foreground, 0.06) : "transparent" })}
        >
          <LineIcon name="files" size={13} color={c.foregroundMuted} />
          <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta, fontWeight: "600" }}>Linked files</Text>
          <LineIcon name={menu ? "chevron-up" : "chevron-down"} size={12} color={c.foregroundMuted} />
        </Pressable>
        {menu ? (
          <>
            <Pressable accessibilityLabel="Close" onPress={() => setMenu(false)} style={{ position: "fixed" as never, left: 0, top: 0, right: 0, bottom: 0, zIndex: 40 }} />
            <View accessibilityRole="menu" style={{ position: "absolute", top: 32, right: 0, zIndex: 41, minWidth: 190, padding: 5, borderRadius: 10, borderWidth: 1, borderColor: c.border, backgroundColor: c.surface0, shadowColor: "#000", shadowOpacity: 0.2, shadowRadius: 16, shadowOffset: { width: 0, height: 8 } }}>
              {list}
            </View>
          </>
        ) : null}
      </View>
    );
  }
  return <View style={{ flexDirection: "row", alignItems: "center", gap: 2, flexWrap: "wrap", justifyContent: "flex-end" }}>{list}</View>;
}

// ---------------------------------------------------------------------------------------------
// Stories: the trace
// ---------------------------------------------------------------------------------------------

/**
 * An acceptance id as a chip; a gap on it adds its decision shape, an orphan a triangle, a line with
 * a "How it is proven" cell a check, an unproven one an empty ring. Shape first, never colour alone.
 */
function AcChip({ theme, id, gap, orphan = false, proven = null }: { theme: PluginTheme; id: string; gap: SpecGap | null; orphan?: boolean; proven?: boolean | null }) {
  const c = theme.colors;
  const open = gap !== null && (gap.decision === "owner" || gap.decision === null);
  const warn = open || orphan;
  return (
    <View
      accessible
      accessibilityLabel={`${id}${open ? ", gap to decide" : gap ? `, gap ${gap.decisionText ?? ""}` : ""}${orphan ? ", serves no story" : ""}${proven === true ? ", proven" : proven === false ? ", not proven yet" : ""}`}
      style={{ flexDirection: "row", alignItems: "center", gap: 5, height: 24, paddingHorizontal: 8, borderRadius: 12, borderWidth: 1, borderColor: warn ? c.statusWarning : c.border, backgroundColor: c.surface0 }}
    >
      {open ? (
        <DecideMark color={c.statusWarning} size={10} />
      ) : orphan ? (
        <LineIcon name="triangle-alert" size={11} color={c.statusWarning} />
      ) : gap ? (
        <DecisionMark theme={theme} decision={gap.decision} size={10} />
      ) : proven === true ? (
        <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: c.statusSuccess, alignItems: "center", justifyContent: "center" }}>
          <LineIcon name="check" size={8} color={c.surface0} />
        </View>
      ) : proven === false ? (
        <View style={{ width: 10, height: 10, borderRadius: 5, borderWidth: 1.5, borderColor: c.foregroundMuted }} />
      ) : null}
      <Text style={{ color: warn ? c.statusWarning : c.foregroundMuted, fontFamily: MONO, fontSize: 11.5, fontWeight: "600" }}>{id}</Text>
    </View>
  );
}

const ARROW_W = 34;
const COL = { accept: 160, calls: 190, ui: 124 } as const;

/** Each story read left to right: the story, the criteria that prove it, the calls it makes, how it looks. */
function TraceView({ theme, spec, linked, compact, narrow }: { theme: PluginTheme; spec: SpecEntry; linked: SpecLinked | null; compact: boolean; narrow: boolean }) {
  const c = theme.colors;
  const rows = traceRows(spec, linked);
  const orphans = orphanAccept(spec);
  const acId = (at: number) => spec.acceptIds[at] || `Line ${at + 1}`;
  if (rows.length === 0) return <Empty theme={theme} icon="user-round">This spec has no user stories yet. Add a User stories table, or ask the spec agent to write them.</Empty>;
  const gapFor = (row: TraceRow, ref: string) => row.gaps.find((gap) => gap.ref?.toUpperCase() === ref.toUpperCase()) ?? null;
  const cellStyle = { paddingVertical: 14, borderTopWidth: 1, borderTopColor: c.border, flexDirection: "row" as const, flexWrap: "wrap" as const, gap: 6, alignItems: "center" as const, minHeight: 64 };
  const none = <Text style={{ color: c.border, fontSize: FONT.meta }}>–</Text>;
  const acceptCell = (row: TraceRow) => (row.accept.length > 0 ? row.accept.map((at) => <AcChip key={at} theme={theme} id={acId(at)} gap={gapFor(row, acId(at))} proven={Boolean(spec.acceptProof?.[at])} />) : <IdChip theme={theme} id="no acceptance" tone="warn" />);
  const opsCell = (row: TraceRow) =>
    row.ops.length > 0
      ? row.ops.map((op) => (
          <View key={`${op.method} ${op.path}`} style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <Text style={{ color: c.foreground, fontFamily: MONO, fontSize: 10, fontWeight: "700", paddingHorizontal: 5, paddingVertical: 2, borderRadius: 4, backgroundColor: c.surface2 }}>{op.method}</Text>
            <Mono theme={theme} muted>{op.path}</Mono>
          </View>
        ))
      : none;
  const uiCell = (row: TraceRow) =>
    row.ui.length > 0
      ? row.ui.map((ui) => (
          <View key={ui.id} style={{ flexDirection: "row", alignItems: "center", gap: 7 }}>
            <View style={{ width: compact ? 34 : 48, height: compact ? 22 : 32, borderRadius: 5, borderWidth: 1, borderStyle: ui.drawn ? "solid" : "dashed", borderColor: c.border, backgroundColor: ui.drawn ? c.surface0 : "transparent", padding: 4, gap: 3 }}>
              {ui.drawn ? (
                <>
                  <View style={{ height: 4, borderRadius: 2, backgroundColor: c.surface2 }} />
                  <View style={{ flex: 1, flexDirection: "row", gap: 3 }}>
                    <View style={{ flex: 1, borderRadius: 2, backgroundColor: c.surface2 }} />
                    <View style={{ flex: 1, borderRadius: 2, backgroundColor: c.surface2 }} />
                  </View>
                </>
              ) : null}
            </View>
            <Text style={{ color: c.foregroundMuted, fontFamily: MONO, fontSize: 11.5, fontWeight: "600" }}>{ui.id}</Text>
            {!ui.drawn ? <LineIcon name="triangle-alert" size={12} color={c.statusWarning} /> : null}
          </View>
        ))
      : none;
  // Gaps on a story or requirement (not on a criterion) sit after the story text.
  const storyGaps = (row: TraceRow) => row.gaps.filter((gap) => !row.accept.some((at) => acId(at).toUpperCase() === gap.ref?.toUpperCase()));
  const storyCell = (row: TraceRow, size: number) => (
    <>
      <Text style={{ width: 46, color: c.foregroundMuted, fontFamily: MONO, fontSize: 11.5, fontWeight: "600", paddingTop: 3 }}>{row.id}</Text>
      <View style={{ flex: 1, gap: 6 }}>
        <StoryText theme={theme} text={row.text} size={size} />
        {storyGaps(row).length > 0 ? (
          <View style={{ flexDirection: "row", gap: 6, flexWrap: "wrap" }}>
            {storyGaps(row).map((gap) => (
              <View key={gap.at} style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                <DecisionMark theme={theme} decision={gap.decision} size={11} />
                <Text style={{ color: c.foregroundMuted, fontFamily: MONO, fontSize: 11, fontWeight: "600" }}>{gap.ref}</Text>
              </View>
            ))}
          </View>
        ) : null}
      </View>
    </>
  );
  if (compact || narrow) {
    return (
      <View>
        {rows.map((row, at) => (
          <View key={row.index} style={{ ...cellStyle, borderTopWidth: at === 0 ? 0 : 1, flexDirection: "column", alignItems: "stretch", gap: 9 }}>
            <View style={{ flexDirection: "row", gap: 6 }}>{storyCell(row, 14)}</View>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, alignItems: "center", paddingLeft: 52 }}>
              {acceptCell(row)}
              {row.ops.length > 0 ? opsCell(row) : null}
              {row.ui.length > 0 ? uiCell(row) : null}
            </View>
          </View>
        ))}
        {orphans.length > 0 ? (
          <View style={{ ...cellStyle, gap: 8 }}>
            <Text style={{ width: 46, color: c.foregroundMuted, fontFamily: MONO, fontSize: 11.5 }}>–</Text>
            <Text style={{ color: c.foregroundMuted, fontSize: 13.5 }}>No story</Text>
            {orphans.map((at) => <AcChip key={at} theme={theme} id={acId(at)} gap={null} orphan />)}
          </View>
        ) : null}
      </View>
    );
  }
  const head = (icon: IconName, title: string, width?: number) => (
    <View style={{ width, flex: width ? undefined : 1, flexDirection: "row", alignItems: "center", gap: 6, paddingBottom: 10 }}>
      <LineIcon name={icon} size={13} color={c.foregroundMuted} />
      <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta, fontWeight: "600" }}>{title}</Text>
    </View>
  );
  const arrow = (key: string) => (
    <View key={key} style={{ width: ARROW_W, alignItems: "center", justifyContent: "center", borderTopWidth: 1, borderTopColor: c.border }}>
      <LineIcon name="arrow-right" size={14} color={c.border} />
    </View>
  );
  const gapHead = <View style={{ width: ARROW_W }} />;
  return (
    <View>
      <View style={{ flexDirection: "row" }}>
        {head("user-round", "Story")}
        {gapHead}
        {head("square-check", "Proven by", COL.accept)}
        {gapHead}
        {head("code-xml", "Calls", COL.calls)}
        {gapHead}
        {head("panels-top-left", "Looks like", COL.ui)}
      </View>
      {rows.map((row) => (
        <View key={row.index} style={{ flexDirection: "row" }}>
          <View style={{ ...cellStyle, flex: 1, flexWrap: "nowrap", alignItems: "flex-start", gap: 6, paddingRight: 12 }}>{storyCell(row, 14)}</View>
          {arrow("a")}
          <View style={{ ...cellStyle, width: COL.accept }}>{acceptCell(row)}</View>
          {arrow("b")}
          <View style={{ ...cellStyle, width: COL.calls }}>{opsCell(row)}</View>
          {arrow("c")}
          <View style={{ ...cellStyle, width: COL.ui }}>{uiCell(row)}</View>
        </View>
      ))}
      {orphans.length > 0 ? (
        <View style={{ flexDirection: "row" }}>
          <View style={{ ...cellStyle, flex: 1, gap: 6 }}>
            <Text style={{ width: 46, color: c.foregroundMuted, fontFamily: MONO, fontSize: 11.5 }}>–</Text>
            <Text style={{ color: c.foregroundMuted, fontSize: 14 }}>No story</Text>
          </View>
          <View style={{ width: ARROW_W, borderTopWidth: 1, borderTopColor: c.border }} />
          <View style={{ ...cellStyle, width: COL.accept + COL.calls + COL.ui + ARROW_W * 2 }}>
            {orphans.map((at) => (
              <AcChip key={at} theme={theme} id={acId(at)} gap={null} orphan />
            ))}
          </View>
        </View>
      ) : null}
    </View>
  );
}

// ---------------------------------------------------------------------------------------------
// Acceptance
// ---------------------------------------------------------------------------------------------

function AcceptanceView({ theme, spec, linked, compact }: { theme: PluginTheme; spec: SpecEntry; linked: SpecLinked | null; compact: boolean }) {
  const c = theme.colors;
  const orphans = orphanAccept(spec);
  const ops = linked?.contract?.ops ?? [];
  if (spec.acceptance.length === 0) return <Empty theme={theme} icon="square-check">No acceptance criteria yet. Ask the spec agent to make them testable from the Refactor menu.</Empty>;
  return (
    <View>
      {spec.acceptance.map((text, at) => {
        const id = spec.acceptIds[at] || null;
        const covers = spec.acceptCovers[at] ?? [];
        const calls = id ? ops.filter((op) => op.uses.includes(id.toUpperCase())) : [];
        const proof = spec.acceptProof[at] ?? null;
        return (
          <View key={at} style={{ flexDirection: compact ? "column" : "row", gap: compact ? 6 : 14, paddingVertical: 11, borderTopWidth: at === 0 ? 0 : 1, borderTopColor: c.border }}>
            <View style={{ flexDirection: "row", gap: 12, flex: 1, minWidth: 0 }}>
              <Text style={{ width: 46, color: orphans.includes(at) ? c.statusWarning : c.foregroundMuted, fontFamily: MONO, fontSize: 11.5, fontWeight: "600", paddingTop: 2 }}>{id ?? `${at + 1}`}</Text>
              <Text style={{ flex: 1, color: c.foreground, fontSize: 14, lineHeight: 21 }}>{text}</Text>
            </View>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, alignItems: "center", width: compact ? undefined : 260, paddingLeft: compact ? 58 : 0 }}>
              {covers.length > 0 ? chips(theme, covers) : <IdChip theme={theme} id="covers nothing" tone="warn" />}
              {calls.map((op) => (
                <Text key={`${op.method} ${op.path}`} style={{ color: c.foregroundMuted, fontFamily: MONO, fontSize: 11 }}>
                  {op.method} {op.path}
                </Text>
              ))}
            </View>
            <Text numberOfLines={2} style={{ width: compact ? undefined : 150, paddingLeft: compact ? 58 : 0, color: proof ? c.foregroundMuted : c.statusWarning, fontSize: FONT.meta, textAlign: compact ? "left" : "right" }}>
              {proof ?? "How it is proven: not said"}
            </Text>
          </View>
        );
      })}
    </View>
  );
}

// ---------------------------------------------------------------------------------------------
// Contract
// ---------------------------------------------------------------------------------------------

const VIOLET = "#8b5cf6";

function methodColor(theme: PluginTheme, method: string): string {
  const c = theme.colors;
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") return c.accent;
  if (method === "POST") return c.statusSuccess;
  if (method === "DELETE") return c.statusDanger;
  return VIOLET;
}

/** The method as a tinted pill: the word itself says it, the hue only helps scanning. */
function MethodPill({ theme, method, small = false }: { theme: PluginTheme; method: string; small?: boolean }) {
  const color = methodColor(theme, method);
  return (
    <View style={{ width: small ? 46 : 56, height: small ? 20 : 22, borderRadius: 6, alignItems: "center", justifyContent: "center", backgroundColor: tint(color, 0.14) }}>
      <Text style={{ color, fontSize: small ? 10 : 11, fontWeight: "700", letterSpacing: 0.3 }}>{method}</Text>
    </View>
  );
}

function ChangeTag({ theme, change }: { theme: PluginTheme; change: "new" | "changed" }) {
  const c = theme.colors;
  const color = change === "new" ? c.statusSuccess : c.foregroundMuted;
  return (
    <View style={{ height: 18, paddingHorizontal: 6, borderRadius: 5, borderWidth: 1, borderColor: change === "new" ? tint(c.statusSuccess, 0.6) : c.border, justifyContent: "center" }}>
      <Text style={{ color, fontSize: 10.5, fontWeight: "700" }}>{change}</Text>
    </View>
  );
}

/** The path, its group muted and its parameters marked. */
function CallPath({ theme, path, group, compact }: { theme: PluginTheme; path: string; group: string; compact: boolean }) {
  const c = theme.colors;
  const rest = group && path.startsWith(group) && path.length > group.length ? path.slice(group.length) : path;
  return (
    <Text numberOfLines={1} style={{ flexShrink: 1, fontFamily: MONO, fontSize: compact ? 12.5 : 13.5, fontWeight: "600", color: c.foreground }}>
      {rest !== path ? <Text style={{ color: c.foregroundMuted, fontWeight: "500" }}>{group}</Text> : null}
      {pathParts(rest).map((part, at) => (
        <Text key={at} style={part.param ? { color: VIOLET } : undefined}>
          {part.text}
        </Text>
      ))}
    </Text>
  );
}

/** FR chips first (strong), then AC and UI. */
function TraceChips({ theme, uses }: { theme: PluginTheme; uses: readonly string[] }) {
  if (uses.length === 0) return <IdChip theme={theme} id="no trace" tone="warn" />;
  const order = (id: string) => ["FR", "US", "AC", "UI"].indexOf(id.split("-")[0] ?? "");
  return (
    <>
      {[...uses].sort((a, b) => order(a) - order(b)).map((id) => (
        <IdChip key={id} theme={theme} id={id} tone={id.startsWith("FR-") ? "strong" : "plain"} />
      ))}
    </>
  );
}

/**
 * Something that opens `path` at `line` in Paseo when pressed, where the client can; otherwise it
 * just shows its children.
 */
function FileTouch({ open, path, line, label, children, style }: { open: FileOpen; path: string; line?: number | null; label: string; children: (hovered: boolean) => ReactNode; style?: object }) {
  if (open.workspaceId && open.openWorkspace && typeof useWorkspaceLayout === "function") {
    return <FileTouchLive workspaceId={open.workspaceId} openWorkspace={open.openWorkspace} path={path} line={line} label={label} style={style}>{children}</FileTouchLive>;
  }
  return <View style={style}>{children(false)}</View>;
}

function FileTouchLive({ workspaceId, openWorkspace, path, line, label, children, style }: { workspaceId: string; openWorkspace: (workspaceId: string) => void; path: string; line?: number | null; label: string; children: (hovered: boolean) => ReactNode; style?: object }) {
  const layout = useWorkspaceLayout(workspaceId);
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={label}
      style={style}
      onPress={() => {
        try {
          layout.open({ panelId: "paseo/file", params: line ? { path, lineStart: line } : { path } });
          openWorkspace(workspaceId);
        } catch {
          // The workspace isn't loaded on this client yet.
        }
      }}
    >
      {({ hovered }: { pressed: boolean; hovered?: boolean }) => children(Boolean(hovered))}
    </Pressable>
  );
}

function statusColor(theme: PluginTheme, status: number): string {
  const c = theme.colors;
  if (status >= 500) return c.statusDanger;
  if (status >= 400) return c.statusWarning;
  if (status >= 200 && status < 300) return c.statusSuccess;
  return c.foregroundMuted;
}

/** The details under an opened call: auth, request, response, errors and the stories it serves. */
function CallDetail({ theme, spec, op, path, open, compact }: { theme: PluginTheme; spec: SpecEntry; op: ContractOp; path: string; open: FileOpen; compact: boolean }) {
  const c = theme.colors;
  const stories = callStories(spec, op.uses);
  const frs = op.uses.filter((id) => id.startsWith("FR-"));
  const row = (label: string, body: ReactNode) => (
    <View style={{ flexDirection: compact ? "column" : "row", gap: compact ? 4 : 14 }}>
      <Text style={{ width: compact ? undefined : 96, color: c.foregroundMuted, fontSize: FONT.meta, fontWeight: "600", paddingTop: 2 }}>{label}</Text>
      <View style={{ flex: compact ? undefined : 1, minWidth: 0 }}>{body}</View>
    </View>
  );
  const prose = (text: string) => <Text style={{ color: c.foregroundMuted, fontSize: FONT.body, lineHeight: 20 }}>{text}</Text>;
  const detail = op.detail;
  const request = detail?.request ? requestParts(detail.request) : null;
  return (
    <View style={{ gap: 10, marginTop: 10, paddingTop: 12, borderTopWidth: 1, borderTopColor: c.border, marginLeft: compact ? 0 : 70 }}>
      {detail?.auth ? row("Auth", prose(sentence(detail.auth))) : null}
      {request
        ? row(
            "Request",
            <View style={{ gap: 6 }}>
              {request.shape ? <Text style={{ alignSelf: "flex-start", maxWidth: "100%", color: c.foreground, fontFamily: MONO, fontSize: 12, lineHeight: 19, paddingHorizontal: 9, paddingVertical: 4, borderRadius: 6, backgroundColor: c.surface2 }}>{request.shape}</Text> : null}
              {request.rest ? prose(request.rest) : null}
            </View>,
          )
        : null}
      {detail?.response ? row("Response", prose(detail.response)) : null}
      {detail && detail.errors.length > 0
        ? row(
            "Errors",
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              {detail.errors.map((error) => (
                <View key={error.status} style={{ flexDirection: "row", alignItems: "center", gap: 6, height: 24, paddingHorizontal: 8, borderRadius: 6, borderWidth: 1, borderColor: c.border }}>
                  <Text style={{ color: statusColor(theme, error.status), fontFamily: MONO, fontSize: 12, fontWeight: "700" }}>{error.status}</Text>
                  {error.label ? <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta }}>{error.label}</Text> : null}
                </View>
              ))}
            </View>,
          )
        : null}
      {stories.length > 0
        ? row(
            "Stories",
            <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 5 }}>
              {stories.map((id) => (
                <IdChip key={id} theme={theme} id={id} />
              ))}
              {frs.length > 0 ? <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta }}> through {frs.join(", ")}</Text> : null}
            </View>,
          )
        : null}
      {row(
        "",
        <FileTouch open={open} path={path} line={op.line} label={`Open ${path} at line ${op.line} in Paseo`} style={{ alignSelf: "flex-start" }}>
          {(hovered) => (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, height: 26, paddingHorizontal: 6, marginLeft: -6, borderRadius: 6, backgroundColor: hovered ? tint(c.foreground, 0.06) : "transparent" }}>
              <LineIcon name="external-link" size={13} color={c.foregroundMuted} />
              <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta, fontWeight: "600" }}>Open at line {op.line}</Text>
            </View>
          )}
        </FileTouch>,
      )}
    </View>
  );
}

function CallRow({ theme, spec, op, group, path, open, compact, expanded, onToggle }: { theme: PluginTheme; spec: SpecEntry; op: ContractOp; group: string; path: string; open: FileOpen; compact: boolean; expanded: boolean; onToggle: () => void }) {
  const c = theme.colors;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded }}
      accessibilityLabel={`${op.method} ${op.path}${op.summary ? `, ${op.summary}` : ""}`}
      onPress={onToggle}
      style={({ hovered }: Hover) => ({
        paddingVertical: compact ? 12 : 11,
        paddingHorizontal: compact ? 2 : 12,
        borderRadius: compact ? 0 : 10,
        borderWidth: compact ? 0 : 1,
        borderBottomWidth: compact ? 1 : 1,
        borderColor: compact ? "transparent" : expanded || hovered ? c.border : "transparent",
        borderBottomColor: compact ? c.border : expanded || hovered ? c.border : "transparent",
        backgroundColor: compact ? "transparent" : expanded || hovered ? tint(c.foreground, 0.025) : "transparent",
      })}
    >
      {compact ? (
        <View style={{ gap: 6 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <MethodPill theme={theme} method={op.method} small />
            <CallPath theme={theme} path={op.path} group="" compact />
            {op.change ? <ChangeTag theme={theme} change={op.change} /> : null}
          </View>
          {op.summary ? <Text style={{ color: c.foregroundMuted, fontSize: 12.5, lineHeight: 18 }}>{sentence(op.summary)}</Text> : null}
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 5 }}>
            <TraceChips theme={theme} uses={op.uses} />
          </View>
        </View>
      ) : (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
          <MethodPill theme={theme} method={op.method} />
          <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8, minWidth: 0 }}>
              <CallPath theme={theme} path={op.path} group={group} compact={false} />
              {op.change ? <ChangeTag theme={theme} change={op.change} /> : null}
            </View>
            {op.summary ? (
              <Text numberOfLines={expanded ? undefined : 1} style={{ color: c.foregroundMuted, fontSize: FONT.body }}>
                {sentence(op.summary)}
              </Text>
            ) : null}
          </View>
          <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: 5, maxWidth: 320 }}>
            <TraceChips theme={theme} uses={op.uses} />
          </View>
          <LineIcon name={expanded ? "chevron-down" : "chevron-right"} size={15} color={c.foregroundMuted} />
        </View>
      )}
      {expanded ? <CallDetail theme={theme} spec={spec} op={op} path={path} open={open} compact={compact} /> : null}
    </Pressable>
  );
}

/** FR filter: each rule with its call count; a rule no call names is dashed. */
function RuleFilter({ theme, rules, value, onChange }: { theme: PluginTheme; rules: { id: string; calls: number }[]; value: string | null; onChange: (id: string | null) => void }) {
  const c = theme.colors;
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
      <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta, fontWeight: "600", marginRight: 2 }}>Rules</Text>
      {rules.map((rule) => {
        const on = value === rule.id;
        return (
          <Pressable
            key={rule.id}
            accessibilityRole="button"
            accessibilityState={{ selected: on, disabled: rule.calls === 0 }}
            accessibilityLabel={`${rule.id}, ${rule.calls === 1 ? "1 call" : `${rule.calls} calls`}${on ? ", showing only these" : ""}`}
            disabled={rule.calls === 0}
            onPress={() => onChange(on ? null : rule.id)}
            style={({ hovered }: Hover) => ({ flexDirection: "row", alignItems: "center", gap: 6, height: 26, paddingHorizontal: 9, borderRadius: 13, borderWidth: 1, borderStyle: rule.calls === 0 ? "dashed" : "solid", borderColor: on ? c.foreground : c.border, backgroundColor: on || hovered ? tint(c.foreground, 0.06) : "transparent" })}
          >
            <Text style={{ color: rule.calls === 0 ? c.foregroundMuted : c.foreground, fontFamily: MONO, fontSize: 11.5, fontWeight: "600" }}>{rule.id}</Text>
            {rule.calls > 0 ? (
              <View style={{ minWidth: 17, height: 17, paddingHorizontal: 4, borderRadius: 9, alignItems: "center", justifyContent: "center", backgroundColor: c.surface2 }}>
                <Text style={{ color: c.foregroundMuted, fontSize: 10.5, fontWeight: "600", fontVariant: ["tabular-nums"] }}>{rule.calls}</Text>
              </View>
            ) : null}
          </Pressable>
        );
      })}
      {value ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Show every call" onPress={() => onChange(null)} style={{ height: 26, paddingHorizontal: 6, justifyContent: "center" }}>
          <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta, fontWeight: "600" }}>Show all</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/** "In the file": the contract's outline, plain rows that open the file at that heading. */
function ContractOutline({ theme, rows, path, open }: { theme: PluginTheme; rows: OutlineRow[]; path: string; open: FileOpen }) {
  const c = theme.colors;
  return (
    <View>
      <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta, fontWeight: "600", marginBottom: 8 }}>In the file</Text>
      {rows.map((row) => (
        <FileTouch key={`${row.line}`} open={open} path={path} line={row.line} label={`Open ${row.title} in Paseo`}>
          {(hovered) => (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 30, paddingLeft: row.sub ? 24 : 10, paddingRight: 8, borderLeftWidth: 2, borderLeftColor: c.border, backgroundColor: hovered ? tint(c.foreground, 0.05) : "transparent" }}>
              <Text numberOfLines={1} style={{ flex: 1, color: row.sub ? c.foregroundMuted : c.foreground, fontFamily: row.sub ? MONO : undefined, fontSize: row.sub ? 12 : 13 }}>
                {row.title}
              </Text>
              {row.tag ? <ChangeTag theme={theme} change={row.tag} /> : null}
              {row.calls > 0 ? <Text style={{ color: c.foregroundMuted, fontSize: 11.5 }}>{row.calls === 1 ? "1 call" : `${row.calls} calls`}</Text> : null}
            </View>
          )}
        </FileTouch>
      ))}
    </View>
  );
}

function ContractView({ theme, spec, linked, open, compact }: { theme: PluginTheme; spec: SpecEntry; linked: SpecLinked | null; open: FileOpen; compact: boolean }) {
  const c = theme.colors;
  const ask = useRpc(specAsk);
  const { busy, run } = useAction();
  const [rule, setRule] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [outlineOpen, setOutlineOpen] = useState(false);
  const contract = linked?.contract ?? null;
  if (!spec.meta.contract) return <Empty theme={theme} icon="code-xml">No contract linked. Add contract: path/to/file to the spec's front matter to see its calls here.</Empty>;
  if (!linked) return <Empty theme={theme} icon="code-xml">Reading {spec.meta.contract}…</Empty>;
  if (!contract?.exists) return <Empty theme={theme} icon="code-xml">{contract?.error ?? `${spec.meta.contract} is not in the project.`}</Empty>;
  const changed = contractChanged(linked);
  const rules = ruleCounts(spec, contract.ops);
  const showRules = rules.some((entry) => entry.calls > 0);
  const shown = rule ? contract.ops.filter((op) => op.uses.includes(rule)) : contract.ops;
  const groups = callGroups(shown);
  const outline = contractOutline(contract.sections, contract.ops);
  const keyOf = (op: ContractOp) => `${op.method} ${op.path} ${op.line}`;
  const approved = (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
      <LineIcon name={contract.approvedOn ? "check" : "circle"} size={13} color={c.foregroundMuted} />
      <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta }}>{contract.approvedOn ? `approved ${contract.approvedOn}` : "spec not approved yet"}</Text>
      {contract.compared && !changed && (contract.edits > 0 || contract.uncommitted) ? (
        <Text accessibilityLabel={`${contract.edits} edits since approval; calls, tables and error codes unchanged`} style={{ color: c.foregroundMuted, fontSize: FONT.meta }}>
          · {contract.edits > 0 ? (contract.edits === 1 ? "1 edit since" : `${contract.edits} edits since`) : "edited"}, same calls
        </Text>
      ) : null}
    </View>
  );
  const rail = outline.length > 0 ? <ContractOutline theme={theme} rows={outline} path={contract.path} open={open} /> : null;
  return (
    <View style={{ flexDirection: compact ? "column" : "row", gap: compact ? 12 : 44, alignItems: "flex-start" }}>
      <View style={{ flex: compact ? undefined : 1, alignSelf: "stretch", minWidth: 0, gap: 10 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 36 }}>
          <LineIcon name="code-xml" size={15} color={c.foregroundMuted} />
          <Text selectable numberOfLines={1} style={{ flexShrink: 1, color: c.foreground, fontFamily: MONO, fontSize: 12.5 }}>
            {compact ? contract.path.split("/").pop() : contract.path}
          </Text>
          {compact ? null : approved}
          <View style={{ flex: 1 }} />
          <FileTouch open={open} path={contract.path} label={`Open ${contract.path} in Paseo`}>
            {(hovered) => (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6, height: 30, paddingHorizontal: 10, borderRadius: 8, borderWidth: 1, borderColor: c.border, backgroundColor: hovered ? tint(c.foreground, 0.05) : "transparent" }}>
                <LineIcon name="external-link" size={13} color={c.foregroundMuted} />
                <Text style={{ color: c.foreground, fontSize: FONT.meta, fontWeight: "600" }}>Open</Text>
              </View>
            )}
          </FileTouch>
        </View>
        {compact ? approved : null}
        {changed ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10, padding: 12, borderRadius: 10, backgroundColor: tint(c.statusWarning, 0.1), flexWrap: "wrap" }}>
            <LineIcon name="triangle-alert" size={15} color={c.statusWarning} />
            <Text style={{ color: c.foreground, fontSize: FONT.body, fontWeight: "700" }}>Changed after approval</Text>
            <Text numberOfLines={compact ? 2 : 1} style={{ flex: 1, minWidth: 160, color: c.foregroundMuted, fontSize: FONT.body }}>
              {contract.compared
                ? `${contract.changes.slice(0, 3).join(" · ")}${contract.changes.length > 3 ? ` · ${contract.changes.length - 3} more` : ""}`
                : [contract.commits.length > 0 ? `${contract.commits.length === 1 ? "1 commit" : `${contract.commits.length} commits`} · last ${contract.commits[0]?.date} · ${contract.commits[0]?.subject}` : null, contract.uncommitted ? "uncommitted edits" : null].filter(Boolean).join(" · ")}
            </Text>
            <TextButton
              theme={theme}
              icon="repeat"
              label="Update spec to match"
              disabled={busy !== null}
              onPress={() => void run("contract", async () => {
                const result = await ask({ key: spec.key, ask: "contract" });
                return result.ok ? { ok: true, message: "Asked the spec agent. Its proposal shows beside the spec, not saved until you accept." } : result;
              })}
            />
          </View>
        ) : null}
        {showRules ? <RuleFilter theme={theme} rules={rules} value={rule} onChange={setRule} /> : null}
        {contract.ops.length === 0 ? (
          <Empty theme={theme} icon="code-xml">No calls found. Mission Control reads OpenAPI paths, headings like ### POST /labels, or lines that name POST /labels.</Empty>
        ) : (
          <View>
            {groups.map((entry) => (
              <View key={entry.group || "all"}>
                {entry.group ? (
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingTop: 12, paddingBottom: 4 }}>
                    <Text style={{ color: c.foregroundMuted, fontFamily: MONO, fontSize: 12 }}>{entry.group}</Text>
                    <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta }}>· {entry.ops.length}</Text>
                  </View>
                ) : null}
                {entry.ops.map((op) => (
                  <CallRow key={keyOf(op)} theme={theme} spec={spec} op={op} group={entry.group} path={contract.path} open={open} compact={compact} expanded={expanded === keyOf(op)} onToggle={() => setExpanded((now) => (now === keyOf(op) ? null : keyOf(op)))} />
                ))}
              </View>
            ))}
          </View>
        )}
      </View>
      {rail && !compact ? <View style={{ width: 270 }}>{rail}</View> : null}
      {rail && compact ? (
        <View style={{ alignSelf: "stretch" }}>
          <Pressable accessibilityRole="button" accessibilityState={{ expanded: outlineOpen }} onPress={() => setOutlineOpen((now) => !now)} style={{ flexDirection: "row", alignItems: "center", gap: 8, height: 36, paddingHorizontal: 10, borderRadius: 8, borderWidth: 1, borderColor: c.border, alignSelf: "flex-start" }}>
            <LineIcon name="list" size={14} color={c.foregroundMuted} />
            <Text style={{ color: c.foreground, fontSize: FONT.body, fontWeight: "600" }}>In the file</Text>
            <LineIcon name={outlineOpen ? "chevron-down" : "chevron-right"} size={14} color={c.foregroundMuted} />
          </Pressable>
          {outlineOpen ? <View style={{ marginTop: 10 }}>{rail}</View> : null}
        </View>
      ) : null}
    </View>
  );
}

// ---------------------------------------------------------------------------------------------
// Design
// ---------------------------------------------------------------------------------------------

/** The ids a UI block names (US/FR/AC), for the chips under a mockup. */
function servesOf(spec: SpecEntry, id: string | null): string[] {
  const block = spec.surfaces.find((entry) => entry.id.toUpperCase() === (id ?? "").toUpperCase()) ?? null;
  const text = `${block?.title ?? ""} ${block?.text ?? ""}`;
  return [...new Set((text.match(/\b(?:US|FR|AC)-\d+\b/g) ?? []).map((entry) => entry.toUpperCase()))].slice(0, 4);
}

const surfaceTitle = (spec: SpecEntry, id: string | null) => spec.surfaces.find((entry) => entry.id.toUpperCase() === (id ?? "").toUpperCase())?.title ?? null;

const uiOrder = (a: DesignFrame, b: DesignFrame) => (a.ui ?? "UI-999").localeCompare(b.ui ?? "UI-999", undefined, { numeric: true });

/** The mockups the viewer pages through, in the gallery's order: files that exist, by UI block. */
export function viewerItems(spec: SpecEntry, linked: SpecLinked | null): ViewerItem[] {
  return [...(linked?.design ?? [])]
    .filter((frame) => frame.exists)
    .sort(uiOrder)
    .map((frame) => {
      const block = spec.surfaces.find((entry) => entry.id.toUpperCase() === (frame.ui ?? "").toUpperCase()) ?? null;
      const base = frame.name.replace(/\.[^.]+$/, "");
      // Two mockups of one block: tell them apart by the file name without its "ui-02-" prefix.
      const variant = base.replace(/^(?:spec-?\d+[-_])?ui[-_]?\d+[-_]?/i, "").replace(/[-_]+/g, " ").trim() || base;
      const shared = Boolean(frame.ui) && (linked?.design ?? []).filter((other) => other.ui === frame.ui && other.exists).length > 1;
      const plain = !shared || block?.title.toLowerCase().includes(variant.toLowerCase());
      return { frame, title: block ? (plain ? block.title : `${block.title} · ${variant}`) : base, text: block?.text ?? null, serves: servesOf(spec, frame.ui) };
    });
}

type ViewerProps = Omit<Parameters<typeof DesignViewer>[0], "openFile">;

function ViewerWithOpen({ workspaceId, openWorkspace, ...props }: ViewerProps & { workspaceId: string; openWorkspace: (workspaceId: string) => void }) {
  const layout = useWorkspaceLayout(workspaceId);
  return (
    <DesignViewer
      {...props}
      openFile={(path) => {
        try {
          layout.open({ panelId: "paseo/file", params: { path } });
          openWorkspace(workspaceId);
        } catch {
          // The workspace isn't loaded on this client yet.
        }
      }}
    />
  );
}

/** The design viewer, with "Open file" where this client can open files in Paseo. */
export function SpecDesignViewer({ open, ...props }: ViewerProps & { open: FileOpen }) {
  if (open.workspaceId && open.openWorkspace && typeof useWorkspaceLayout === "function") return <ViewerWithOpen {...props} workspaceId={open.workspaceId} openWorkspace={open.openWorkspace} />;
  return <DesignViewer {...props} openFile={null} />;
}

/** The Design tab: one card per mockup, then the UI blocks still to draw. A card opens the viewer. */
function DesignView({ theme, spec, linked, compact, onPreview }: { theme: PluginTheme; spec: SpecEntry; linked: SpecLinked | null; compact: boolean; onPreview: (path: string) => void }) {
  const c = theme.colors;
  const frames = [...(linked?.design ?? [])].sort(uiOrder);
  const drawnIds = new Set(frames.filter((frame) => frame.ui && frame.exists).map((frame) => (frame.ui as string).toUpperCase()));
  const undrawn = spec.surfaces.filter((surface) => !drawnIds.has(surface.id.toUpperCase()));
  const items = viewerItems(spec, linked);
  const [width, setWidth] = useState(0);
  if (frames.length === 0 && spec.surfaces.length === 0) return <Empty theme={theme} icon="panels-top-left">No design linked. Add files to design: in the front matter, or link a mockup in a UI block, to see it here.</Empty>;
  const columns = compact || width < 560 ? 1 : width < 980 ? 2 : 3;
  const gap = 20;
  const cardWidth = width > 0 ? Math.floor((width - gap * (columns - 1)) / columns) : 0;
  const caption = (ui: string | null, title: string, right: ReactNode) => (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      {ui ? <Text style={{ color: c.foregroundMuted, fontFamily: MONO, fontSize: 11.5, fontWeight: "600" }}>{ui}</Text> : null}
      <Text numberOfLines={1} style={{ flex: 1, color: c.foreground, fontSize: FONT.body + 0.5, fontWeight: "650" as never }}>{title}</Text>
      {right}
    </View>
  );
  const drawnCount = frames.filter((frame) => frame.exists).length;
  return (
    <View style={{ gap: 16 }} onLayout={(event) => setWidth(Math.floor(event.nativeEvent.layout.width))}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, height: 28, paddingHorizontal: 10, borderRadius: 14, borderWidth: 1, borderColor: c.border }}>
          <StateMark theme={theme} state={spec.meta.designApproved ? "ok" : "none"} size={13} />
          <Text style={{ color: c.foreground, fontSize: FONT.meta, fontWeight: "600" }}>{spec.meta.designApproved ? `Design approved ${spec.meta.designApproved}` : "Design not approved"}</Text>
        </View>
        <View style={{ flex: 1 }} />
        <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta }}>
          {drawnCount === 1 ? "1 mockup" : `${drawnCount} mockups`}
          {undrawn.length > 0 ? ` · ${undrawn.length} to draw` : ""}
        </Text>
      </View>
      {cardWidth > 0 ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap }}>
          {frames.map((frame) => {
            const item = items.find((entry) => entry.frame.path === frame.path);
            return (
              <View key={frame.path} style={{ width: cardWidth, gap: 9 }}>
                <DesignTile theme={theme} spec={spec} frame={frame} onOpen={() => onPreview(frame.path)} />
                {caption(
                  frame.ui,
                  surfaceTitle(spec, frame.ui) ?? item?.title ?? frame.name,
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 1, maxWidth: "50%" }}>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 4, height: 20, paddingHorizontal: 6, borderRadius: 5, backgroundColor: c.surface2 }}>
                      <LineIcon name={frame.kind === "html" ? "code-xml" : "image"} size={10} color={c.foregroundMuted} />
                      <Text style={{ color: c.foregroundMuted, fontSize: 10.5, fontWeight: "700" }}>{kindWord(frame)}</Text>
                    </View>
                    <Text numberOfLines={1} style={{ flexShrink: 1, color: c.foregroundMuted, fontSize: FONT.meta }}>{frame.name}</Text>
                  </View>,
                )}
                <View style={{ flexDirection: "row", gap: 5, flexWrap: "wrap" }}>{chips(theme, servesOf(spec, frame.ui))}</View>
              </View>
            );
          })}
          {undrawn.map((block) => (
            <View key={block.id} style={{ width: cardWidth, gap: 9 }}>
              <View style={{ aspectRatio: 1.6, borderRadius: 12, borderWidth: 1.5, borderStyle: "dashed", borderColor: c.border, alignItems: "center", justifyContent: "center", gap: 6 }}>
                <LineIcon name="panels-top-left" size={18} color={c.foregroundMuted} />
                <Text style={{ color: c.foregroundMuted, fontSize: FONT.body }}>{block.mockup ? "Mockup not linked" : "No mockup yet"}</Text>
              </View>
              {caption(
                block.id,
                block.title,
                <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                  <LineIcon name="triangle-alert" size={12} color={c.statusWarning} />
                  <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta }}>{block.mockup ? "link it" : "to draw"}</Text>
                </View>,
              )}
              <View style={{ flexDirection: "row", gap: 5, flexWrap: "wrap" }}>{chips(theme, servesOf(spec, block.id))}</View>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

// ---------------------------------------------------------------------------------------------
// Known gaps
// ---------------------------------------------------------------------------------------------

const DECIDE_ORDER: GapDecision[] = ["later", "owner", "accepted"];
const DECIDE_WORD: Record<GapDecision, string> = { later: "Fix later", owner: "Owner decides", accepted: "Accept" };

/** A gap as a plain row: its mark, what the spec says against what the code does, and a 3-way switch. */
function GapRow({ theme, spec, gap, linked, open, compact, onWrote }: { theme: PluginTheme; spec: SpecEntry; gap: SpecGap; linked: SpecLinked; open: FileOpen; compact: boolean; onWrote: () => void }) {
  const c = theme.colors;
  const decide = useRpc(specGapDecide);
  const { busy, run } = useAction();
  const side = (icon: IconName, title: string, extra: ReactNode, text: string | null) => (
    <View style={{ flex: compact ? undefined : 1, minWidth: 0, gap: 4 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
        <LineIcon name={icon} size={12} color={c.foregroundMuted} />
        <Text style={{ color: c.foregroundMuted, fontSize: 11.5, fontWeight: "600" }}>{title}</Text>
        {extra}
      </View>
      <Text style={{ color: text ? c.foreground : c.foregroundMuted, fontSize: 13.5, lineHeight: 20 }}>{text ?? "Not written"}</Text>
    </View>
  );
  const current = gap.decision ?? "owner";
  const segments = (
    <View accessibilityRole="radiogroup" style={{ flexDirection: "row", gap: 2, padding: 3, borderRadius: 10, backgroundColor: c.surface2, alignSelf: compact ? "flex-start" : "center" }}>
      {DECIDE_ORDER.map((decision) => {
        const on = decision === current;
        return (
          <Pressable
            key={decision}
            accessibilityRole="radio"
            accessibilityState={{ checked: on, disabled: busy !== null }}
            accessibilityLabel={DECIDE_WORD[decision]}
            disabled={on || busy !== null}
            onPress={() => void run(decision, () => decide({ key: spec.key, at: gap.at, heading: gap.heading, decision, editedAt: linked.gapsEditedAt })).then((ok) => ok && onWrote())}
            style={({ hovered }: { pressed: boolean; hovered?: boolean }) => ({ flexDirection: "row", alignItems: "center", gap: 5, height: 28, paddingHorizontal: 10, borderRadius: 8, backgroundColor: on ? c.surface0 : hovered ? tint(c.foreground, 0.05) : "transparent", shadowColor: "#000", shadowOpacity: on ? 0.08 : 0, shadowRadius: 2, shadowOffset: { width: 0, height: 1 } })}
          >
            {on ? <LineIcon name="check" size={12} color={c.foreground} /> : null}
            <Text style={{ color: on ? c.foreground : c.foregroundMuted, fontSize: FONT.meta, fontWeight: "600" }}>{DECIDE_WORD[decision]}</Text>
          </Pressable>
        );
      })}
    </View>
  );
  return (
    <View style={{ flexDirection: "row", gap: 14, paddingVertical: 18, borderTopWidth: 1, borderTopColor: c.border }}>
      <View style={{ paddingTop: 2 }}>
        <DecisionMark theme={theme} decision={gap.decision} />
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 10 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          {gap.ref ? <Text style={{ color: c.foregroundMuted, fontFamily: MONO, fontSize: 11.5, fontWeight: "600" }}>{gap.ref}</Text> : null}
          <Text style={{ flexShrink: 1, color: c.foreground, fontSize: 14.5, fontWeight: "650" as never }}>{gap.title}</Text>
        </View>
        <View style={{ flexDirection: compact ? "column" : "row", gap: compact ? 10 : 16, alignItems: compact ? "stretch" : "flex-start" }}>
          {side("file-text", "Spec says", null, gap.says)}
          {compact ? null : <Text style={{ color: c.foregroundMuted, fontSize: 17, paddingTop: 14 }}>≠</Text>}
          <View style={{ flex: compact ? undefined : 1, minWidth: 0, gap: 6 }}>
            {side("code-xml", "Code does", gap.file ? <FileLink theme={theme} open={open} path={gap.file} line={gap.line} /> : null, gap.does)}
            {gap.foundBy ? <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta }}>{gap.foundBy}</Text> : null}
          </View>
          {compact ? null : segments}
        </View>
        {compact ? segments : null}
      </View>
    </View>
  );
}

function GapsView({ theme, spec, linked, open, compact, onWrote }: { theme: PluginTheme; spec: SpecEntry; linked: SpecLinked | null; open: FileOpen; compact: boolean; onWrote: () => void }) {
  if (!linked) return <Empty theme={theme} icon="triangle-alert">Reading docs/KNOWN-GAPS.md…</Empty>;
  if (linked.gaps.length === 0) {
    return (
      <Empty theme={theme} icon="triangle-alert">
        {linked.gapsExists ? `No known gaps for ${spec.meta.specId ?? spec.id} in ${linked.gapsFile}.` : `No ${linked.gapsFile} yet. Gaps written there as "### ${spec.meta.specId ?? spec.id} AC-03: title" show here.`}
      </Empty>
    );
  }
  const order = (gap: SpecGap) => (gap.decision === "owner" || gap.decision === null ? 0 : gap.decision === "later" ? 1 : 2);
  return (
    <View>
      {[...linked.gaps].sort((a, b) => order(a) - order(b)).map((gap) => (
        <GapRow key={`${gap.at}${gap.heading}`} theme={theme} spec={spec} gap={gap} linked={linked} open={open} compact={compact} onWrote={onWrote} />
      ))}
    </View>
  );
}

// ---------------------------------------------------------------------------------------------
// Changelog
// ---------------------------------------------------------------------------------------------

function ChangelogView({ theme, spec, linked }: { theme: PluginTheme; spec: SpecEntry; linked: SpecLinked | null }) {
  const c = theme.colors;
  if (!linked) return <Empty theme={theme} icon="history">Reading docs/CHANGELOG.md…</Empty>;
  if (linked.changelog.length === 0) {
    return <Empty theme={theme} icon="history">{linked.changelogExists ? `No entries for ${spec.meta.specId ?? spec.id} in ${linked.changelogFile} yet.` : `No ${linked.changelogFile} yet.`} Accepting a spec agent change adds one.</Empty>;
  }
  const own = (spec.meta.specId ?? spec.id).toUpperCase();
  return (
    <View>
      {linked.changelog.map((entry, index) => (
        <View key={`${entry.date}${index}`} style={{ flexDirection: "row", gap: 14 }}>
          <View style={{ width: 16, alignItems: "center" }}>
            <View style={{ width: 2, height: 14, backgroundColor: index === 0 ? "transparent" : c.border }} />
            <View style={{ width: 12, height: 12, borderRadius: 6, borderWidth: 2, borderColor: index === 0 ? c.foreground : c.border, backgroundColor: index === 0 ? c.foreground : c.surface0 }} />
            <View style={{ flex: 1, width: 2, backgroundColor: index === linked.changelog.length - 1 ? "transparent" : c.border }} />
          </View>
          <View style={{ flex: 1, gap: 6, paddingTop: 10, paddingBottom: 14 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <Text style={{ color: c.foreground, fontSize: FONT.body, fontWeight: "700", fontVariant: ["tabular-nums"] }}>{entry.date}</Text>
              <Text style={{ flex: 1, minWidth: 160, color: c.foreground, fontSize: 14, fontWeight: "600" }}>{entry.summary}</Text>
              {entry.specs.filter((id) => id !== own).map((id) => <IdChip key={id} theme={theme} id={id} />)}
            </View>
            {entry.affected.length > 0 ? <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 5 }}>{chips(theme, entry.affected.map((id) => id.replace(new RegExp(`^${own}\\s+`, "i"), "")))}</View> : null}
            {entry.before || entry.after ? (
              <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
                {entry.before ? <Text style={{ color: c.foregroundMuted, fontSize: FONT.body, textDecorationLine: "line-through" }}>{entry.before}</Text> : null}
                <LineIcon name="arrow-right" size={13} color={c.foregroundMuted} />
                <Text style={{ color: c.foreground, fontSize: FONT.body, fontWeight: "600" }}>{entry.after ?? "–"}</Text>
              </View>
            ) : null}
            <View style={{ flexDirection: "row", gap: 10, flexWrap: "wrap" }}>
              {entry.why ? <Text style={{ flex: 1, minWidth: 160, color: c.foregroundMuted, fontSize: FONT.body, lineHeight: 19 }}>{entry.why}</Text> : <View style={{ flex: 1 }} />}
              {entry.decidedBy ? <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta }}>{entry.decidedBy}</Text> : null}
            </View>
          </View>
        </View>
      ))}
    </View>
  );
}

/** One part's view, scrolled, under the tabs. The tab names it; a quiet line says what it holds. */
export function PartView({ theme, spec, part, linked, error, open, compact, narrow, pad, onWrote, onPreview }: { theme: PluginTheme; spec: SpecEntry; part: Exclude<Part, "doc">; linked: SpecLinked | null; error: string | null; open: FileOpen; compact: boolean; narrow: boolean; pad: number; onWrote: () => void; onPreview: (path: string) => void }) {
  const c = theme.colors;
  let body: ReactNode;
  let caption: string | null = null;
  let file: string | null = null;
  if (part === "stories") {
    body = <TraceView theme={theme} spec={spec} linked={linked} compact={compact} narrow={narrow} />;
  } else if (part === "acceptance") {
    body = <AcceptanceView theme={theme} spec={spec} linked={linked} compact={compact} />;
  } else if (part === "contract") {
    body = <ContractView theme={theme} spec={spec} linked={linked} open={open} compact={compact} />;
  } else if (part === "design") {
    body = <DesignView theme={theme} spec={spec} linked={linked} compact={compact} onPreview={onPreview} />;
  } else if (part === "gaps") {
    caption = "Where the code and the spec disagree";
    file = linked?.gapsFile ?? null;
    body = <GapsView theme={theme} spec={spec} linked={linked} open={open} compact={compact} onWrote={onWrote} />;
  } else {
    caption = "What changed in the spec, newest first";
    file = linked?.changelogFile ?? null;
    body = <ChangelogView theme={theme} spec={spec} linked={linked} />;
  }
  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: pad, paddingTop: 20, paddingBottom: 72, gap: 10 }}>
      {caption || file ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          {caption ? <Text style={{ flex: 1, color: c.foregroundMuted, fontSize: FONT.body }}>{caption}</Text> : <View style={{ flex: 1 }} />}
          {file ? <FileLink theme={theme} open={open} path={file} /> : null}
        </View>
      ) : null}
      {error ? <Text style={{ color: c.statusDanger, fontSize: FONT.body }}>{error}</Text> : null}
      {body}
    </ScrollView>
  );
}
