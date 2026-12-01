/**
 * Open questions, answered in one go. Each question shows its answers with the recommended one
 * marked and why; you pick one or write your own, add a note if you like, then "Resolve N and write
 * to spec" writes them: in the template's "Open questions and dependencies" table the row gets
 * Status resolved and the answer in Resolution; in a free-form spec they move to Decisions. "Pick all recommended" fills in the rest.
 * Nothing is written until you press Resolve.
 */
import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { ScrollView } from "@getpaseo/plugin/client/ui";
import { useEffect, useState } from "react";
import { Pressable, TextInput as RNTextInput, Text, View } from "react-native";
import { specAsk, specResolveQuestions, type SpecEntry, type SpecQuestion } from "../shared/specs";
import { FONT, LineIcon, tint } from "./parts";
import { TextButton, useAction } from "./spec-parts";

interface Choice {
  /** Index into options, -1 for your own answer, -2 for none yet. */
  pick: number;
  own: string;
  note: string;
  noteOpen: boolean;
}

export function answerOf(question: SpecQuestion, choice: Choice | undefined): string | null {
  if (!choice) return null;
  if (choice.pick >= 0) return question.options[choice.pick] ?? null;
  return choice.own.trim() || null;
}

export function SpecQuestions({ theme, spec, compact }: { theme: PluginTheme; spec: SpecEntry; compact: boolean }) {
  const c = theme.colors;
  const resolve = useRpc(specResolveQuestions);
  const ask = useRpc(specAsk);
  const { busy, run } = useAction();
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  useEffect(() => setChoices({}), [spec.key, spec.editedAt]);

  const questions = spec.questions;
  const answered = questions.filter((question) => answerOf(question, choices[question.id]) !== null);
  const differs = answered.filter((question) => question.recommended !== null && choices[question.id]?.pick !== question.recommended).length;
  const withRecommendation = questions.filter((question) => question.recommended !== null);
  const blank: Choice = { pick: -2, own: "", note: "", noteOpen: false };
  const set = (id: string, patch: Partial<Choice>) => setChoices((prev) => ({ ...prev, [id]: { ...blank, ...prev[id], ...patch } }));

  if (questions.length === 0) {
    return (
      <View style={{ padding: compact ? 16 : 32, gap: 8 }}>
        <Text style={{ color: c.foreground, fontSize: FONT.title, fontWeight: "600" }}>{spec.template ? "Every row is resolved" : "No open questions"}</Text>
        <Text style={{ color: c.foregroundMuted, fontSize: FONT.body, maxWidth: 520, lineHeight: 20 }}>
          {spec.template
            ? "Open rows of the Open questions and dependencies table show here. The owner approves the spec only when every row is resolved."
            : 'Questions are the list under "Open questions" in the spec. Answers you resolve here move to its Decisions list.'}
        </Text>
      </View>
    );
  }

  return (
    <View style={{ flex: 1, minHeight: 0 }}>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: compact ? 14 : 32, paddingTop: 18, gap: 14, maxWidth: 840 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <Text style={{ color: c.foreground, fontSize: 17, fontWeight: "650" as never, flex: 1 }}>
            {spec.template ? (questions.length === 1 ? "1 open row" : `${questions.length} open rows`) : questions.length === 1 ? "1 open question" : `${questions.length} open questions`}
          </Text>
          {withRecommendation.length > 0 ? (
            <TextButton
              theme={theme}
              icon="check"
              label="Pick all recommended"
              onPress={() => {
                for (const question of withRecommendation) if (answerOf(question, choices[question.id]) === null) set(question.id, { pick: question.recommended as number });
              }}
            />
          ) : null}
          {withRecommendation.length < questions.length ? (
            <TextButton theme={theme} icon="message-square" label="Ask the agent to recommend" onPress={() => void run("recommend", () => ask({ key: spec.key, ask: "recommend" }))} disabled={busy !== null} />
          ) : null}
        </View>
        {questions.map((question, index) => {
          const choice = choices[question.id];
          const answer = answerOf(question, choice);
          return (
            <View key={question.id} style={{ gap: 10, paddingVertical: 14, borderTopWidth: index === 0 ? 0 : 1, borderTopColor: c.border }}>
              <View style={{ flexDirection: "row", gap: 10, alignItems: "flex-start" }}>
                <View style={{ width: 22, height: 22, borderRadius: 11, alignItems: "center", justifyContent: "center", backgroundColor: answer ? c.statusSuccess : c.surface2 }}>
                  {answer ? <LineIcon name="check" size={13} color={c.surface0} /> : question.dependency ? <LineIcon name="lock" size={11} color={c.foregroundMuted} /> : <Text style={{ color: c.foregroundMuted, fontSize: 12, fontWeight: "700" }}>{index + 1}</Text>}
                </View>
                {spec.template && question.id.length <= 8 ? <Text style={{ color: c.foregroundMuted, fontSize: 13, fontWeight: "600", lineHeight: 22 }}>{question.id}</Text> : null}
                <Text style={{ flex: 1, color: c.foreground, fontSize: 15, fontWeight: "600", lineHeight: 22 }}>{question.text}</Text>
              </View>
              <View style={{ paddingLeft: 32, gap: 7 }}>
                {question.options.map((option, at) => {
                  const on = choice?.pick === at;
                  const recommended = question.recommended === at;
                  return (
                    <Pressable
                      key={`${at}-${option}`}
                      accessibilityRole="radio"
                      accessibilityState={{ selected: on }}
                      accessibilityLabel={`${option}${recommended ? ", recommended" : ""}`}
                      onPress={() => set(question.id, { pick: on ? -2 : at })}
                      style={({ hovered }: { pressed: boolean; hovered?: boolean }) => ({ flexDirection: "row", gap: 10, alignItems: "flex-start", padding: 10, borderRadius: 9, borderWidth: 1, borderColor: on ? c.foreground : c.border, backgroundColor: on ? c.surface2 : hovered ? tint(c.foreground, 0.03) : "transparent" })}
                    >
                      <View style={{ width: 16, height: 16, marginTop: 2, borderRadius: 8, borderWidth: on ? 5 : 1.5, borderColor: on ? c.foreground : c.foregroundMuted }} />
                      <View style={{ flex: 1, gap: 3 }}>
                        <View style={{ flexDirection: "row", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                          <Text style={{ color: c.foreground, fontSize: FONT.row }}>{option}</Text>
                          {recommended ? (
                            <View style={{ flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 7, height: 20, borderRadius: 10, backgroundColor: tint(c.statusSuccess, 0.14) }}>
                              <LineIcon name="check" size={11} color={c.statusSuccess} />
                              <Text style={{ color: c.statusSuccess, fontSize: 11.5, fontWeight: "600" }}>Recommended</Text>
                            </View>
                          ) : null}
                        </View>
                        {recommended && question.reason ? <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta, lineHeight: 17 }}>{question.reason}</Text> : null}
                      </View>
                    </Pressable>
                  );
                })}
                <Pressable
                  accessibilityRole="radio"
                  accessibilityState={{ selected: choice?.pick === -1 }}
                  accessibilityLabel="Write your own answer"
                  onPress={() => set(question.id, { pick: -1 })}
                  style={{ flexDirection: "row", gap: 10, alignItems: "center", padding: choice?.pick === -1 ? 8 : 10, borderRadius: 9, borderWidth: 1, borderStyle: "dashed", borderColor: choice?.pick === -1 ? c.foreground : c.border }}
                >
                  <View style={{ width: 16, height: 16, borderRadius: 8, borderWidth: choice?.pick === -1 ? 5 : 1.5, borderColor: choice?.pick === -1 ? c.foreground : c.foregroundMuted }} />
                  {choice?.pick === -1 ? (
                    <RNTextInput
                      autoFocus
                      accessibilityLabel="Your answer"
                      value={choice.own}
                      onChangeText={(own) => set(question.id, { own })}
                      placeholder="Your answer"
                      placeholderTextColor={c.foregroundMuted}
                      style={{ flex: 1, color: c.foreground, fontSize: FONT.row, paddingVertical: 2, outlineStyle: "none" } as never}
                    />
                  ) : (
                    <Text style={{ color: c.foregroundMuted, fontSize: FONT.row }}>{question.options.length === 0 ? "Write the answer" : "Something else"}</Text>
                  )}
                </Pressable>
                {choice?.noteOpen ? (
                  <RNTextInput
                    accessibilityLabel="Note for the decision"
                    value={choice.note}
                    onChangeText={(note) => set(question.id, { note })}
                    placeholder="Note, written beside the decision"
                    placeholderTextColor={c.foregroundMuted}
                    multiline
                    style={{ minHeight: 40, color: c.foreground, fontSize: FONT.body, padding: 9, borderWidth: 1, borderColor: c.border, borderRadius: 8, outlineStyle: "none" } as never}
                  />
                ) : (
                  <Pressable accessibilityRole="button" onPress={() => set(question.id, { noteOpen: true })} style={{ alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: 5, paddingVertical: 2 }}>
                    <LineIcon name="plus" size={12} color={c.foregroundMuted} />
                    <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta }}>Add a note</Text>
                  </Pressable>
                )}
              </View>
            </View>
          );
        })}
      </ScrollView>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10, flexWrap: "wrap", paddingHorizontal: compact ? 14 : 32, paddingVertical: 12, borderTopWidth: 1, borderTopColor: c.border, backgroundColor: c.surface1 }}>
        <View style={{ flex: 1, minWidth: 160, gap: 2 }}>
          <Text style={{ color: c.foreground, fontSize: FONT.body, fontWeight: "600" }}>
            {answered.length} of {questions.length} answered
          </Text>
          {differs > 0 ? <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta }}>{differs === 1 ? "1 differs from the recommendation" : `${differs} differ from the recommendation`}</Text> : null}
        </View>
        <TextButton theme={theme} label="Clear" onPress={() => setChoices({})} disabled={answered.length === 0} />
        <TextButton
          theme={theme}
          strong
          icon="check"
          label={answered.length === 0 ? "Resolve and write to spec" : `Resolve ${answered.length} and write to spec`}
          disabled={answered.length === 0 || busy !== null}
          onPress={() =>
            void run("resolve", () =>
              resolve({
                projectId: spec.projectId,
                path: spec.path,
                editedAt: spec.editedAt,
                answers: answered.map((question) => ({ questionId: question.id, answer: answerOf(question, choices[question.id]) as string, note: choices[question.id]?.note ?? "" })),
              }),
            ).then((ok) => {
              if (ok) setChoices({});
            })
          }
        />
      </View>
    </View>
  );
}
