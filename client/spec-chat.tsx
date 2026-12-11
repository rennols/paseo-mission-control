/**
 * The chat beside a spec. You talk to the spec's own agent (it works with your repo's skills and
 * edits the spec; the change shows here to Accept or Undo) or, while a queued task builds the spec,
 * to that task's agent. What still blocks the spec is pinned on top: Fix and Answer fill the box,
 * and messages go only when you press Send. Permission prompts are answered in Paseo, never here.
 */
import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc, useSubscription } from "@getpaseo/plugin/client";
import { ScrollView } from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, TextInput as RNTextInput, Text, useWindowDimensions, View } from "react-native";
import { specChatSend, specChatWatch, specProposalAccept, specProposalDiscard, type ChatMessage, type ChatWho, type Proposal, type SpecChat, type SpecEntry } from "../shared/specs";
import { changedLines, chatBlocks, inlineRuns, readableLine, settleDraft, withContext } from "./chat-model";
import { FONT, LineIcon, MONO, tint } from "./parts";
import { useLinked } from "./spec-linked";
import { settleItems, type SettleItem } from "./spec-linked-model";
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

const ROW_HOVER = (c: PluginTheme["colors"]) => ({ hovered }: { pressed: boolean; hovered?: boolean }) => ({ backgroundColor: hovered ? tint(c.foreground, 0.06) : "transparent" });

/** A diamond: the owner decides. Shape, not colour alone. */
function Diamond({ color, size = 8 }: { color: string; size?: number }) {
  return <View style={{ width: size, height: size, transform: [{ rotate: "45deg" }], backgroundColor: color, margin: 2 }} />;
}

function SmallButton({ theme, label, icon, onPress, strong = false, disabled = false, accessibilityLabel }: { theme: PluginTheme; label: string; icon?: Parameters<typeof LineIcon>[0]["name"]; onPress: () => void; strong?: boolean; disabled?: boolean; accessibilityLabel?: string }) {
  const c = theme.colors;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ hovered }: { pressed: boolean; hovered?: boolean }) => ({ flexDirection: "row", alignItems: "center", gap: 5, height: 26, paddingHorizontal: 9, borderRadius: 7, borderWidth: strong ? 0 : 1, borderColor: c.border, backgroundColor: strong ? c.foreground : hovered ? tint(c.foreground, 0.06) : "transparent", opacity: disabled ? 0.45 : 1 })}
    >
      {icon ? <LineIcon name={icon} size={12} color={strong ? c.surface0 : c.foreground} /> : null}
      <Text style={{ color: strong ? c.surface0 : c.foreground, fontSize: FONT.meta, fontWeight: "600" }}>{label}</Text>
    </Pressable>
  );
}

/** Agent Markdown: paragraphs, bullets, headings, code; ids as chips that show the part. */
function ChatText({ theme, text, onId }: { theme: PluginTheme; text: string; onId: ((id: string) => void) | null }) {
  const c = theme.colors;
  const runs = (line: string) =>
    inlineRuns(line).map((run, n) =>
      run.kind === "bold" ? (
        <Text key={n} style={{ fontWeight: "700" }}>{run.text}</Text>
      ) : run.kind === "code" ? (
        <Text key={n} style={{ fontFamily: MONO, fontSize: 12, backgroundColor: c.surface2, borderRadius: 4 }}> {run.text} </Text>
      ) : run.kind === "id" ? (
        <Text
          key={n}
          accessibilityRole={onId ? "link" : undefined}
          accessibilityLabel={onId ? `Show ${run.text} in the spec` : undefined}
          onPress={onId ? () => onId(run.text) : undefined}
          style={{ fontFamily: MONO, fontSize: 11.5, color: c.accent, backgroundColor: tint(c.accent, 0.12), borderRadius: 4 }}
        >
          {` ${run.text} `}
        </Text>
      ) : (
        <Text key={n}>{run.text.replace(/(^|\s)_([^_]+)_(?=\s|$|[.,])/g, "$1$2")}</Text>
      ),
    );
  return (
    <View style={{ gap: 7 }}>
      {chatBlocks(text).map((block, n) =>
        block.kind === "code" ? (
          <ScrollView key={n} horizontal style={{ borderRadius: 8, backgroundColor: c.surface2 }} contentContainerStyle={{ padding: 9 }}>
            <Text selectable style={{ color: c.foreground, fontFamily: MONO, fontSize: 12, lineHeight: 17 }}>{block.text}</Text>
          </ScrollView>
        ) : block.kind === "heading" ? (
          <Text key={n} selectable style={{ color: c.foreground, fontSize: FONT.body, fontWeight: "700", lineHeight: 20 }}>{runs(block.text)}</Text>
        ) : block.kind === "bullet" ? (
          <View key={n} style={{ flexDirection: "row", gap: 8, paddingLeft: block.depth * 14 }}>
            <View style={{ width: 4, height: 4, borderRadius: 2, marginTop: 8, backgroundColor: c.foregroundMuted }} />
            <Text selectable style={{ flex: 1, color: c.foreground, fontSize: FONT.body, lineHeight: 20 }}>{runs(block.text)}</Text>
          </View>
        ) : (
          <Text key={n} selectable style={{ color: c.foreground, fontSize: FONT.body, lineHeight: 20 }}>{runs(block.text)}</Text>
        ),
      )}
    </View>
  );
}

