import { describe, expect, it } from "vitest";
import { MAP_NODE, layoutMap, mapEdgesSvg, specGlyphSvg, storyDotsSvg, warnSvg, type SpecPalette } from "../client/specs-art";

const P: SpecPalette = { draft: "#999", approved: "#111", implementing: "#0a0", review: "#a80", done: "#0b0", cancelled: "#777", warn: "#c80", line: "#ddd", doneLine: "#8c8", bg: "#fff", onFill: "#fff" };

describe("specs art", () => {
  it("draws a distinct shape per status", () => {
    const shapes = (["draft", "approved", "implementing", "review", "done", "cancelled"] as const).map((status) => specGlyphSvg(P, status, 16));
    expect(new Set(shapes).size).toBe(6);
    expect(shapes[0]).toContain("stroke-dasharray");
    expect(shapes[4]).toContain("<path");
    expect(warnSvg(P, 14)).toContain(P.warn);
  });

  it("caps story dots at 8", () => {
    const eight = storyDotsSvg(P, 8, "approved");
    expect(storyDotsSvg(P, 20, "approved").width).toBe(eight.width);
    expect(storyDotsSvg(P, 3, "done").svg.match(/<circle/g)?.length).toBe(3);
  });

  it("lays out the map by depth and survives cycles", () => {
    const nodes = [
      { key: "a", waitsFor: [] },
      { key: "b", waitsFor: ["a"] },
      { key: "c", waitsFor: ["b"] },
      { key: "d", waitsFor: ["b"] },
      { key: "x", waitsFor: ["y"] },
      { key: "y", waitsFor: ["x"] },
    ];
    const { places, width } = layoutMap(nodes);
    const col = (key: string) => places.find((place) => place.key === key)?.col;
    expect([col("a"), col("b"), col("c"), col("d")]).toEqual([0, 1, 2, 2]);
    expect(places.find((place) => place.key === "d")?.row).toBe(1);
    expect(width).toBe(3 * MAP_NODE.W + 2 * MAP_NODE.gapX);
    const svg = mapEdgesSvg(P, nodes, places, width, 200, new Set(["a"]));
    expect(svg.match(/<path/g)?.length).toBe(5);
    expect(svg).toContain(P.doneLine);
  });
});
