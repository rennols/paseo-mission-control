/**
 * The spec page's parts: a strip of six tiles under the title (Stories, Acceptance, Contract,
 * Design, Known gaps, Changelog), and a view for each. What a spec links to comes from
 * `specs.linked` when the page opens and again after a write; nothing here polls.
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
  GAP_DECISIONS,
  GAP_DECISION_LABEL,
  specAsk,
  specDesignFile,
  specGapDecide,
  specLinked,
  type GapDecision,
  type SpecEntry,
  type SpecGap,
  type SpecLinked,
} from "../shared/specs";
import { FONT, LineIcon, MONO, tint } from "./parts";
import { partTiles, orphanAccept, readyChecks, traceRows, contractChanged, type Part, type PartState } from "./spec-linked-model";
import { IdChip, StoryText, TextButton, useAction } from "./spec-parts";

type Colors = PluginTheme["colors"];
type IconName = Parameters<typeof LineIcon>[0]["name"];

const PART_ICON: Record<Part, IconName> = {
  doc: "file-text",
  stories: "user-round",
  acceptance: "square-check",
  contract: "code-xml",
  design: "panels-top-left",
  gaps: "triangle-alert",
  changelog: "history",
};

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
function DecisionMark({ theme, decision }: { theme: PluginTheme; decision: GapDecision | null }) {
  const c = theme.colors;
  if (decision === "accepted") return <StateMark theme={theme} state="ok" size={15} />;
  if (decision === "later") return <View accessible accessibilityLabel="fix later" style={{ width: 14, height: 14, borderRadius: 7, borderWidth: 2, borderColor: c.foregroundMuted }} />;
  return (
    <View accessible accessibilityLabel="owner to decide" style={{ width: 15, height: 15, alignItems: "center", justifyContent: "center" }}>
      <View style={{ width: 10, height: 10, backgroundColor: c.statusWarning, transform: [{ rotate: "45deg" }] }} />
    </View>
  );
}

function Squares({ theme, values }: { theme: PluginTheme; values: boolean[] }) {
  const c = theme.colors;
  if (values.length === 0) return null;
  return (
    <View style={{ flexDirection: "row", gap: 3 }}>
      {values.map((on, index) => (
        <View key={index} style={{ width: 9, height: 9, borderRadius: 2.5, backgroundColor: on ? c.statusSuccess : "transparent", borderWidth: on ? 0 : 1.5, borderColor: c.border }} />
      ))}
    </View>
  );
}

/** Spec, then the six parts. On a narrow pane the strip scrolls sideways. */
export function PartStrip({ theme, spec, linked, part, onPart, compact }: { theme: PluginTheme; spec: SpecEntry; linked: SpecLinked | null; part: Part; onPart: (part: Part) => void; compact: boolean }) {
  const c = theme.colors;
  const tiles = partTiles(spec, linked);
  const tile = (key: Part, label: string, value: ReactNode, detail: string, state: PartState | null, squares: boolean[]) => {
    const on = part === key;
    return (
      <Pressable
        key={key}
        accessibilityRole="tab"
        accessibilityState={{ selected: on }}
        accessibilityLabel={`${label}${detail ? `, ${detail}` : ""}`}
        onPress={() => onPart(on && key !== "doc" ? "doc" : key)}
        style={({ hovered }: { pressed: boolean; hovered?: boolean }) => ({
          flex: compact ? undefined : key === "doc" ? 0.7 : 1,
          minWidth: compact ? 128 : 0,
          paddingHorizontal: 12,
          paddingTop: 10,
          paddingBottom: 11,
          gap: 6,
          borderBottomWidth: 2,
          borderBottomColor: on ? c.foreground : "transparent",
          backgroundColor: hovered && !on ? tint(c.foreground, 0.03) : "transparent",
        })}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 7 }}>
          <LineIcon name={PART_ICON[key]} size={14} color={on ? c.foreground : c.foregroundMuted} />
          <Text numberOfLines={1} style={{ flex: 1, color: on ? c.foreground : c.foregroundMuted, fontSize: FONT.meta, fontWeight: "600" }}>
            {label}
          </Text>
          {state ? <StateMark theme={theme} state={state} size={13} /> : null}
        </View>
        <View style={{ flexDirection: "row", alignItems: "baseline", gap: 6 }}>
          {value}
          {detail ? (
            <Text numberOfLines={1} style={{ flexShrink: 1, color: c.foregroundMuted, fontSize: FONT.meta }}>
              {detail}
            </Text>
          ) : null}
        </View>
        <Squares theme={theme} values={squares} />
      </Pressable>
    );
  };
  const big = (text: string) => <Text style={{ color: c.foreground, fontSize: 19, fontWeight: "700", fontVariant: ["tabular-nums"] }}>{text}</Text>;
  const items = [tile("doc", "Spec", big("¶"), "the whole file", null, []), ...tiles.map((t) => tile(t.key, t.label, big(t.value), t.detail, t.state, t.squares))];
  const row = <View accessibilityRole="tablist" style={{ flexDirection: "row", borderBottomWidth: 1, borderBottomColor: c.border }}>{items}</View>;
  return compact ? (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }}>
      {row}
    </ScrollView>
  ) : (
    row
  );
}