/** The agent's tool work between two messages, as one line that opens to what it touched. */
function ToolLine({ theme, message }: { theme: PluginTheme; message: ChatMessage }) {
  const c = theme.colors;
  const [open, setOpen] = useState(false);
  const edited = /Edited/.test(message.text);
  return (
    <View style={{ alignSelf: "flex-start", maxWidth: "100%", gap: 4 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={`${message.text}. ${open ? "Hide" : "Show"} what it touched`}
        onPress={() => setOpen(!open)}
        style={({ hovered }: { pressed: boolean; hovered?: boolean }) => ({ flexDirection: "row", alignItems: "center", gap: 6, height: 26, paddingHorizontal: 9, borderRadius: 7, borderWidth: 1, borderColor: c.border, backgroundColor: hovered ? tint(c.foreground, 0.05) : "transparent" })}
      >
        <LineIcon name={edited ? "pencil" : "search"} size={12} color={c.foregroundMuted} />
        <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta, fontWeight: "600" }}>{message.text}</Text>
        {message.items.length > 0 ? <LineIcon name={open ? "chevron-up" : "chevron-down"} size={12} color={c.foregroundMuted} /> : null}
      </Pressable>
      {open && message.items.length > 0 ? (
        <View style={{ paddingLeft: 10, gap: 2 }}>
          {message.items.map((item) => (
            <Text key={item} numberOfLines={1} style={{ color: c.foregroundMuted, fontFamily: MONO, fontSize: 11.5 }}>{item}</Text>
          ))}
        </View>
      ) : null}
    </View>
  );
}

/** What still blocks the spec, pinned at the top. Fix and Answer fill the box; you press Send. */
function SettleBox({ theme, items, specId, onFill, onId }: { theme: PluginTheme; items: SettleItem[]; specId: string; onFill: (text: string, ref: string | null) => void; onId: (id: string) => void }) {
  const c = theme.colors;
  const [open, setOpen] = useState(true);
  const narrow = useWindowDimensions().width < 500;
  if (items.length === 0) return null;
  const shown = items.slice(0, narrow ? 2 : 4);
  return (
    <View style={{ margin: 12, marginBottom: 0, borderRadius: 10, borderWidth: 1, borderColor: c.border, backgroundColor: c.surface1, overflow: "hidden" }}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => setOpen(!open)} style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 11, height: 34, backgroundColor: tint(c.statusWarning, 0.09) }}>
        <Diamond color={c.statusWarning} />
        <Text style={{ flex: 1, color: c.foreground, fontSize: FONT.body, fontWeight: "600" }}>{items.length} to settle on this spec</Text>
        <LineIcon name={open ? "chevron-up" : "chevron-down"} size={13} color={c.foregroundMuted} />
      </Pressable>
      {open
        ? shown.map((item, n) => (
            <View key={`${item.ref}-${item.label}-${n}`} style={{ flexDirection: "row", alignItems: "center", gap: 9, paddingHorizontal: 11, paddingVertical: 6, borderTopWidth: 1, borderTopColor: c.border }}>
              {item.kind === "decide" ? <Diamond color={c.statusWarning} size={7} /> : <LineIcon name="triangle-alert" size={12} color={c.statusWarning} />}
              {item.ref ? (
                <Pressable accessibilityRole="link" accessibilityLabel={`Show ${item.ref} in the spec`} onPress={() => onId(item.ref as string)}>
                  <Text style={{ color: c.foregroundMuted, fontFamily: MONO, fontSize: 11.5 }}>{item.ref}</Text>
                </Pressable>
              ) : null}
              <Text numberOfLines={1} style={{ flex: 1, color: c.foreground, fontSize: FONT.meta }}>{item.label}</Text>
              <SmallButton theme={theme} label={item.kind === "decide" ? "Answer" : "Fix"} icon={item.kind === "decide" ? "message-square" : "pencil"} accessibilityLabel={`${item.kind === "decide" ? "Answer" : "Fix"} ${item.ref ?? item.label}: put it in the message box`} onPress={() => onFill(settleDraft(specId, item), item.ref)} />
            </View>
          ))
        : null}
      {open && items.length > shown.length ? <Text style={{ paddingHorizontal: 11, paddingVertical: 6, color: c.foregroundMuted, fontSize: FONT.meta, borderTopWidth: 1, borderTopColor: c.border }}>+{items.length - shown.length} more on the page</Text> : null}
    </View>
  );
}

