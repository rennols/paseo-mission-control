/**
 * Which checkout of a project the Specs tab reads: the main one or a worktree workspace. Picking
 * one is a click that calls `specs.checkout.set`; the server checks the worktree is one Paseo lists
 * for the project. Also the small worktree mark on spec rows and the strip on a spec page.
 */
import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { useToast } from "@getpaseo/plugin/client/ui";
import { ScrollView } from "@getpaseo/plugin/client/ui";
import { useEffect, useState, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { specCheckoutSet, specCompare, type CheckoutRef, type DiffLine, type SpecEntry, type SpecProject } from "../shared/specs";
import { FONT, LineIcon, MONO, tint } from "./parts";

export const WORKTREE = "#8b5cf6";

type Checkout = SpecProject["checkouts"][number];

const STATUS_WORD: Record<NonNullable<Checkout["status"]>, string> = { running: "agent working", attention: "needs you", failed: "failed", done: "done" };

/** What a checkout row says under its name. */
export function checkoutDetail(entry: Checkout): string {
  if (entry.path === null) return "the project's own folder";
  const parts = [entry.status ? STATUS_WORD[entry.status] : null, entry.changed.length === 0 ? "no spec edits" : entry.changed.length === 1 ? "1 spec edited" : `${entry.changed.length} specs edited`];
  return parts.filter(Boolean).join(" · ");
}

/** A small violet mark: this spec reads differently in N other checkouts. */
export function WorktreeMark({ count }: { count: number }) {
  return (
    <View accessibilityLabel={`Edited in ${count === 1 ? "1 other checkout" : `${count} other checkouts`}`} style={{ flexDirection: "row", alignItems: "center", gap: 3, height: 18, paddingHorizontal: 6, borderRadius: 9, backgroundColor: tint(WORKTREE, 0.16) }}>
      <LineIcon name="git-branch" size={10} color={WORKTREE} />
      <Text style={{ color: WORKTREE, fontSize: 10.5, fontWeight: "700", fontVariant: ["tabular-nums"] }}>{count}</Text>
    </View>
  );
}

/**
 * Which checkout the specs are read from, as a switch under the project row: [main] [⎇ worktree]
 * [+N ▾]. The worktree segment is the one you read now, else the one an agent works in. Its blue
 * dot means an agent is working there; the violet count is how many specs it edited. The menu,
 * "Read specs from", lists every checkout. Shown only when the project has worktrees.
 */
export function CheckoutPicker({ theme, project }: { theme: PluginTheme; project: SpecProject }) {
  const c = theme.colors;
  const set = useRpc(specCheckoutSet);
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  if (project.checkouts.length < 2) return null;
  const current = project.checkout;
  const trees = project.checkouts.filter((entry) => entry.path !== null);
  const featured = trees.find((entry) => entry.path === current.path) ?? trees.find((entry) => entry.status === "running") ?? trees.find((entry) => entry.changed.length > 0) ?? trees[0]!;
  const rest = trees.length - 1;
  const pick = (path: string | null) => {
    setOpen(false);
    if (path === current.path) return;
    setBusy(true);
    void set({ projectId: project.id, path })
      .then((result) => {
        if (!result.ok) toast.error(result.message);
      })
      .catch((error: unknown) => toast.error(error instanceof Error ? error.message : String(error)))
      .finally(() => setBusy(false));
  };
  const segment = (on: boolean, label: string, onPress: () => void, children: ReactNode, grow = false) => (
    <Pressable
      accessibilityRole="tab"
      accessibilityState={{ selected: on, busy }}
      accessibilityLabel={label}
      onPress={onPress}
      style={({ hovered }: { pressed: boolean; hovered?: boolean }) => ({ flexDirection: "row", alignItems: "center", gap: 5, height: 24, paddingHorizontal: 8, borderRadius: 6, flexShrink: grow ? 1 : 0, minWidth: 0, backgroundColor: on ? c.surface0 : hovered ? tint(c.foreground, 0.05) : "transparent", borderWidth: on ? 1 : 0, borderColor: on && current.path ? tint(WORKTREE, 0.5) : c.border })}
    >
      {children}
    </Pressable>
  );
  const mainOn = current.path === null;
  const treeOn = current.path !== null && current.path === featured.path;
  return (
    <View style={{ zIndex: open ? 40 : 0, marginLeft: 32, marginRight: 8, marginTop: 1, marginBottom: 5 }}>
      <View accessibilityRole="tablist" accessibilityLabel="Read specs from" style={{ flexDirection: "row", alignItems: "center", gap: 2, padding: 2, borderRadius: 8, backgroundColor: c.surface2, opacity: busy ? 0.6 : 1 }}>
        {segment(mainOn, `Main checkout${project.checkouts[0]?.branch ? `, ${project.checkouts[0].branch}` : ""}`, () => pick(null), (
          <>
            <LineIcon name="folder" size={12} color={mainOn ? c.foreground : c.foregroundMuted} />
            <Text style={{ color: mainOn ? c.foreground : c.foregroundMuted, fontSize: FONT.meta, fontWeight: "600" }}>main</Text>
          </>
        ))}
        {segment(treeOn, `${featured.name}, ${checkoutDetail(featured)}`, () => pick(featured.path), (
          <>
            <LineIcon name="git-branch" size={12} color={WORKTREE} />
            <Text numberOfLines={1} style={{ flexShrink: 1, color: treeOn ? c.foreground : c.foregroundMuted, fontSize: FONT.meta, fontWeight: "600" }}>{featured.name}</Text>
            {featured.status === "running" ? <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: c.accent }} /> : null}
            {featured.changed.length > 0 ? (
              <View style={{ minWidth: 16, height: 16, paddingHorizontal: 4, borderRadius: 8, alignItems: "center", justifyContent: "center", backgroundColor: tint(WORKTREE, 0.2) }}>
                <Text style={{ color: WORKTREE, fontSize: 10.5, fontWeight: "700" }}>{featured.changed.length}</Text>
              </View>
            ) : null}
          </>
        ), true)}
        <View style={{ flex: 1 }} />
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          accessibilityLabel={`Read specs from: ${project.checkouts.length} checkouts`}
          onPress={() => setOpen((now) => !now)}
          style={({ hovered }: { pressed: boolean; hovered?: boolean }) => ({ flexDirection: "row", alignItems: "center", gap: 3, height: 24, paddingHorizontal: 6, borderRadius: 6, backgroundColor: hovered ? tint(c.foreground, 0.06) : "transparent" })}
        >
          {rest > 0 ? <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta, fontWeight: "600" }}>+{rest}</Text> : null}
          <LineIcon name={open ? "chevron-up" : "chevron-down"} size={12} color={c.foregroundMuted} />
        </Pressable>
      </View>
      {open ? (
        <>
          <Pressable accessibilityLabel="Close" onPress={() => setOpen(false)} style={{ position: "fixed" as never, left: 0, top: 0, right: 0, bottom: 0, zIndex: 40 }} />
          <View accessibilityRole="menu" style={{ position: "absolute", top: 32, left: -26, right: 0, zIndex: 41, padding: 5, borderRadius: 10, borderWidth: 1, borderColor: c.border, backgroundColor: c.surface0, shadowColor: "#000", shadowOpacity: 0.22, shadowRadius: 18, shadowOffset: { width: 0, height: 8 } }}>
            <Text style={{ color: c.foregroundMuted, fontSize: 11.5, fontWeight: "600", paddingHorizontal: 9, paddingTop: 5, paddingBottom: 4 }}>Read specs from</Text>
            {project.checkouts.map((entry) => {
              const on = entry.path === current.path;
              return (
                <Pressable
                  key={entry.path ?? "main"}
                  accessibilityRole="menuitem"
                  accessibilityState={{ selected: on }}
                  accessibilityLabel={`${entry.name}${entry.branch ? `, ${entry.branch}` : ""}, ${checkoutDetail(entry)}`}
                  onPress={() => pick(entry.path)}
                  style={({ hovered }: { pressed: boolean; hovered?: boolean }) => ({ flexDirection: "row", alignItems: "center", gap: 10, padding: 9, borderRadius: 7, backgroundColor: on ? c.surface2 : hovered ? tint(c.foreground, 0.05) : "transparent" })}
                >
                  <LineIcon name={entry.path ? "git-branch" : "folder"} size={15} color={entry.path ? WORKTREE : c.foreground} />
                  <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                    <Text numberOfLines={1} style={{ color: c.foreground, fontSize: FONT.body, fontWeight: "600" }}>
                      {entry.name}
                    </Text>
                    <Text numberOfLines={1} style={{ color: c.foregroundMuted, fontSize: 11.5 }}>
                      {entry.branch ? <Text style={{ fontFamily: MONO }}>{entry.branch}</Text> : null}
                      {entry.branch ? " · " : ""}
                      {checkoutDetail(entry)}
                    </Text>
                  </View>
                  {entry.status === "running" ? <View accessibilityLabel="Agent working" style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: c.accent }} /> : null}
                  {on ? <LineIcon name="check" size={14} color={c.foreground} /> : null}
                </Pressable>
              );
            })}
          </View>
        </>
      ) : null}
    </View>
  );
}