function Label({ theme, icon, title, count, right }: { theme: PluginTheme; icon: IconName; title: string; count?: number; right?: ReactNode }) {
  const c = theme.colors;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 30 }}>
      <LineIcon name={icon} size={15} color={c.foreground} />
      <Text accessibilityRole="header" style={{ color: c.foreground, fontSize: 15, fontWeight: "700" }}>
        {title}
      </Text>
      {count !== undefined ? <Text style={{ color: c.foregroundMuted, fontSize: 14, fontVariant: ["tabular-nums"] }}>{count}</Text> : null}
      {right ? <View style={{ marginLeft: "auto", flexDirection: "row", gap: 8, alignItems: "center" }}>{right}</View> : null}
    </View>
  );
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

// ---------------------------------------------------------------------------------------------
// Stories: the trace
// ---------------------------------------------------------------------------------------------

function ReadyBar({ theme, spec, linked, onPart, compact }: { theme: PluginTheme; spec: SpecEntry; linked: SpecLinked | null; onPart: (part: Part) => void; compact: boolean }) {
  const c = theme.colors;
  const ask = useRpc(specAsk);
  const { busy, run } = useAction();
  const checks = readyChecks(spec, linked);
  const open = checks.filter((check) => check.state !== "ok").length;
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 16, rowGap: 8, padding: 12, borderRadius: 12, borderWidth: 1, borderColor: c.border, backgroundColor: c.surface0 }}>
      <Text style={{ color: c.foreground, fontSize: FONT.body, fontWeight: "700" }}>Ready to build</Text>
      {checks.map((check) => (
        <Pressable key={check.label} accessibilityRole="link" onPress={() => onPart(check.key)} style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <StateMark theme={theme} state={check.state} size={13} />
          <Text style={{ color: c.foregroundMuted, fontSize: FONT.body }}>{check.label}</Text>
        </Pressable>
      ))}
      {open > 0 && !compact ? <View style={{ flex: 1 }} /> : null}
      {open > 0 ? (
        <TextButton
          theme={theme}
          icon="message-square"
          label="Ask the spec agent to close gaps"
          disabled={busy !== null}
          onPress={() => void run("gaps", async () => {
            const result = await ask({ key: spec.key, ask: "gaps" });
            return result.ok ? { ok: true, message: "Asked the spec agent. Its proposal shows beside the spec, not saved until you accept." } : result;
          })}
        />
      ) : null}
    </View>
  );
}