/** The agent's change, small enough to read in the chat: Accept keeps it, Undo puts the copy back. */
function ChangeCard({ theme, specKey, proposal, onReview, onId }: { theme: PluginTheme; specKey: string; proposal: Proposal; onReview: () => void; onId: (id: string) => void }) {
  const c = theme.colors;
  const accept = useRpc(specProposalAccept);
  const discard = useRpc(specProposalDiscard);
  const { busy, run } = useAction();
  const { lines, more } = changedLines(proposal.diff);
  const edit = proposal.kind === "edit";
  return (
    <View accessibilityLabel={`Change to the spec: ${proposal.added} lines added, ${proposal.removed} removed`} style={{ borderRadius: 10, borderWidth: 1, borderColor: tint(c.accent, 0.55), backgroundColor: tint(c.accent, 0.06), padding: 11, gap: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
        <LineIcon name="file-text" size={14} color={c.accent} />
        {proposal.ids.slice(0, 5).map((id) => (
          <Pressable key={id} accessibilityRole="link" accessibilityLabel={`Show ${id} in the spec`} onPress={() => onId(id)} style={{ paddingHorizontal: 5, height: 18, borderRadius: 4, justifyContent: "center", backgroundColor: tint(c.accent, 0.14) }}>
            <Text style={{ color: c.accent, fontFamily: MONO, fontSize: 11 }}>{id}</Text>
          </Pressable>
        ))}
        {proposal.ids.length === 0 ? <Text style={{ color: c.foreground, fontSize: FONT.meta, fontWeight: "600" }}>Change to the spec</Text> : null}
        <View style={{ flex: 1 }} />
        <Text style={{ fontFamily: MONO, fontSize: 11.5 }}>
          <Text style={{ color: c.statusSuccess, fontWeight: "700" }}>+{proposal.added}</Text> <Text style={{ color: c.statusDanger, fontWeight: "700" }}>−{proposal.removed}</Text>
        </Text>
      </View>
      <View style={{ gap: 2 }}>
        {lines.map((line, n) => (
          <Text key={n} numberOfLines={3} style={{ color: c.foreground, fontSize: 12, lineHeight: 17, paddingHorizontal: 4, borderRadius: 3, backgroundColor: line.kind === "add" ? tint(c.statusSuccess, 0.14) : tint(c.statusDanger, 0.12), textDecorationLine: line.kind === "del" ? "line-through" : "none" }}>
            {line.kind === "add" ? "+ " : "− "}
            {readableLine(line.text)}
          </Text>
        ))}
        {more > 0 ? (
          <Pressable accessibilityRole="button" onPress={onReview}>
            <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta, paddingTop: 2 }}>+{more} more lines, see the whole diff</Text>
          </Pressable>
        ) : null}
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
        <SmallButton theme={theme} strong icon="check" label={edit ? "Accept" : "Accept and write"} disabled={busy !== null} onPress={() => void run("accept", () => accept({ key: specKey, proposalId: proposal.id, editedAt: proposal.editedAt }))} />
        <SmallButton theme={theme} icon={edit ? "undo-2" : "x"} label={edit ? "Undo" : "Discard"} accessibilityLabel={edit ? "Undo: put the spec and changelog back as they were before your message" : "Discard"} disabled={busy !== null} onPress={() => void run("discard", () => discard({ key: specKey, proposalId: proposal.id }))} />
        <SmallButton theme={theme} icon="eye" label="Diff" accessibilityLabel="See the whole diff on the page" onPress={onReview} />
        <Text style={{ flex: 1, minWidth: 120, textAlign: "right", color: c.foregroundMuted, fontSize: 11.5 }}>{edit ? "Edited in the file by your skill" : "Not saved yet"}</Text>
      </View>
    </View>
  );
}

