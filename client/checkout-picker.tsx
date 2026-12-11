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

/** The project's checkout as a pill; pressing it lists the others. Shown only when there are worktrees. */
export function CheckoutPicker({ theme, project }: { theme: PluginTheme; project: SpecProject }) {
  const c = theme.colors;
  const set = useRpc(specCheckoutSet);
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  if (project.checkouts.length < 2) return null;
  const current = project.checkout;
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
  return (
    <View style={{ zIndex: open ? 40 : 0, marginHorizontal: 6, marginTop: 2, marginBottom: 4 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open, busy }}
        accessibilityLabel={`Reading ${current.name}${current.branch ? ` on ${current.branch}` : ""}. Pick another checkout`}
        onPress={() => setOpen((now) => !now)}
        style={({ hovered }: { pressed: boolean; hovered?: boolean }) => ({ flexDirection: "row", alignItems: "center", gap: 7, height: 30, paddingHorizontal: 9, borderRadius: 8, borderWidth: 1, borderColor: current.path ? tint(WORKTREE, 0.55) : c.border, backgroundColor: current.path ? tint(WORKTREE, 0.1) : hovered ? tint(c.foreground, 0.04) : c.surface0, opacity: busy ? 0.6 : 1 })}
      >
        <LineIcon name={current.path ? "git-branch" : "folder"} size={13} color={current.path ? WORKTREE : c.foregroundMuted} />
        <Text numberOfLines={1} style={{ flexShrink: 1, color: c.foreground, fontSize: FONT.meta, fontWeight: "600" }}>
          {current.path ? current.name : "Main checkout"}
        </Text>
        {current.branch ? (
          <Text numberOfLines={1} style={{ flexShrink: 1, color: c.foregroundMuted, fontFamily: MONO, fontSize: 11 }}>
            {current.branch}
          </Text>
        ) : null}
        <View style={{ flex: 1 }} />
        <Text style={{ color: c.foregroundMuted, fontSize: 11 }}>{project.checkouts.length - 1} worktree{project.checkouts.length === 2 ? "" : "s"}</Text>
        <LineIcon name={open ? "chevron-up" : "chevron-down"} size={13} color={c.foregroundMuted} />
      </Pressable>
      {open ? (
        <>
          <Pressable accessibilityLabel="Close" onPress={() => setOpen(false)} style={{ position: "fixed" as never, left: 0, top: 0, right: 0, bottom: 0, zIndex: 40 }} />
          <View accessibilityRole="menu" style={{ position: "absolute", top: 34, left: 0, right: 0, zIndex: 41, padding: 5, borderRadius: 10, borderWidth: 1, borderColor: c.border, backgroundColor: c.surface0, shadowColor: "#000", shadowOpacity: 0.22, shadowRadius: 18, shadowOffset: { width: 0, height: 8 } }}>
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