function TraceView({ theme, spec, linked, onPart, compact }: { theme: PluginTheme; spec: SpecEntry; linked: SpecLinked | null; onPart: (part: Part) => void; compact: boolean }) {
  const c = theme.colors;
  const rows = traceRows(spec, linked);
  const orphans = orphanAccept(spec);
  const acId = (at: number) => spec.acceptIds[at] || `Line ${at + 1}`;
  if (rows.length === 0) return <Empty theme={theme} icon="user-round">This spec has no user stories yet. Add a User stories table, or ask the spec agent to write them.</Empty>;
  const cellStyle = { paddingVertical: 12, borderTopWidth: 1, borderTopColor: c.border, flexDirection: "row" as const, flexWrap: "wrap" as const, gap: 6, alignItems: "center" as const };
  const head = (icon: IconName, title: string, width?: number) => (
    <View style={{ width, flex: width ? undefined : 1, flexDirection: "row", alignItems: "center", gap: 6, paddingBottom: 8 }}>
      <LineIcon name={icon} size={13} color={c.foregroundMuted} />
      <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta, fontWeight: "600" }}>{title}</Text>
    </View>
  );
  const none = <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta }}>–</Text>;
  const acceptCell = (row: (typeof rows)[number]) => (row.accept.length > 0 ? row.accept.map((at) => <IdChip key={at} theme={theme} id={acId(at)} />) : <IdChip theme={theme} id="no acceptance" tone="warn" />);
  const opsCell = (row: (typeof rows)[number]) =>
    row.ops.length > 0
      ? row.ops.map((op) => (
          <View key={`${op.method} ${op.path}`} style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
            <Text style={{ color: c.foreground, fontFamily: MONO, fontSize: 10, fontWeight: "700", paddingHorizontal: 4, paddingVertical: 1, borderRadius: 4, backgroundColor: c.surface2 }}>{op.method}</Text>
            <Mono theme={theme} muted>{op.path}</Mono>
          </View>
        ))
      : none;
  const uiCell = (row: (typeof rows)[number]) =>
    row.ui.length > 0
      ? row.ui.map((ui) => (
          <View key={ui.id} style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <View style={{ width: 34, height: 22, borderRadius: 4, borderWidth: 1, borderStyle: ui.drawn ? "solid" : "dashed", borderColor: c.border, backgroundColor: ui.drawn ? c.surface2 : "transparent" }} />
            <Text style={{ color: c.foregroundMuted, fontFamily: MONO, fontSize: 11.5, fontWeight: "600" }}>{ui.id}</Text>
          </View>
        ))
      : none;
  const gapCell = (row: (typeof rows)[number]) =>
    row.gaps.length > 0
      ? row.gaps.map((gap) => (
          <View key={gap.at} style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            <DecisionMark theme={theme} decision={gap.decision} />
            <Text style={{ color: c.foregroundMuted, fontFamily: MONO, fontSize: 11.5, fontWeight: "600" }}>{gap.ref}</Text>
          </View>
        ))
      : none;
  if (compact) {
    return (
      <View style={{ gap: 4 }}>
        {rows.map((row) => (
          <View key={row.index} style={{ ...cellStyle, flexDirection: "column", alignItems: "stretch", gap: 8 }}>
            <View style={{ flexDirection: "row", gap: 10 }}>
              <Text style={{ color: c.foregroundMuted, fontFamily: MONO, fontSize: 11.5, fontWeight: "600", paddingTop: 2 }}>{row.id}</Text>
              <View style={{ flex: 1 }}>
                <StoryText theme={theme} text={row.text} size={13.5} />
              </View>
            </View>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
              {acceptCell(row)}
              {row.ops.length > 0 ? opsCell(row) : null}
              {row.ui.length > 0 ? uiCell(row) : null}
              {row.gaps.length > 0 ? gapCell(row) : null}
            </View>
          </View>
        ))}
      </View>
    );
  }
  return (
    <View>
      <View style={{ flexDirection: "row", gap: 16 }}>
        {head("user-round", "User story")}
        {head("square-check", "Acceptance", 170)}
        {head("code-xml", "Contract", 200)}
        {head("panels-top-left", "Design", 120)}
        {head("triangle-alert", "Gaps", 80)}
      </View>
      {rows.map((row) => (
        <View key={row.index} style={{ flexDirection: "row", gap: 16 }}>
          <View style={{ ...cellStyle, flex: 1, flexWrap: "nowrap", alignItems: "flex-start", gap: 12 }}>
            <Text style={{ width: 46, color: c.foregroundMuted, fontFamily: MONO, fontSize: 11.5, fontWeight: "600", paddingTop: 2 }}>{row.id}</Text>
            <View style={{ flex: 1 }}>
              <StoryText theme={theme} text={row.text} size={13.5} />
            </View>
          </View>
          <View style={{ ...cellStyle, width: 170 }}>{acceptCell(row)}</View>
          <View style={{ ...cellStyle, width: 200 }}>{opsCell(row)}</View>
          <View style={{ ...cellStyle, width: 120 }}>{uiCell(row)}</View>
          <View style={{ ...cellStyle, width: 80 }}>{gapCell(row)}</View>
        </View>
      ))}
      {orphans.length > 0 ? (
        <View style={{ flexDirection: "row", gap: 16 }}>
          <View style={{ ...cellStyle, flex: 1, gap: 12 }}>
            <Text style={{ width: 46, color: c.foregroundMuted, fontFamily: MONO, fontSize: 11.5 }}>–</Text>
            <Text style={{ color: c.foregroundMuted, fontSize: 13.5 }}>Serves no story</Text>
          </View>
          <View style={{ ...cellStyle, width: 170 + 200 + 120 + 80 + 48 }}>
            {orphans.map((at) => (
              <IdChip key={at} theme={theme} id={acId(at)} tone="warn" />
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

function ContractView({ theme, spec, linked, open, compact }: { theme: PluginTheme; spec: SpecEntry; linked: SpecLinked | null; open: FileOpen; compact: boolean }) {
  const c = theme.colors;
  const ask = useRpc(specAsk);
  const { busy, run } = useAction();
  const contract = linked?.contract ?? null;
  if (!spec.meta.contract) return <Empty theme={theme} icon="code-xml">No contract linked. Add contract: path/to/file to the spec's front matter to see its calls here.</Empty>;
  if (!linked) return <Empty theme={theme} icon="code-xml">Reading {spec.meta.contract}…</Empty>;
  if (!contract?.exists) return <Empty theme={theme} icon="code-xml">{contract?.error ?? `${spec.meta.contract} is not in the project.`}</Empty>;
  const changed = contractChanged(linked);
  return (
    <View style={{ flexDirection: compact ? "column" : "row", gap: 28, alignItems: "flex-start" }}>
      <View style={{ flex: compact ? undefined : 1, alignSelf: "stretch", gap: 10 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10, padding: 12, borderRadius: 12, borderWidth: 1, borderColor: c.border, backgroundColor: c.surface0, flexWrap: "wrap" }}>
          <LineIcon name="code-xml" size={15} color={c.foreground} />
          <FileLink theme={theme} open={open} path={contract.path} />
          <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta }}>{contract.approvedOn ? `approved ${contract.approvedOn}` : "spec not approved yet"}</Text>
        </View>
        {changed ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10, padding: 12, borderRadius: 10, backgroundColor: tint(c.statusWarning, 0.1), flexWrap: "wrap" }}>
            <LineIcon name="triangle-alert" size={15} color={c.statusWarning} />
            <Text style={{ color: c.foreground, fontSize: FONT.body, fontWeight: "700" }}>Changed after approval</Text>
            <Text style={{ flex: 1, minWidth: 160, color: c.foregroundMuted, fontSize: FONT.body }}>
              {[contract.commits.length > 0 ? `${contract.commits.length === 1 ? "1 commit" : `${contract.commits.length} commits`}, last ${contract.commits[0]?.date}: ${contract.commits[0]?.subject}` : null, contract.uncommitted ? "uncommitted edits" : null].filter(Boolean).join(" · ")}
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
        {contract.ops.length === 0 ? (
          <Empty theme={theme} icon="code-xml">No calls found. Mission Control reads OpenAPI paths, or lines like POST /labels in a Markdown contract.</Empty>
        ) : (
          contract.ops.map((op) => (
            <View key={`${op.method} ${op.path} ${op.line}`} style={{ flexDirection: compact ? "column" : "row", alignItems: compact ? "flex-start" : "center", gap: compact ? 6 : 14, paddingVertical: 11, borderTopWidth: 1, borderTopColor: c.border }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 12, flex: compact ? undefined : 1, minWidth: 0 }}>
                <Method theme={theme} method={op.method} dashed={op.uses.length === 0} />
                <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                  <FileLink theme={theme} open={open} path={contract.path} line={op.line} label={op.path} />
                  {op.summary ? <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta }}>{op.summary}</Text> : null}
                </View>
              </View>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 5, width: compact ? undefined : 230 }}>{op.uses.length > 0 ? chips(theme, op.uses) : <IdChip theme={theme} id="no story" tone="warn" />}</View>
            </View>
          ))
        )}
      </View>
      {contract.sections.length > 0 ? (
        <View style={{ width: compact ? undefined : 260, gap: 4 }}>
          <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta, fontWeight: "600", marginBottom: 4 }}>In the file</Text>
          {contract.sections.map((section) => (
            <View key={`${section.title}${section.line}`} style={{ minHeight: 24, justifyContent: "center" }}>
              <FileLink theme={theme} open={open} path={contract.path} line={section.line} label={section.title} />
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

// ---------------------------------------------------------------------------------------------
// Design
// ---------------------------------------------------------------------------------------------

function FramePreview({ theme, spec, path, kind }: { theme: PluginTheme; spec: SpecEntry; path: string; kind: "image" | "html" | "other" }) {
  const c = theme.colors;
  const read = useRpc(specDesignFile);
  const [file, setFile] = useState<{ dataUrl: string | null; html: string | null; message: string } | null>(null);
  useEffect(() => {
    if (kind === "other") return;
    let live = true;
    void read({ key: spec.key, path })
      .then((result) => live && setFile({ dataUrl: result.dataUrl, html: result.html, message: result.message }))
      .catch((caught: unknown) => live && setFile({ dataUrl: null, html: null, message: caught instanceof Error ? caught.message : String(caught) }));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spec.key, spec.editedAt, path, kind]);
  const box = { height: 240, borderRadius: 12, borderWidth: 1, borderColor: c.border, backgroundColor: c.surface1, overflow: "hidden" as const, alignItems: "center" as const, justifyContent: "center" as const };
  const Frame = (HostUi as { HtmlFrame?: (props: { html: string; autoHeight?: false; height?: number; scrollEnabled?: boolean }) => ReactNode }).HtmlFrame;
  if (file?.dataUrl) {
    return (
      <View style={box}>
        <Image source={{ uri: file.dataUrl }} resizeMode="contain" accessibilityLabel={path} style={{ width: "100%", height: "100%" }} />
      </View>
    );
  }
  if (file?.html && Frame) {
    return (
      <View style={{ ...box, alignItems: "stretch" }}>
        <Frame html={file.html} autoHeight={false} height={240} scrollEnabled />
      </View>
    );
  }
  return (
    <View style={{ ...box, gap: 6, padding: 12 }}>
      <LineIcon name="panels-top-left" size={18} color={c.foregroundMuted} />
      <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta, textAlign: "center" }}>{file ? file.message || "Open it in Paseo to see it." : kind === "other" ? "Open it in Paseo to see it." : "Loading…"}</Text>
    </View>
  );
}

function DesignView({ theme, spec, linked, open, compact }: { theme: PluginTheme; spec: SpecEntry; linked: SpecLinked | null; open: FileOpen; compact: boolean }) {
  const c = theme.colors;
  const frames = linked?.design ?? [];
  const drawnIds = new Set(frames.filter((frame) => frame.ui && frame.exists).map((frame) => (frame.ui as string).toUpperCase()));
  const undrawn = spec.surfaces.filter((surface) => !surface.mockup && !drawnIds.has(surface.id.toUpperCase()));
  if (frames.length === 0 && spec.surfaces.length === 0) return <Empty theme={theme} icon="panels-top-left">No design linked. Add files to design: in the front matter to see them here.</Empty>;
  const surface = (id: string | null) => spec.surfaces.find((entry) => entry.id.toUpperCase() === (id ?? "").toUpperCase()) ?? null;
  const servesOf = (id: string | null) => {
    const block = surface(id);
    const text = `${block?.title ?? ""} ${block?.text ?? ""}`;
    return [...new Set((text.match(/\b(?:US|FR|AC)-\d+\b/g) ?? []).map((entry) => entry.toUpperCase()))].slice(0, 4);
  };
  const width = compact ? "100%" : "31.5%";
  return (
    <View style={{ gap: 14 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, height: 26, paddingHorizontal: 10, borderRadius: 13, borderWidth: 1, borderColor: c.border }}>
          <StateMark theme={theme} state={spec.meta.designApproved ? "ok" : "none"} size={13} />
          <Text style={{ color: c.foreground, fontSize: FONT.meta, fontWeight: "600" }}>{spec.meta.designApproved ? `Design approved, ${spec.meta.designApproved}` : "Design not approved"}</Text>
        </View>
        {spec.meta.designSystem ? <FileLink theme={theme} open={open} path={spec.meta.designSystem} /> : null}
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 18 }}>
        {frames.map((frame) => {
          const block = surface(frame.ui);
          return (
            <View key={frame.path} style={{ width, gap: 8 }}>
              {frame.exists ? <FramePreview theme={theme} spec={spec} path={frame.path} kind={frame.kind} /> : <View style={{ height: 240, borderRadius: 12, borderWidth: 1.5, borderStyle: "dashed", borderColor: c.statusWarning, alignItems: "center", justifyContent: "center" }}><Text style={{ color: c.statusWarning, fontSize: FONT.meta }}>File missing</Text></View>}
              <View style={{ flexDirection: "row", alignItems: "center", gap: 7 }}>
                {frame.ui ? <Text style={{ color: c.foregroundMuted, fontFamily: MONO, fontSize: 11.5, fontWeight: "600" }}>{frame.ui}</Text> : null}
                <Text numberOfLines={1} style={{ flex: 1, color: c.foreground, fontSize: FONT.body, fontWeight: "600" }}>{block?.title ?? frame.name}</Text>
                <FileLink theme={theme} open={open} path={frame.path} label="Open" />
              </View>
              <View style={{ flexDirection: "row", gap: 5, flexWrap: "wrap" }}>{chips(theme, servesOf(frame.ui))}</View>
            </View>
          );
        })}
        {undrawn.map((block) => (
          <View key={block.id} style={{ width, gap: 8 }}>
            <View style={{ height: 240, borderRadius: 12, borderWidth: 1.5, borderStyle: "dashed", borderColor: c.border, alignItems: "center", justifyContent: "center", gap: 6 }}>
              <LineIcon name="panels-top-left" size={18} color={c.foregroundMuted} />
              <Text style={{ color: c.foregroundMuted, fontSize: FONT.body }}>No mockup yet</Text>
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 7 }}>
              <Text style={{ color: c.foregroundMuted, fontFamily: MONO, fontSize: 11.5, fontWeight: "600" }}>{block.id}</Text>
              <Text numberOfLines={1} style={{ flex: 1, color: c.foreground, fontSize: FONT.body, fontWeight: "600" }}>{block.title}</Text>
              <StateMark theme={theme} state="none" size={13} />
            </View>
            <View style={{ flexDirection: "row", gap: 5, flexWrap: "wrap" }}>{chips(theme, servesOf(block.id))}</View>
          </View>
        ))}
      </View>
    </View>
  );
}