type Compared = { ref: CheckoutRef; state: "loading" } | { ref: CheckoutRef; state: "ready"; diff: DiffLine[]; added: number; removed: number } | { ref: CheckoutRef; state: "error"; message: string };

/**
 * When the open spec reads differently in another checkout: a strip that names it, with a switch
 * between this checkout and that version (shown as a diff from this one). Read-only.
 */
export function useWorktreeCompare({ theme, spec, checkout, pad, compact }: { theme: PluginTheme; spec: SpecEntry; checkout: CheckoutRef; pad: number; compact: boolean }): { strip: ReactNode; diff: ReactNode } {
  const c = theme.colors;
  const compare = useRpc(specCompare);
  const [shown, setShown] = useState<Compared | null>(null);
  const [which, setWhich] = useState(0);
  useEffect(() => {
    setShown(null);
    setWhich(0);
  }, [spec.key]);
  const others = spec.elsewhere;
  const other = others[Math.min(which, others.length - 1)];
  if (!other) return { strip: null, diff: null };
  const open = (ref: CheckoutRef) => {
    setShown({ ref, state: "loading" });
    void compare({ key: spec.key, path: ref.path })
      .then((result) => setShown(result.ok ? { ref, state: "ready", diff: result.diff, added: result.added, removed: result.removed } : { ref, state: "error", message: result.message }))
      .catch((error: unknown) => setShown({ ref, state: "error", message: error instanceof Error ? error.message : String(error) }));
  };
  const seg = (label: string, on: boolean, onPress: () => void, icon?: "eye") => (
    <Pressable accessibilityRole="button" accessibilityState={{ selected: on }} onPress={onPress} style={({ hovered }: { pressed: boolean; hovered?: boolean }) => ({ flexDirection: "row", alignItems: "center", gap: 6, height: 28, paddingHorizontal: 10, borderRadius: 7, borderWidth: 1, borderColor: on ? c.foreground : c.border, backgroundColor: on ? c.foreground : hovered ? tint(c.foreground, 0.05) : c.surface0 })}>
      {icon ? <LineIcon name={icon} size={13} color={on ? c.surface0 : c.foreground} /> : null}
      <Text numberOfLines={1} style={{ color: on ? c.surface0 : c.foreground, fontSize: FONT.meta, fontWeight: "600" }}>
        {label}
      </Text>
    </Pressable>
  );
  const here = checkout.path ? checkout.name : checkout.branch ?? "Main checkout";
  const strip = (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 10, flexWrap: "wrap", marginHorizontal: pad, marginTop: 12, paddingVertical: 8, paddingHorizontal: 12, borderRadius: 10, backgroundColor: tint(WORKTREE, 0.1) }}>
      <LineIcon name="git-branch" size={15} color={WORKTREE} />
      <Text style={{ color: c.foreground, fontSize: FONT.body, fontWeight: "700" }}>{other.path ? "Edited in a worktree" : "Reads differently in the main checkout"}</Text>
      {other.path ? (
        <Text numberOfLines={1} style={{ flexShrink: 1, color: c.foregroundMuted, fontSize: FONT.meta }}>
          {other.name}
          {other.branch ? <Text style={{ fontFamily: MONO }}> {other.branch}</Text> : null}
          {others.length > 1 ? ` · ${others.length - 1} more` : ""}
        </Text>
      ) : null}
      {others.length > 1 ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Next checkout" onPress={() => { const next = (which + 1) % others.length; setWhich(next); if (shown) open(others[next] as CheckoutRef); }} style={{ padding: 4 }}>
          <LineIcon name="chevron-right" size={14} color={c.foregroundMuted} />
        </Pressable>
      ) : null}
      <View style={{ flex: 1 }} />
      <View style={{ flexDirection: "row", gap: 6 }}>
        {seg(compact ? "This" : here, shown === null, () => setShown(null))}
        {seg(compact ? "Other" : other.path ? "Worktree version" : "Main version", shown !== null, () => open(other), "eye")}
      </View>
    </View>
  );
  let diff: ReactNode = null;
  if (shown) {
    diff = (
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: pad, paddingTop: 14, gap: 10 }}>
        {shown.state === "loading" ? <Text style={{ color: c.foregroundMuted, fontSize: FONT.body }}>Reading {shown.ref.name}…</Text> : null}
        {shown.state === "error" ? <Text style={{ color: c.statusDanger, fontSize: FONT.body }}>{shown.message}</Text> : null}
        {shown.state === "ready" ? (
          <>
            <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta }}>
              <Text style={{ color: c.statusSuccess, fontWeight: "700" }}>+{shown.added}</Text>  <Text style={{ color: c.statusDanger, fontWeight: "700" }}>−{shown.removed}</Text>  {shown.ref.name} compared with {here}. Read only.
            </Text>
            <View style={{ borderWidth: 1, borderColor: c.border, borderRadius: 10, overflow: "hidden" }}>
              {shown.diff.map((line, index) => (
                <View key={index} style={{ flexDirection: "row", paddingHorizontal: 10, paddingVertical: 1, backgroundColor: line.kind === "add" ? tint(c.statusSuccess, 0.12) : line.kind === "del" ? tint(c.statusDanger, 0.1) : "transparent" }}>
                  <Text style={{ width: 16, color: line.kind === "add" ? c.statusSuccess : line.kind === "del" ? c.statusDanger : c.foregroundMuted, fontFamily: MONO, fontSize: 12.5 }}>{line.kind === "add" ? "+" : line.kind === "del" ? "−" : " "}</Text>
                  <Text selectable style={{ flex: 1, color: line.kind === "same" && line.text.startsWith("… ") ? c.foregroundMuted : c.foreground, fontFamily: MONO, fontSize: 12.5, lineHeight: 19 }}>
                    {line.text || " "}
                  </Text>
                </View>
              ))}
            </View>
          </>
        ) : null}
      </ScrollView>
    );
  }
  return { strip, diff };
}