export function SpecChatPanel({
  theme,
  spec,
  chat,
  who,
  onWho,
  openAgent,
  onReviewProposal,
  onId = null,
  onClose = null,
}: {
  theme: PluginTheme;
  spec: SpecEntry;
  chat: SpecChat | null;
  who: ChatWho;
  onWho: (who: ChatWho) => void;
  openAgent: ((agentId: string) => void) | null;
  onReviewProposal: () => void;
  /** Shows a spec id (AC-04) on the page. */
  onId?: ((id: string) => void) | null;
  /** Folds the chat back to the agent strip. Null where it can't fold (a phone's Chat tab). */
  onClose?: (() => void) | null;
}) {
  const c = theme.colors;
  const send = useRpc(specChatSend);
  const { busy, run } = useAction();
  const [draft, setDraft] = useState("");
  const [context, setContext] = useState<string | null>(null);
  const input = useRef<{ focus?: () => void } | null>(null);
  const { linked } = useLinked(spec);
  const settle = who === "spec" ? settleItems(spec, linked) : [];
  const specId = spec.meta.specId ?? spec.id;
  const scroller = useRef<{ scrollToEnd?: (options?: { animated?: boolean }) => void } | null>(null);
  const messages = chat?.messages ?? [];
  useEffect(() => {
    const id = setTimeout(() => scroller.current?.scrollToEnd?.({ animated: false }), 0);
    return () => clearTimeout(id);
  }, [messages.length, messages[messages.length - 1]?.text.length, chat?.proposal?.id]);
  useEffect(() => {
    setContext(null);
  }, [spec.key]);
  const status = chat?.status ?? "none";
  const name = who === "spec" ? "Spec agent" : "Build agent";
  const showId = onId ?? (() => undefined);

  function fill(text: string, ref: string | null) {
    setDraft(text);
    setContext(ref);
    setTimeout(() => input.current?.focus?.(), 0);
  }

  async function submit() {
    const text = draft.trim();
    if (!text) return;
    const ok = await run("send", () => send({ key: spec.key, who, text: withContext(text, specId, context) }), true);
    if (ok) {
      setDraft("");
      setContext(null);
    }
  }

  const quick: { label: string; text: string }[] =
    who !== "spec"
      ? []
      : [
          spec.status === "implementing" || spec.status === "done" ? { label: "Review", text: `/flow:spec audit ${specId}` } : { label: "Find gaps", text: `${specId}: read the spec for gaps and conflicts and fix them in the spec.` },
          ...(spec.questions.length > 0 ? [{ label: "Recommend answers", text: `${specId}: recommend an answer for each open question.` }] : []),
          { label: "Tighten AC", text: `${specId}: make every acceptance criterion checkable by a test or a command.` },
        ];

  return (
    <View style={{ flex: 1, minHeight: 0 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, height: 52, borderBottomWidth: 1, borderBottomColor: c.border }}>
        <View accessibilityLabel={`${name}: ${STATUS_TEXT[status]}`} style={{ width: 28, height: 28, borderRadius: 14, backgroundColor: c.surface2, alignItems: "center", justifyContent: "center" }}>
          <LineIcon name={who === "spec" ? "pencil" : "git-commit-horizontal"} size={14} color={c.foreground} />
          <View style={{ position: "absolute", right: -1, bottom: -1, padding: 2, borderRadius: 6, backgroundColor: c.surface0 }}>
            <Dot theme={theme} status={status} />
          </View>
        </View>
        {chat?.hasBuild ? (
          <View accessibilityRole="tablist" style={{ flexDirection: "row", gap: 2, padding: 3, borderRadius: 9, backgroundColor: c.surface2 }}>
            {(["spec", "build"] as const).map((entry) => (
              <Pressable key={entry} accessibilityRole="tab" accessibilityState={{ selected: who === entry }} onPress={() => onWho(entry)} style={{ height: 26, paddingHorizontal: 10, borderRadius: 7, flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: who === entry ? c.surface0 : "transparent" }}>
                <LineIcon name={entry === "spec" ? "pencil" : "git-commit-horizontal"} size={12} color={who === entry ? c.foreground : c.foregroundMuted} />
                <Text style={{ color: who === entry ? c.foreground : c.foregroundMuted, fontSize: FONT.meta, fontWeight: "600" }}>{entry === "spec" ? "Spec agent" : "Build agent"}</Text>
              </Pressable>
            ))}
          </View>
        ) : (
          <View style={{ gap: 1 }}>
            <Text style={{ color: c.foreground, fontSize: FONT.body, fontWeight: "600" }}>{name}</Text>
            <Text style={{ color: c.foregroundMuted, fontSize: 11.5 }}>{STATUS_TEXT[status]}</Text>
          </View>
        )}
        <View style={{ flex: 1 }} />
        {chat?.agentId && openAgent ? (
          <Pressable accessibilityRole="button" accessibilityLabel={`Open the ${name.toLowerCase()} in Paseo`} onPress={() => openAgent(chat.agentId as string)} style={({ hovered }: { pressed: boolean; hovered?: boolean }) => ({ width: 30, height: 30, borderRadius: 8, alignItems: "center", justifyContent: "center", ...ROW_HOVER(c)({ pressed: false, hovered }) })}>
            <LineIcon name="external-link" size={14} color={c.foregroundMuted} />
          </Pressable>
        ) : null}
        {onClose ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Close the chat" onPress={onClose} style={({ hovered }: { pressed: boolean; hovered?: boolean }) => ({ width: 30, height: 30, borderRadius: 8, alignItems: "center", justifyContent: "center", ...ROW_HOVER(c)({ pressed: false, hovered }) })}>
            <LineIcon name="x" size={15} color={c.foregroundMuted} />
          </Pressable>
        ) : null}
      </View>

      <SettleBox theme={theme} items={settle} specId={specId} onFill={fill} onId={showId} />

      <ScrollView ref={scroller as never} style={{ flex: 1 }} contentContainerStyle={{ padding: 14, gap: 12 }}>
        {messages.length === 0 ? (
          <View style={{ gap: 6, paddingTop: 4 }}>
            <Text style={{ color: c.foreground, fontSize: FONT.body, fontWeight: "600" }}>{who === "spec" ? (chat?.agentId ? "No messages yet" : "Chat about this spec") : "No messages yet"}</Text>
            <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta, lineHeight: 18 }}>
              {who === "spec"
                ? "The agent works in the project folder with your repo's own CLAUDE.md and skills. When it edits the spec, the change shows here to Accept or Undo."
                : "Messages wait for the build agent's current turn to end."}
            </Text>
          </View>
        ) : null}
        {messages.map((message) =>
          message.role === "user" ? (
            <View key={message.id} style={{ alignSelf: "flex-end", maxWidth: "88%", paddingHorizontal: 11, paddingVertical: 8, borderRadius: 12, borderBottomRightRadius: 4, backgroundColor: c.surface2 }}>
              <ChatText theme={theme} text={message.text} onId={onId} />
            </View>
          ) : message.role === "tool" ? (
            <ToolLine key={message.id} theme={theme} message={message} />
          ) : (
            <View key={message.id} style={{ alignSelf: "stretch" }}>
              <ChatText theme={theme} text={message.text} onId={onId} />
            </View>
          ),
        )}
        {chat?.proposal && who === "spec" ? <ChangeCard theme={theme} specKey={spec.key} proposal={chat.proposal} onReview={onReviewProposal} onId={showId} /> : null}
        {chat?.pending ? (
          <View style={{ gap: 8, padding: 11, borderRadius: 10, borderWidth: 1, borderColor: tint(c.statusWarning, 0.5), backgroundColor: tint(c.statusWarning, 0.08) }}>
            <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
              <LineIcon name="shield" size={14} color={c.statusWarning} />
              <Text style={{ flex: 1, color: c.foreground, fontSize: FONT.body, fontWeight: "600" }}>{chat.pending === 1 ? "It's asking for a permission" : `It's asking for ${chat.pending} permissions`}</Text>
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Text style={{ flex: 1, color: c.foregroundMuted, fontSize: FONT.meta }}>You answer it in Paseo. Mission Control never approves.</Text>
              {chat.agentId && openAgent ? <SmallButton theme={theme} label="Answer in Paseo" icon="external-link" onPress={() => openAgent(chat.agentId as string)} /> : null}
            </View>
          </View>
        ) : null}
        {status === "working" ? <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta }}>Working…</Text> : null}
        {chat?.error ? <Text style={{ color: c.statusDanger, fontSize: FONT.meta }}>{chat.error}</Text> : null}
      </ScrollView>

      <View style={{ padding: 12, borderTopWidth: 1, borderTopColor: c.border, gap: 8 }}>
        {context ? (
          <View style={{ flexDirection: "row" }}>
            <Pressable accessibilityRole="button" accessibilityLabel={`Remove ${context} from the message`} onPress={() => setContext(null)} style={{ flexDirection: "row", alignItems: "center", gap: 5, height: 22, paddingHorizontal: 7, borderRadius: 6, backgroundColor: tint(c.accent, 0.14) }}>
              <Text style={{ color: c.accent, fontFamily: MONO, fontSize: 11.5 }}>{context}</Text>
              <LineIcon name="x" size={11} color={c.accent} />
            </Pressable>
          </View>
        ) : null}
        <View style={{ borderWidth: 1, borderColor: c.border, borderRadius: 10, backgroundColor: c.surface0 }}>
          <RNTextInput
            ref={input as never}
            accessibilityLabel={`Message to the ${name.toLowerCase()}`}
            value={draft}
            onChangeText={setDraft}
            multiline
            placeholder={who === "spec" ? "Ask for a change…" : "Message the build agent"}
            placeholderTextColor={c.foregroundMuted}
            style={{ minHeight: 56, maxHeight: 180, color: c.foreground, fontSize: FONT.body, lineHeight: 19, padding: 10, textAlignVertical: "top", outlineStyle: "none" } as never}
          />
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, padding: 8, paddingTop: 0, flexWrap: "wrap" }}>
            {quick.map((entry) => (
              <Pressable key={entry.label} accessibilityRole="button" accessibilityLabel={`${entry.label}: put it in the message box`} onPress={() => fill(entry.text, null)} style={({ hovered }: { pressed: boolean; hovered?: boolean }) => ({ height: 24, paddingHorizontal: 8, borderRadius: 6, justifyContent: "center", backgroundColor: hovered ? c.surface2 : tint(c.foreground, 0.05) })}>
                <Text style={{ color: c.foregroundMuted, fontSize: 11.5, fontWeight: "600" }}>{entry.label}</Text>
              </Pressable>
            ))}
            <View style={{ flex: 1 }} />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={status === "working" ? "Send. It waits for the current turn to end" : "Send"}
              accessibilityState={{ disabled: !draft.trim() || busy !== null }}
              disabled={!draft.trim() || busy !== null}
              onPress={() => void submit()}
              style={{ flexDirection: "row", alignItems: "center", gap: 6, height: 28, paddingHorizontal: 11, borderRadius: 7, backgroundColor: c.foreground, opacity: !draft.trim() || busy !== null ? 0.4 : 1 }}
            >
              <LineIcon name="send" size={12} color={c.surface0} />
              <Text style={{ color: c.surface0, fontSize: FONT.body, fontWeight: "600" }}>{busy ? "Sending" : "Send"}</Text>
            </Pressable>
          </View>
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
