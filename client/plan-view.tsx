/**
 * Queue tab, plans: the Queue a plan form (pick a spec folder, preview, queue). Plans themselves
 * are drawn by ./queue-board.tsx. The preview reads the folder and queues nothing.
 */
import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { addPlan, previewPlan, type Choice, type PlanPreview, type QueueSnapshot } from "../shared/queue";
import { Button, FONT, SectionHeader, cardStyle } from "./parts";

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

function Chip({ theme, label, active, onPress, accessibilityLabel }: { theme: PluginTheme; label: string; active: boolean; onPress: () => void; accessibilityLabel: string }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      style={{
        minHeight: 32,
        justifyContent: "center",
        paddingHorizontal: 10,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: active ? theme.colors.foregroundMuted : theme.colors.border,
        backgroundColor: active ? theme.colors.surface2 : "transparent",
      }}
    >
      <Text style={{ color: theme.colors.foreground, fontSize: FONT.meta, fontWeight: active ? "600" : "400" }}>
        {active ? "✓ " : ""}
        {label}
      </Text>
    </Pressable>
  );
}

function Choices({ theme, label, choices, value, onChange }: { theme: PluginTheme; label: string; choices: Choice[]; value: string | null; onChange: (key: string) => void }) {
  return (
    <View style={{ gap: 6 }}>
      <Text style={{ color: theme.colors.foreground, fontSize: FONT.body, fontWeight: "600" }}>{label}</Text>
      <View accessibilityRole="radiogroup" accessibilityLabel={label} style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        {choices.map((choice) => (
          <Chip
            key={choice.key}
            theme={theme}
            label={choice.label}
            active={choice.key === value}
            onPress={() => onChange(choice.key)}
            accessibilityLabel={choice.detail ? `${choice.label}, ${choice.detail}` : choice.label}
          />
        ))}
      </View>
    </View>
  );
}

export function PlanForm({ theme, snapshot, onDone }: { theme: PluginTheme; snapshot: QueueSnapshot; onDone: () => void }) {
  const preview = useRpc(previewPlan);
  const add = useRpc(addPlan);
  const toast = useToast();
  const { busy, run } = useAction();
  const [folder, setFolder] = useState("specs");
  const [baseRef, setBaseRef] = useState("");
  const [project, setProject] = useState<string | null>(snapshot.projects.length === 1 ? (snapshot.projects[0]?.key ?? null) : null);
  const [profile, setProfile] = useState<string | null>(snapshot.profiles[0]?.key ?? null);
  const [shown, setShown] = useState<PlanPreview | null>(null);
  const [reading, setReading] = useState(false);

  useEffect(() => {
    if (project === null && snapshot.projects.length === 1) setProject(snapshot.projects[0]?.key ?? null);
    if (profile === null && snapshot.profiles.length > 0) setProfile(snapshot.profiles[0]?.key ?? null);
  }, [snapshot.projects, snapshot.profiles, project, profile]);
  // Any change to the inputs makes the preview stale.
  useEffect(() => setShown(null), [folder, baseRef, project, profile]);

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
  const ready = folder.trim().length > 0 && project !== null && profile !== null;
  const form = () => ({ projectKey: project as string, profileKey: profile as string, folder: folder.trim(), ...(baseRef.trim() ? { baseRef: baseRef.trim() } : {}) });

  async function readFolder(): Promise<void> {
    setReading(true);
    try {
      setShown(await preview(form()));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setReading(false);
    }
  }

  return (
    <View style={{ ...cardStyle(theme), gap: 10 }}>
      <SectionHeader theme={theme} title="Queue a plan" />
      <Text style={note}>
        Each .md file in the folder becomes one task, in file name order. A spec waits for the one before it unless its front matter says otherwise, for example
        {" "}<Text style={{ fontWeight: "600" }}>after: 01, 02</Text> or <Text style={{ fontWeight: "600" }}>after: none</Text>.
      </Text>
      {snapshot.projects.length === 0 ? (
        <Text style={note}>No git projects on {snapshot.hostLabel} yet. Open a project in Paseo first.</Text>
      ) : (
        <Choices theme={theme} label="Project" choices={snapshot.projects} value={project} onChange={setProject} />
      )}
      <Text style={label}>Spec folder</Text>
      <TextInput
        accessibilityLabel="Spec folder, inside the project"
        value={folder}
        onChangeText={setFolder}
        placeholder="specs"
        placeholderTextColor={theme.colors.foregroundMuted}
        autoCapitalize="none"
        autoCorrect={false}
        style={input}
      />
      <Choices theme={theme} label="Agent profile" choices={snapshot.profiles} value={profile} onChange={setProfile} />
      <Text style={label}>First spec branches off (optional)</Text>
      <TextInput
        accessibilityLabel="Base branch for the first spec"
        value={baseRef}
        onChangeText={setBaseRef}
        placeholder="The project's current branch"
        placeholderTextColor={theme.colors.foregroundMuted}
        autoCapitalize="none"
        autoCorrect={false}
        style={input}
      />

      {shown ? <PreviewList theme={theme} preview={shown} /> : null}

      <Text style={note}>
        A spec starts when the specs it waits for finished with no failed checks, and branches off the last one's branch, so its PR stacks on it. If one fails, only the specs
        after it wait.
      </Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {shown?.ok ? (
          <Button
            theme={theme}
            primary
            label={`Queue ${shown.specs.length} spec${shown.specs.length === 1 ? "" : "s"}`}
            busy={busy === "add"}
            onPress={() =>
              void run("add", () => add(form())).then((ok) => {
                if (ok) onDone();
              })
            }
          />
        ) : (
          <Button theme={theme} primary label="Preview" busy={reading} disabled={!ready} onPress={() => void readFolder()} accessibilityLabel="Read the folder and preview the plan" />
        )}
        <Button theme={theme} label="Cancel" onPress={onDone} />
      </View>
    </View>
  );
}

function PreviewList({ theme, preview }: { theme: PluginTheme; preview: PlanPreview }) {
  const muted = { color: theme.colors.foregroundMuted, fontSize: FONT.meta, lineHeight: 17 };
  return (
    <View style={{ gap: 6 }} accessibilityLabel={`Preview of ${preview.specs.length} specs in ${preview.folder}`}>
      {preview.message ? (
        <Text style={{ color: theme.colors.statusDanger, fontSize: FONT.meta, lineHeight: 17 }} accessibilityRole="alert">
          ⚠ {preview.message}
        </Text>
      ) : null}
      {preview.specs.map((spec) => (
        <View key={spec.file} style={{ paddingVertical: 6, borderTopWidth: 1, borderTopColor: theme.colors.border, gap: 2 }}>
          <Text style={{ color: theme.colors.foreground, fontSize: FONT.body }} numberOfLines={2}>
            <Text style={{ fontWeight: "600" }}>{spec.step}</Text> · {spec.title}
          </Text>
          <Text style={muted} numberOfLines={2}>
            {[spec.after.length > 0 ? `after ${spec.after.join(", ")}` : "starts first", spec.file, spec.committed ? null : "not committed: text goes in the prompt"].filter(Boolean).join(" · ")}
          </Text>
        </View>
      ))}
      {preview.warnings.map((warning) => (
        <Text key={warning} style={[muted, { color: theme.colors.foreground }]}>
          ⚠ {warning}
        </Text>
      ))}
    </View>
  );
}

