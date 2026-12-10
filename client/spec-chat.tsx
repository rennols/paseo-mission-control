/**
 * The chat beside a spec. You talk to the spec's own agent (it shapes the spec and proposes new
 * text) or, while a queued task builds the spec, to that task's agent. Messages go only when you
 * press Send. Permission prompts are answered in Needs you or in Paseo's chat, never here.
 */
import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc, useSubscription } from "@getpaseo/plugin/client";
import { ScrollView } from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, TextInput as RNTextInput, Text, View } from "react-native";
import { specChatSend, specChatWatch, type ChatWho, type SpecChat, type SpecEntry } from "../shared/specs";
import { FONT, LineIcon, MONO, tint } from "./parts";
import { useAction } from "./spec-parts";

export function useSpecChat(key: string | null, who: ChatWho): SpecChat | null {
  const [chat, setChat] = useState<SpecChat | null>(null);
  const input = useMemo(() => ({ key: key ?? "", who }), [key, who]);
  useEffect(() => setChat(null), [key, who]);
  useSubscription(specChatWatch, input, (event) => {
    if (event.key === key && event.who === who) setChat(event);
  });
  return key ? chat : null;
}

const STATUS_TEXT: Record<SpecChat["status"], string> = {
  none: "No agent yet",
  idle: "Idle",
  working: "Working",
  waiting: "Waiting on you",
  error: "Stopped with an error",
};

function Dot({ theme, status }: { theme: PluginTheme; status: SpecChat["status"] }) {
  const c = theme.colors;
  const color = status === "working" ? c.accent : status === "waiting" ? c.statusWarning : status === "error" ? c.statusDanger : status === "idle" ? c.statusSuccess : c.border;
  return <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: color, borderWidth: status === "none" ? 1 : 0, borderColor: c.foregroundMuted }} />;
}

