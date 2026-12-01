/**
 * Mission Control, Queue tab: the Add task form, and the board (./queue-board.tsx) with plans,
 * tasks, slots and the overnight report. Queue a plan is in ./plan-view.tsx.
 * Renders what the server pushes on `queue.watch`; every action is one RPC from a click.
 * The queue is per host: it shows and starts tasks on the host this screen is open on.
 */
import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc, useSubscription, type PluginScreenProps } from "@getpaseo/plugin/client";
import { TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { addTask, queueWatch, type Choice, type QueueSnapshot } from "../shared/queue";
import { PlanForm } from "./plan-view";
import { QueueBoard } from "./queue-board";
import { Button, FONT, ScreenState, SectionHeader, cardStyle } from "./parts";

type ActionResult = { ok: boolean; message: string };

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

function ChoiceChips({
  theme,
  label,
  choices,
  value,
  onChange,
}: {
  theme: PluginTheme;
  label: string;
  choices: Choice[];
  value: string | null;
  onChange: (key: string) => void;
}) {
  return (
    <View style={{ gap: 6 }}>
      <Text style={{ color: theme.colors.foreground, fontSize: FONT.body, fontWeight: "600" }}>{label}</Text>
      <View accessibilityRole="radiogroup" accessibilityLabel={label} style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        {choices.map((choice) => {
          const active = choice.key === value;
          return (
            <Pressable
              key={choice.key}
              accessibilityRole="radio"
              accessibilityState={{ selected: active }}
              accessibilityLabel={choice.detail ? `${choice.label}, ${choice.detail}` : choice.label}
              onPress={() => onChange(choice.key)}
              style={{
                minHeight: 32,
                justifyContent: "center",
                paddingHorizontal: 10,
                paddingVertical: 4,
                borderRadius: 8,
                borderWidth: 1,
                borderColor: active ? theme.colors.foregroundMuted : theme.colors.border,
                backgroundColor: active ? theme.colors.surface2 : "transparent",
                maxWidth: "100%",
              }}
            >
              <Text style={{ color: theme.colors.foreground, fontSize: FONT.meta, fontWeight: active ? "600" : "400" }} numberOfLines={1}>
                {active ? "✓ " : ""}
                {choice.label}
              </Text>
              {choice.detail ? (
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }} numberOfLines={1}>
                  {choice.detail}
                </Text>
              ) : null}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

function AddTaskForm({ theme, snapshot, onDone }: { theme: PluginTheme; snapshot: QueueSnapshot; onDone: () => void }) {
  const add = useRpc(addTask);
  const { busy, run } = useAction();
  const [prompt, setPrompt] = useState("");
  const [title, setTitle] = useState("");
  const [baseRef, setBaseRef] = useState("");
  const [project, setProject] = useState<string | null>(snapshot.projects.length === 1 ? (snapshot.projects[0]?.key ?? null) : null);
  const [profile, setProfile] = useState<string | null>(snapshot.profiles[0]?.key ?? null);

  useEffect(() => {
    if (project === null && snapshot.projects.length === 1) setProject(snapshot.projects[0]?.key ?? null);
    if (profile === null && snapshot.profiles.length > 0) setProfile(snapshot.profiles[0]?.key ?? null);
  }, [snapshot.projects, snapshot.profiles, project, profile]);

  const input = {
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: FONT.body,
    color: theme.colors.foreground,
    backgroundColor: theme.colors.surface0,
  };
  const label = { color: theme.colors.foreground, fontSize: FONT.body, fontWeight: "600" as const };
  const note = { color: theme.colors.foregroundMuted, fontSize: FONT.meta, lineHeight: 17 };
  const ready = prompt.trim().length > 0 && project !== null && profile !== null;

  return (
    <View style={{ ...cardStyle(theme), gap: 10 }}>
      <SectionHeader theme={theme} title="New task" />
      <Text style={label}>Prompt</Text>
      <TextInput
        accessibilityLabel="Task prompt"
        multiline
        value={prompt}
        onChangeText={setPrompt}
        placeholder="What should the agent do?"
        placeholderTextColor={theme.colors.foregroundMuted}
        style={[input, { minHeight: 90, textAlignVertical: "top" }]}
      />
      <Text style={label}>Title (optional)</Text>
      <TextInput
        accessibilityLabel="Task title"
        value={title}
        onChangeText={setTitle}
        placeholder="From the prompt's first line"
        placeholderTextColor={theme.colors.foregroundMuted}
        style={input}
      />
      {snapshot.projects.length === 0 ? (
        <Text style={note}>No git projects on {snapshot.hostLabel} yet. Open a project in Paseo first.</Text>
      ) : (
        <ChoiceChips theme={theme} label="Project" choices={snapshot.projects} value={project} onChange={setProject} />
      )}
      <ChoiceChips theme={theme} label="Agent profile" choices={snapshot.profiles} value={profile} onChange={setProfile} />
      <Text style={label}>Branch off (optional)</Text>
      <TextInput
        accessibilityLabel="Base branch"
        value={baseRef}
        onChangeText={setBaseRef}
        placeholder="The project's current branch"
        placeholderTextColor={theme.colors.foregroundMuted}
        autoCapitalize="none"
        autoCorrect={false}
        style={input}
      />
      <Text style={note}>Starts in a new worktree when a slot is free. It is a new branch; nothing is pushed until you open a PR from the Review inbox.</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        <Button
          theme={theme}
          primary
          label="Add to queue"
          busy={busy === "add"}
          disabled={!ready}
          onPress={() =>
            void run("add", () =>
              add({
                prompt: prompt.trim(),
                ...(title.trim() ? { title: title.trim() } : {}),
                projectKey: project as string,
                profileKey: profile as string,
                ...(baseRef.trim() ? { baseRef: baseRef.trim() } : {}),
              }),
            ).then((ok) => {
              if (ok) {
                setPrompt("");
                setTitle("");
                setBaseRef("");
                onDone();
              }
            })
          }
        />
        <Button theme={theme} label="Cancel" onPress={onDone} />
      </View>
    </View>
  );
}

export function QueueScreen({ theme, layout, navigation, host, onOpenInbox }: PluginScreenProps & { onOpenInbox?: () => void }) {
  const [snapshot, setSnapshot] = useState<QueueSnapshot | null>(null);
  const [adding, setAdding] = useState<"task" | "plan" | null>(null);
  const subscription = useSubscription(queueWatch, {}, setSnapshot);

  if (!snapshot) {
    return <ScreenState theme={theme} hostLabel={host.label} error={subscription.status === "error" ? subscription.error.message : null} />;
  }
  const openChat = navigation ? (agentId: string) => navigation.openAgent({ agentId }) : null;
  const form =
    adding === "task" ? (
      <AddTaskForm theme={theme} snapshot={snapshot} onDone={() => setAdding(null)} />
    ) : adding === "plan" ? (
      <PlanForm theme={theme} snapshot={snapshot} onDone={() => setAdding(null)} />
    ) : null;
  return (
    <QueueBoard
      theme={theme}
      compact={layout.compact}
      snapshot={snapshot}
      hostId={host.id}
      onOpenChat={openChat}
      onOpenInbox={onOpenInbox ?? null}
      onAdd={setAdding}
      form={form}
    />
  );
}