// ---------------------------------------------------------------------------------------------
// Known gaps
// ---------------------------------------------------------------------------------------------

function GapRow({ theme, spec, gap, linked, open, compact, onWrote }: { theme: PluginTheme; spec: SpecEntry; gap: SpecGap; linked: SpecLinked; open: FileOpen; compact: boolean; onWrote: () => void }) {
  const c = theme.colors;
  const decide = useRpc(specGapDecide);
  const { busy, run } = useAction();
  const side = (title: string, extra: ReactNode, text: string | null) => (
    <View style={{ flex: compact ? undefined : 1, gap: 4, padding: 10, borderRadius: 9, borderWidth: 1, borderColor: c.border, backgroundColor: c.surface0 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
        <Text style={{ color: c.foregroundMuted, fontSize: 11.5, fontWeight: "600" }}>{title}</Text>
        {extra}
      </View>
      <Text style={{ color: text ? c.foreground : c.foregroundMuted, fontSize: FONT.body, lineHeight: 19 }}>{text ?? "Not written"}</Text>
    </View>
  );
  return (
    <View style={{ gap: 10, paddingVertical: 14, borderTopWidth: 1, borderTopColor: c.border }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 9, flexWrap: "wrap" }}>
        <DecisionMark theme={theme} decision={gap.decision} />
        {gap.ref ? <Text style={{ color: c.foregroundMuted, fontFamily: MONO, fontSize: 11.5, fontWeight: "600" }}>{gap.ref}</Text> : null}
        <Text style={{ flex: 1, minWidth: 140, color: c.foreground, fontSize: 14, fontWeight: "600" }}>{gap.title}</Text>
        <View style={{ height: 24, paddingHorizontal: 9, borderRadius: 12, borderWidth: 1, borderColor: gap.decision === "owner" || gap.decision === null ? tint(c.statusWarning, 0.6) : c.border, justifyContent: "center" }}>
          <Text style={{ color: c.foreground, fontSize: FONT.meta, fontWeight: "600" }}>{gap.decisionText ?? "No decision"}</Text>
        </View>
      </View>
      <View style={{ flexDirection: compact ? "column" : "row", gap: 10, alignItems: compact ? "stretch" : "center" }}>
        {side("Spec says", null, gap.says)}
        {compact ? null : <Text style={{ color: c.foregroundMuted, fontSize: 15, fontWeight: "700" }}>≠</Text>}
        {side("Code does", gap.file ? <FileLink theme={theme} open={open} path={gap.file} line={gap.line} /> : null, gap.does)}
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <Text style={{ flex: 1, minWidth: 120, color: c.foregroundMuted, fontSize: FONT.meta }}>{gap.foundBy ? `Found by ${gap.foundBy}` : ""}</Text>
        {GAP_DECISIONS.filter((decision) => decision !== gap.decision).map((decision) => (
          <TextButton
            key={decision}
            theme={theme}
            label={decision === "accepted" ? "Accept" : GAP_DECISION_LABEL[decision]}
            strong={decision === "accepted" && gap.decision !== "later"}
            disabled={busy !== null}
            onPress={() => void run(decision, () => decide({ key: spec.key, at: gap.at, heading: gap.heading, decision, editedAt: linked.gapsEditedAt })).then((ok) => ok && onWrote())}
          />
        ))}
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

/** One part's view, scrolled, under the strip. */
export function PartView({ theme, spec, part, linked, error, open, compact, pad, onPart, onWrote }: { theme: PluginTheme; spec: SpecEntry; part: Exclude<Part, "doc">; linked: SpecLinked | null; error: string | null; open: FileOpen; compact: boolean; pad: number; onPart: (part: Part) => void; onWrote: () => void }) {
  const c = theme.colors;
  let body: ReactNode;
  let title: { icon: IconName; text: string; count?: number; right?: ReactNode };
  if (part === "stories") {
    title = { icon: "user-round", text: "Stories and how they join up", count: spec.stories.length };
    body = (
      <View style={{ gap: 16 }}>
        <ReadyBar theme={theme} spec={spec} linked={linked} onPart={onPart} compact={compact} />
        <TraceView theme={theme} spec={spec} linked={linked} onPart={onPart} compact={compact} />
        {spec.acceptance.length > 0 ? (
          <View style={{ gap: 6, marginTop: 14 }}>
            <Label theme={theme} icon="square-check" title="Acceptance criteria" count={spec.acceptance.length} />
            <AcceptanceView theme={theme} spec={spec} linked={linked} compact={compact} />
          </View>
        ) : null}
      </View>
    );
  } else if (part === "acceptance") {
    title = { icon: "square-check", text: "Acceptance criteria", count: spec.acceptance.length };
    body = <AcceptanceView theme={theme} spec={spec} linked={linked} compact={compact} />;
  } else if (part === "contract") {
    title = { icon: "code-xml", text: "Contract", count: linked?.contract?.ops.length };
    body = <ContractView theme={theme} spec={spec} linked={linked} open={open} compact={compact} />;
  } else if (part === "design") {
    title = { icon: "panels-top-left", text: "Design", count: spec.meta.design.length };
    body = <DesignView theme={theme} spec={spec} linked={linked} open={open} compact={compact} />;
  } else if (part === "gaps") {
    title = { icon: "triangle-alert", text: "Known gaps", count: linked?.gaps.length, right: linked ? <FileLink theme={theme} open={open} path={linked.gapsFile} /> : null };
    body = <GapsView theme={theme} spec={spec} linked={linked} open={open} compact={compact} onWrote={onWrote} />;
  } else {
    title = { icon: "history", text: "Changelog", count: linked?.changelog.length, right: linked ? <FileLink theme={theme} open={open} path={linked.changelogFile} /> : null };
    body = <ChangelogView theme={theme} spec={spec} linked={linked} />;
  }
  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: pad, paddingTop: 18, paddingBottom: 64, gap: 12 }}>
      <Label theme={theme} icon={title.icon} title={title.text} count={title.count} right={title.right} />
      {error ? <Text style={{ color: c.statusDanger, fontSize: FONT.body }}>{error}</Text> : null}
      {body}
    </ScrollView>
  );
}