export function SpecChatPanel({
  theme,
  spec,
  chat,
  who,
  onWho,
  openAgent,
  onReviewProposal,
  onClose = null,
}: {
  theme: PluginTheme;
  spec: SpecEntry;
  chat: SpecChat | null;
  who: ChatWho;
  onWho: (who: ChatWho) => void;
  openAgent: ((agentId: string) => void) | null;
  onReviewProposal: () => void;
  /** Folds the chat back to the agent strip. Null where it can't fold (a phone's Chat tab). */
  onClose?: (() => void) | null;
}) {
  const c = theme.colors;
  const send = useRpc(specChatSend);
  const { busy, run } = useAction();
  const [draft, setDraft] = useState("");
  const scroller = useRef<{ scrollToEnd?: (options?: { animated?: boolean }) => void } | null>(null);
  const messages = chat?.messages ?? [];
  useEffect(() => {
    const id = setTimeout(() => scroller.current?.scrollToEnd?.({ animated: false }), 0);
    return () => clearTimeout(id);
  }, [messages.length, messages[messages.length - 1]?.text.length]);
  const status = chat?.status ?? "none";
  const name = who === "spec" ? "Spec agent" : "Build agent";

  async function submit() {
    const text = draft.trim();
    if (!text) return;
    const ok = await run("send", () => send({ key: spec.key, who, text }), true);
    if (ok) setDraft("");
  }

  return (
    <View style={{ flex: 1, minHeight: 0 }}>
      <View style={{ paddingHorizontal: 16, paddingTop: 16, paddingBottom: 12, gap: 10, borderBottomWidth: 1, borderBottomColor: c.border }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 9 }}>
          <View style={{ width: 30, height: 30, borderRadius: 15, backgroundColor: c.surface2, alignItems: "center", justifyContent: "center" }}>
            <LineIcon name={who === "spec" ? "pencil" : "git-commit-horizontal"} size={15} color={c.foreground} />
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={{ color: c.foreground, fontSize: FONT.row, fontWeight: "600" }}>{name}</Text>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Dot theme={theme} status={status} />
              <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta }}>{STATUS_TEXT[status]}</Text>
            </View>
          </View>
          {chat?.agentId && openAgent ? (
            <Pressable accessibilityRole="button" accessibilityLabel={`Open the ${name.toLowerCase()} in Paseo`} onPress={() => openAgent(chat.agentId as string)} style={({ hovered }: { pressed: boolean; hovered?: boolean }) => ({ width: 30, height: 30, borderRadius: 8, alignItems: "center", justifyContent: "center", backgroundColor: hovered ? tint(c.foreground, 0.06) : "transparent" })}>
              <LineIcon name="external-link" size={14} color={c.foregroundMuted} />
            </Pressable>
          ) : null}
          {onClose ? (
            <Pressable accessibilityRole="button" accessibilityLabel="Close the chat" onPress={onClose} style={({ hovered }: { pressed: boolean; hovered?: boolean }) => ({ width: 30, height: 30, borderRadius: 8, alignItems: "center", justifyContent: "center", backgroundColor: hovered ? tint(c.foreground, 0.06) : "transparent" })}>
              <LineIcon name="x" size={15} color={c.foregroundMuted} />
            </Pressable>
          ) : null}
        </View>
        {chat?.hasBuild ? (
          <View accessibilityRole="tablist" style={{ flexDirection: "row", gap: 4, padding: 3, borderRadius: 9, backgroundColor: c.surface2 }}>
            {(["spec", "build"] as const).map((entry) => (
              <Pressable key={entry} accessibilityRole="tab" accessibilityState={{ selected: who === entry }} onPress={() => onWho(entry)} style={{ flex: 1, height: 26, borderRadius: 7, alignItems: "center", justifyContent: "center", backgroundColor: who === entry ? c.surface0 : "transparent" }}>
                <Text style={{ color: who === entry ? c.foreground : c.foregroundMuted, fontSize: FONT.meta, fontWeight: "600" }}>{entry === "spec" ? "Spec agent" : "Build agent"}</Text>
              </Pressable>
            ))}
          </View>
        ) : null}
      </View>

      {chat?.pending ? (
        <View style={{ flexDirection: "row", gap: 8, alignItems: "center", margin: 12, marginBottom: 0, padding: 10, borderRadius: 9, backgroundColor: tint(c.statusWarning, 0.12) }}>
          <LineIcon name="shield" size={14} color={c.statusWarning} />
          <Text style={{ flex: 1, color: c.foreground, fontSize: FONT.meta }}>
            {chat.pending === 1 ? "It's asking for a permission." : `It's asking for ${chat.pending} permissions.`} Answer in Needs you or in its chat.
          </Text>
        </View>
      ) : null}

      {chat?.proposal && who === "spec" ? (
        <Pressable accessibilityRole="button" accessibilityLabel={`Review the proposed changes: ${chat.proposal.added} lines added, ${chat.proposal.removed} removed`} onPress={onReviewProposal} style={({ hovered }: { pressed: boolean; hovered?: boolean }) => ({ flexDirection: "row", gap: 10, alignItems: "center", margin: 12, marginBottom: 0, padding: 11, borderRadius: 10, borderWidth: 1, borderColor: tint(c.accent, 0.5), backgroundColor: hovered ? tint(c.accent, 0.12) : tint(c.accent, 0.07) })}>
          <LineIcon name="files" size={16} color={c.accent} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={{ color: c.foreground, fontSize: FONT.body, fontWeight: "600" }}>Proposed changes to the spec</Text>
            <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta, fontFamily: MONO }}>
              <Text style={{ color: c.statusSuccess }}>+{chat.proposal.added}</Text> <Text style={{ color: c.statusDanger }}>−{chat.proposal.removed}</Text>  not saved yet
            </Text>
          </View>
          <LineIcon name="chevron-right" size={15} color={c.foregroundMuted} />
        </Pressable>
      ) : null}

      <ScrollView ref={scroller as never} style={{ flex: 1 }} contentContainerStyle={{ padding: 14, gap: 12 }}>
        {messages.length === 0 ? (
          <View style={{ gap: 8, paddingTop: 8 }}>
            <Text style={{ color: c.foreground, fontSize: FONT.body, fontWeight: "600" }}>{who === "spec" ? (chat?.agentId ? "No messages yet" : "Chat about this spec") : "No messages yet"}</Text>
            <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta, lineHeight: 18 }}>
              {who === "spec"
                ? chat?.agentId
                  ? "Ask the spec agent anything about this spec."
                  : "Your first message starts a spec agent in the project's folder. It reads the spec and proposes new text. Nothing is saved until you accept it."
                : "Messages wait for the build agent's current turn to end."}
            </Text>
          </View>
        ) : null}
        {messages.map((message) =>
          message.role === "user" ? (
            <View key={message.id} style={{ alignSelf: "flex-end", maxWidth: "88%", paddingHorizontal: 11, paddingVertical: 8, borderRadius: 12, borderBottomRightRadius: 4, backgroundColor: c.surface2 }}>
              <Text selectable style={{ color: c.foreground, fontSize: FONT.body, lineHeight: 19 }}>{message.text}</Text>
            </View>
          ) : (
            <View key={message.id} style={{ alignSelf: "stretch", gap: 4 }}>
              <Text selectable style={{ color: c.foreground, fontSize: FONT.body, lineHeight: 20 }}>
                {message.text.replace(/(^|\n)(`{3,}|~{3,})spec[\s\S]*?\n\2[ \t]*(?=\n|$)/g, "$1[proposed spec text, see Proposed changes]")}
              </Text>
            </View>
          ),
        )}
        {status === "working" ? <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta }}>Working…</Text> : null}
        {chat?.error ? <Text style={{ color: c.statusDanger, fontSize: FONT.meta }}>{chat.error}</Text> : null}
      </ScrollView>

      <View style={{ padding: 12, borderTopWidth: 1, borderTopColor: c.border, gap: 8 }}>
        <RNTextInput
          accessibilityLabel={`Message to the ${name.toLowerCase()}`}
          value={draft}
          onChangeText={setDraft}
          multiline
          placeholder={who === "spec" ? "Ask about this spec, or ask for a change" : "Message the build agent"}
          placeholderTextColor={c.foregroundMuted}
          style={{ minHeight: 64, maxHeight: 180, color: c.foreground, fontSize: FONT.body, lineHeight: 19, padding: 10, borderWidth: 1, borderColor: c.border, borderRadius: 10, backgroundColor: c.surface0, textAlignVertical: "top", outlineStyle: "none" } as never}
        />
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Text style={{ flex: 1, color: c.foregroundMuted, fontSize: 11.5 }}>{status === "working" ? "Waits for the current turn to end." : "Sent only when you press Send."}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Send"
            accessibilityState={{ disabled: !draft.trim() || busy !== null }}
            disabled={!draft.trim() || busy !== null}
            onPress={() => void submit()}
            style={{ flexDirection: "row", alignItems: "center", gap: 6, height: 30, paddingHorizontal: 12, borderRadius: 8, backgroundColor: c.foreground, opacity: !draft.trim() || busy !== null ? 0.4 : 1 }}
          >
            <LineIcon name="send" size={13} color={c.surface0} />
            <Text style={{ color: c.surface0, fontSize: FONT.body, fontWeight: "600" }}>{busy ? "Sending" : "Send"}</Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

/**
 * The chat folded away: one round button per agent down the right edge, with its status dot and a
 * count when it has something for you (a proposal or a permission). Pressing one opens the chat.
 */
export function AgentStrip({ theme, chat, hasBuild, who, onOpen }: { theme: PluginTheme; chat: SpecChat | null; hasBuild: boolean; who: ChatWho; onOpen: (who: ChatWho) => void }) {
  const c = theme.colors;
  const agents: ChatWho[] = hasBuild ? ["spec", "build"] : ["spec"];
  return (
    <View style={{ width: 56, alignItems: "center", paddingTop: 14, gap: 14, borderLeftWidth: 1, borderLeftColor: c.border, backgroundColor: c.surface1 }}>
      {agents.map((entry) => {
        const live = chat && chat.who === entry ? chat : null;
        const status = live?.status ?? "none";
        const count = live ? (live.proposal && entry === "spec" ? 1 : 0) + (live.pending ?? 0) : 0;
        const name = entry === "spec" ? "Spec agent" : "Build agent";
        return (
          <Pressable
            key={entry}
            accessibilityRole="button"
            accessibilityLabel={`Open the chat with the ${name.toLowerCase()}${live ? `, ${STATUS_TEXT[status].toLowerCase()}` : ""}${count ? `, ${count} for you` : ""}`}
            onPress={() => onOpen(entry)}
            style={({ hovered }: { pressed: boolean; hovered?: boolean }) => ({ width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center", backgroundColor: hovered ? c.surface0 : c.surface2, opacity: entry === who || hovered ? 1 : 0.6 })}
          >
            <LineIcon name={entry === "spec" ? "pencil" : "git-commit-horizontal"} size={16} color={c.foreground} />
            {live ? (
              <View style={{ position: "absolute", right: -1, bottom: -1, padding: 2, borderRadius: 7, backgroundColor: c.surface1 }}>
                <Dot theme={theme} status={status} />
              </View>
            ) : null}
            {count > 0 ? (
              <View style={{ position: "absolute", right: -6, top: -5, minWidth: 17, height: 17, borderRadius: 9, paddingHorizontal: 4, alignItems: "center", justifyContent: "center", backgroundColor: c.foreground }}>
                <Text style={{ color: c.surface0, fontSize: 10.5, fontWeight: "700" }}>{count}</Text>
              </View>
            ) : null}
          </Pressable>
        );
      })}
    </View>
  );
}
