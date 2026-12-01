/**
 * The Specs map: each project's specs drawn as chains from their `after:` lines, so you see what
 * waits for what. Pick a spec to open it.
 */
import type { PluginTheme } from "@getpaseo/plugin";
import { ScrollView } from "@getpaseo/plugin/client/ui";
import { Pressable, Text, View } from "react-native";
import { SPEC_STATUS_LABEL, isClosed, type SpecProject } from "../shared/specs";
import { FONT, MONO } from "./parts";
import { SvgBox } from "./queue-board";
import { SpecGlyph, Warn, projectColor, specPalette } from "./spec-parts";
import { MAP_NODE, layoutMap, mapEdgesSvg } from "./specs-art";

export function SpecMap({
  theme,
  projects,
  selected,
  onSelect,
}: {
  theme: PluginTheme;
  projects: SpecProject[];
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
                    const dim = false;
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
            {project.name}: {spec.problems[0]}
          </Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}
