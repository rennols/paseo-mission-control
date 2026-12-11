/**
 * Specs tab: the home of spec-based development. Three parts on a desk: the navigator (find,
 * Needs you, Working, every project with its modules), the spec page (the spec itself, open
 * questions, refactor, review) and beside it the chat with the spec's agent. On a phone the
 * navigator fills the screen and a spec opens over it, with Spec and Chat as two tabs.
 *
 * Data: `specs.watch` sends every spec without its text; `specs.detail` loads the open one in full
 * and again whenever its file changes. Every change is an RPC you click; nothing is sent to an
 * agent or written to a file on its own.
 */
import { useRpc, useSubscription, useWorkspace, useWorkspaces, type PluginScreenProps } from "@getpaseo/plugin/client";
import { useEffect, useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { specDetail, specReviewsWatch, specsWatch, type ChatWho, type SpecEntry, type SpecProject, type SpecReview, type SpecsSnapshot } from "../shared/specs";
import { FONT, ScreenState } from "./parts";
import { AgentStrip, SpecChatPanel, useSpecChat } from "./spec-chat";
import { SpecMap } from "./spec-map";
import { byLastUsed, firstSpec } from "./spec-nav-model";
import { SpecNav } from "./spec-nav";
import { SpecPage, type PageMode } from "./spec-page";

type Item = { spec: SpecEntry; project: SpecProject };

/**
 * The spec open on each host, kept while the app runs. Paseo unmounts the screen when you go to a
 * workspace, so without this the Specs tab came back on the first spec of the first project.
 */
const openSpec = new Map<string, string>();

/** The open spec in full, reloaded when its file changes. Falls back to the slim copy meanwhile. */
function useDetail(slim: SpecEntry | null): SpecEntry | null {
  const detail = useRpc(specDetail);
  const [full, setFull] = useState<SpecEntry | null>(null);
  const key = slim?.key ?? null;
  const editedAt = slim?.editedAt ?? 0;
  const status = slim?.status;
  const stage = slim?.stage;
  useEffect(() => {
    if (!key) return;
    let live = true;
    void detail({ key })
      .then((result) => {
        if (live && result.ok && result.spec) setFull(result.spec);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
    // `detail` is stable for the screen's life; reload on a new file, status or stage.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, editedAt, status, stage]);
  if (!slim) return null;
  if (full && full.key === slim.key) return { ...full, status: slim.status, stage: slim.stage, stageSince: slim.stageSince, agentId: slim.agentId, prs: slim.prs };
  return slim;
}

const hasWorkspaceState = typeof useWorkspaces === "function" && typeof useWorkspace === "function";

/** The project of the workspace you used last on this host (Paseo's own client state), or null. */
function useLastProject(hostId: string): string | null {
  return useLastWorkspace(hostId)?.projectId ?? null;
}

/** The workspace you used last on this host (Paseo's own client state), or null. */
export function useLastWorkspace(hostId: string): { id: string; projectId: string } | null {
  if (!hasWorkspaceState) return null;
  // Fixed for the app's life, so the hooks below run in the same order every render.
  // eslint-disable-next-line react-hooks/rules-of-hooks
  const refs = useWorkspaces({ hosts: [hostId], where: (workspace) => !workspace.background, orderBy: byLastUsed });
  // eslint-disable-next-line react-hooks/rules-of-hooks
  const latest = useWorkspace(refs[0] ?? "");
  return latest ? { id: latest.id, projectId: latest.projectId } : null;
}

export function SpecsScreen(props: PluginScreenProps & { onShowBoard: () => void }) {
  const { theme, layout, host, navigation } = props;
  // Opened on a spec (from the sidebar view): `params.spec` is its key.
  const asked = typeof props.params?.spec === "string" && props.params.spec ? props.params.spec : null;
  const c = theme.colors;
  const compact = layout.compact;
  const [snapshot, setSnapshot] = useState<SpecsSnapshot | null>(null);
  const subscription = useSubscription(specsWatch, {}, setSnapshot);
  const [reviews, setReviews] = useState<Record<string, SpecReview>>({});
  useSubscription(specReviewsWatch, {}, (event) => setReviews(event.reviews));
  const [selected, setSelectedState] = useState<string | null>(() => asked ?? openSpec.get(host.id) ?? null);
  const setSelected = (key: string | null) => {
    if (key) openSpec.set(host.id, key);
    else openSpec.delete(host.id);
    setSelectedState(key);
  };
  useEffect(() => {
    if (asked && asked !== selected) setSelected(asked);
    // Only a new ask moves the selection; picking another spec here sticks.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked]);
  const lastProject = useLastProject(host.id);
  const [mode, setMode] = useState<PageMode>("read");
  const [showMap, setShowMap] = useState(false);
  const [phoneTab, setPhoneTab] = useState<"spec" | "chat">("spec");
  const [whoChoice, setWhoChoice] = useState<Record<string, ChatWho>>({});
  // On a desk the chat folds to a strip of agents; it opens when you press one or when the agent
  // has something for you (a proposal to read or a permission waiting).
  const [chatOpen, setChatOpen] = useState(false);
  const [focus, setFocus] = useState<{ id: string; n: number } | null>(null);

  const projects = snapshot?.projects ?? [];
  const byKey = useMemo(() => new Map<string, Item>(projects.flatMap((project) => project.specs.map((spec) => [spec.key, { spec, project }] as const))), [projects]);
  const current = selected ? byKey.get(selected) ?? null : null;
  const full = useDetail(current?.spec ?? null);
  const defaultWho: ChatWho = current?.spec.agentId && (current.spec.status === "implementing" || current.spec.status === "review") ? "build" : "spec";
  const who = (selected && whoChoice[selected]) || defaultWho;
  const chat = useSpecChat(selected, who);

  const wants = chat ? `${chat.key}:${chat.proposal?.id ?? ""}:${chat.pending ?? 0}` : "";
  useEffect(() => {
    if (chat && (chat.proposal || chat.pending)) setChatOpen(true);
    // Only a new proposal or permission opens it; closing it again sticks until the next one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wants]);

  // A spec that is gone (renamed, deleted, its project removed) lets go of the selection.
  useEffect(() => {
    if (selected && snapshot?.ready && !byKey.has(selected)) setSelected(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, snapshot?.ready, byKey]);
  // A desk opens on the spec that most needs you, in the project you last worked in.
  useEffect(() => {
    if (compact || selected || projects.length === 0) return;
    const first = firstSpec(projects, lastProject);
    if (first) setSelected(first);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projects, compact, selected]);
  useEffect(() => {
    setMode("read");
    setPhoneTab("spec");
  }, [selected]);
  // The proposal went away (accepted, discarded or the file caught up): leave the diff.
  useEffect(() => {
    if (mode === "changes" && !chat?.proposal) setMode("read");
  }, [mode, chat?.proposal]);

  if (!snapshot || !snapshot.ready) {
    return <ScreenState theme={theme} hostLabel={host.label} error={subscription.status === "error" ? subscription.error.message : snapshot?.error ?? null} />;
  }

  const select = (key: string) => {
    setSelected(key);
    setShowMap(false);
  };
  const openAgent = navigation ? (agentId: string) => navigation.openAgent({ agentId }) : null;
  const anyFolder = projects.some((project) => project.folder);
  const now = snapshot.generatedAt;

  const empty = (
    <View style={{ padding: 28, gap: 8 }}>
      <Text style={{ color: c.foreground, fontSize: FONT.title, fontWeight: "600" }}>{anyFolder ? "Pick a spec" : "No spec folders yet"}</Text>
      <Text style={{ color: c.foregroundMuted, fontSize: FONT.body, maxWidth: 520, lineHeight: 20 }}>
        {anyFolder
          ? "Specs that need you and specs being built are at the top of the list."
          : `Mission Control reads docs/specs (or specs) in each project on ${snapshot.hostLabel}. Add .md files there to see them here.`}
      </Text>
    </View>
  );

  const nav = <SpecNav theme={theme} projects={projects} selected={selected} onSelect={select} now={now} onShowMap={() => setShowMap(true)} />;
  const page =
    current && full ? (
      <SpecPage
        theme={theme}
        compact={compact}
        item={{ spec: full, project: current.project }}
        byKey={byKey}
        now={now}
        mode={mode}
        onMode={setMode}
        onSelect={select}
        onBack={compact ? () => setSelected(null) : null}
        chat={chat}
        review={reviews[current.spec.key] ?? null}
        openWorkspace={navigation && typeof navigation.openWorkspace === "function" ? (workspaceId: string) => navigation.openWorkspace({ workspaceId }) : null}
        focus={focus}
      />
    ) : null;
  const chatPanel =
    current && full ? (
      <SpecChatPanel
        theme={theme}
        spec={full}
        chat={chat}
        who={who}
        onWho={(next) => setWhoChoice((prev) => ({ ...prev, [current.spec.key]: next }))}
        openAgent={openAgent}
        onReviewProposal={() => {
          setMode("changes");
          setPhoneTab("spec");
        }}
        onId={(id) => {
          setFocus((prev) => ({ id, n: (prev?.n ?? 0) + 1 }));
          setPhoneTab("spec");
        }}
        onClose={compact ? null : () => setChatOpen(false)}
      />
    ) : null;

  if (compact) {
    if (showMap) {
      return (
        <View style={{ flex: 1, backgroundColor: c.surface0 }}>
          <Pressable accessibilityRole="button" onPress={() => setShowMap(false)} style={{ padding: 12 }}>
            <Text style={{ color: c.foregroundMuted, fontSize: FONT.body }}>Back to specs</Text>
          </Pressable>
          <SpecMap theme={theme} projects={projects} selected={selected} onSelect={select} />
        </View>
      );
    }
    if (!current) return <View style={{ flex: 1, backgroundColor: c.surface0 }}>{anyFolder ? nav : empty}</View>;
    return (
      <View style={{ flex: 1, backgroundColor: c.surface0 }}>
        <View accessibilityRole="tablist" style={{ flexDirection: "row", gap: 4, margin: 10, marginBottom: 0, padding: 3, borderRadius: 9, backgroundColor: c.surface2 }}>
          {(["spec", "chat"] as const).map((tab) => (
            <Pressable key={tab} accessibilityRole="tab" accessibilityState={{ selected: phoneTab === tab }} onPress={() => setPhoneTab(tab)} style={{ flex: 1, height: 30, borderRadius: 7, alignItems: "center", justifyContent: "center", backgroundColor: phoneTab === tab ? c.surface0 : "transparent" }}>
              <Text style={{ color: phoneTab === tab ? c.foreground : c.foregroundMuted, fontSize: FONT.body, fontWeight: "600" }}>{tab === "spec" ? "Spec" : chat?.proposal ? "Chat (changes)" : "Chat"}</Text>
            </Pressable>
          ))}
        </View>
        {phoneTab === "spec" ? page : chatPanel}
      </View>
    );
  }

  // The review has its own side column; the chat stays one click away in the header.
  const side = mode === "review" || mode === "questions" || mode === "edit" ? false : true;
  const strip =
    current && full ? (
      <AgentStrip
        theme={theme}
        chat={chat}
        hasBuild={Boolean(chat?.hasBuild || full.agentId)}
        who={who}
        onOpen={(next) => {
          setWhoChoice((prev) => ({ ...prev, [current.spec.key]: next }));
          setChatOpen(true);
        }}
      />
    ) : null;
  const margin = !side ? null : chatOpen ? chatPanel : strip;
  return (
    <View style={{ flex: 1, flexDirection: "row", backgroundColor: c.surface0 }}>
      <View style={{ width: 290, borderRightWidth: 1, borderRightColor: c.border, backgroundColor: c.surface1 }}>{nav}</View>
      <View style={{ flex: 1, minWidth: 0 }}>{showMap ? <SpecMap theme={theme} projects={projects} selected={selected} onSelect={select} /> : page ?? empty}</View>
      {margin && !showMap ? chatOpen ? <View style={{ width: 400, borderLeftWidth: 1, borderLeftColor: c.border, backgroundColor: c.surface0 }}>{margin}</View> : margin : null}
    </View>
  );
}
