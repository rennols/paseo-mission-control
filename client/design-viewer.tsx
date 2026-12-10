/**
 * The design previewer: a spec's mockups as large tiles, and a full-page viewer with the other
 * mockups beside it, ‹ › between them, Desktop / Tablet / 360 widths for HTML, and Fit or 100 %.
 *
 * Files come only through the specs.design.file RPC, which reads image and HTML files the spec
 * names, inside the project, up to 4 MB. HTML runs in Paseo's sandboxed HtmlFrame: no network,
 * no storage, no navigation. Nothing here writes.
 */
import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import * as HostUi from "@getpaseo/plugin/client/ui";
import { ScrollView } from "@getpaseo/plugin/client/ui";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Image, Pressable, Text, View } from "react-native";
import { specDesignFile, type DesignFrame, type SpecEntry } from "../shared/specs";
import { FONT, LineIcon, MONO, tint } from "./parts";
import { IdChip } from "./spec-parts";

type Hover = { pressed: boolean; hovered?: boolean };
type Loaded = { dataUrl: string | null; html: string | null; message: string };

/** A viewer width for HTML mockups. Images always show as drawn. */
export type Device = "desktop" | "tablet" | "phone";
export const DEVICE: Record<Device, { width: number; height: number; label: string; icon: "monitor" | "tablet" | "smartphone" }> = {
  desktop: { width: 1440, height: 900, label: "Desktop", icon: "monitor" },
  tablet: { width: 834, height: 1112, label: "Tablet", icon: "tablet" },
  phone: { width: 360, height: 780, label: "360", icon: "smartphone" },
};

// One read per file and spec version, shared by the tiles and the viewer.
const cache = new Map<string, Promise<Loaded>>();

function useDesignFile(spec: SpecEntry, frame: DesignFrame): Loaded | null {
  const read = useRpc(specDesignFile);
  const [file, setFile] = useState<Loaded | null>(null);
  const key = `${spec.key}|${spec.editedAt}|${frame.path}`;
  useEffect(() => {
    if (!frame.exists || frame.kind === "other") {
      setFile({ dataUrl: null, html: null, message: frame.exists ? "Open it in Paseo to see it." : "File missing" });
      return;
    }
    let live = true;
    setFile(null);
    let pending = cache.get(key);
    if (!pending) {
      pending = read({ key: spec.key, path: frame.path })
        .then((result) => ({ dataUrl: result.dataUrl, html: result.html, message: result.message }))
        .catch((caught: unknown) => ({ dataUrl: null, html: null, message: caught instanceof Error ? caught.message : String(caught) }));
      cache.set(key, pending);
      if (cache.size > 64) cache.delete(cache.keys().next().value as string);
    }
    void pending.then((loaded) => live && setFile(loaded));
    return () => {
      live = false;
    };
    // `read` is stable for the screen's life.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, frame.exists, frame.kind]);
  return file;
}

const Frame = (HostUi as { HtmlFrame?: (props: { html: string; autoHeight?: false; height?: number; scrollEnabled?: boolean; fill?: boolean }) => ReactNode }).HtmlFrame;

/** The file's short kind for the tile tag: HTML, PNG, SVG… */
export function kindWord(frame: DesignFrame): string {
  if (frame.kind === "html") return "HTML";
  const ext = (frame.path.split(".").pop() ?? "").toUpperCase();
  return ext === "JPEG" ? "JPG" : ext || "FILE";
}

function Placeholder({ theme, text, warn = false }: { theme: PluginTheme; text: string; warn?: boolean }) {
  const c = theme.colors;
  return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 6, padding: 12 }}>
      <LineIcon name={warn ? "triangle-alert" : "panels-top-left"} size={18} color={warn ? c.statusWarning : c.foregroundMuted} />
      <Text style={{ color: warn ? c.statusWarning : c.foregroundMuted, fontSize: FONT.meta, textAlign: "center" }}>{text}</Text>
    </View>
  );
}

/**
 * The mockup drawn into a box `width` × `height`. HTML is laid out at the device width and scaled
 * down to fit (never up), so a tile shows the whole desktop screen, not its top-left corner.
 */
export function DesignCanvas({ theme, spec, frame, width, height, device = "desktop", scale = "fit", interactive = false }: { theme: PluginTheme; spec: SpecEntry; frame: DesignFrame; width: number; height: number; device?: Device; scale?: "fit" | "actual"; interactive?: boolean }) {
  const c = theme.colors;
  const file = useDesignFile(spec, frame);
  const [natural, setNatural] = useState<{ width: number; height: number } | null>(null);
  useEffect(() => {
    setNatural(null);
    if (!file?.dataUrl) return;
    Image.getSize(file.dataUrl, (w, h) => setNatural({ width: w, height: h }), () => setNatural(null));
  }, [file?.dataUrl]);
  if (width <= 0 || height <= 0) return null;
  if (!file) return <Placeholder theme={theme} text="Loading…" />;
  if (file.dataUrl) {
    if (scale === "actual" && natural) {
      return (
        <ScrollView horizontal style={{ width, height }} contentContainerStyle={{ minWidth: width, justifyContent: "center" }}>
          <ScrollView style={{ height }} contentContainerStyle={{ minHeight: height, justifyContent: "center", alignItems: "center", padding: 16 }}>
            <Image source={{ uri: file.dataUrl }} accessibilityLabel={frame.path} style={{ width: natural.width, height: natural.height }} />
          </ScrollView>
        </ScrollView>
      );
    }
    return <Image source={{ uri: file.dataUrl }} resizeMode="contain" accessibilityLabel={frame.path} style={{ width, height }} />;
  }
  if (file.html && Frame) {
    const size = DEVICE[device];
    // The device's own screen height; longer pages scroll inside the frame in the viewer.
    const frameHeight = size.height;
    const fit = Math.min(1, width / size.width, height / frameHeight);
    const k = scale === "actual" ? 1 : fit;
    const shown = { width: size.width * k, height: frameHeight * k };
    const page = (
      <View style={{ width: shown.width, height: shown.height, overflow: "hidden", borderRadius: interactive ? 10 : 0, borderWidth: interactive ? 1 : 0, borderColor: c.border, backgroundColor: "#fff" }} pointerEvents={interactive ? "auto" : "none"}>
        <View style={{ width: size.width, height: frameHeight, transform: [{ translateX: (shown.width - size.width) / 2 }, { translateY: (shown.height - frameHeight) / 2 }, { scale: k }] }}>
          <Frame html={file.html} autoHeight={false} height={frameHeight} scrollEnabled={interactive} />
        </View>
      </View>
    );
    if (scale === "actual" && (shown.width > width || shown.height > height)) {
      return (
        <ScrollView horizontal style={{ width, height }} contentContainerStyle={{ minWidth: width, justifyContent: "center" }}>
          <ScrollView style={{ height }} contentContainerStyle={{ padding: 16, alignItems: "center" }}>
            {page}
          </ScrollView>
        </ScrollView>
      );
    }
    return <View style={{ width, height, alignItems: "center", justifyContent: "center" }}>{page}</View>;
  }
  return <Placeholder theme={theme} text={file.message || "Open it in Paseo to see it."} warn={!frame.exists} />;
}

/** Measures its box and draws the mockup to fit it. */
function Fitted(props: Omit<Parameters<typeof DesignCanvas>[0], "width" | "height">) {
  const [box, setBox] = useState({ width: 0, height: 0 });
  return (
    <View style={{ flex: 1, alignSelf: "stretch" }} onLayout={(event) => setBox({ width: Math.floor(event.nativeEvent.layout.width), height: Math.floor(event.nativeEvent.layout.height) })}>
      <DesignCanvas {...props} width={box.width} height={box.height} />
    </View>
  );
}

/** A gallery tile: the mockup at 16:10, nothing drawn over it but an expand mark on hover. Opens the viewer. */
export function DesignTile({ theme, spec, frame, onOpen }: { theme: PluginTheme; spec: SpecEntry; frame: DesignFrame; onOpen: () => void }) {
  const c = theme.colors;
  const tag = { position: "absolute" as const, top: 10, flexDirection: "row" as const, alignItems: "center" as const, gap: 5, height: 24, paddingHorizontal: 7, borderRadius: 6, backgroundColor: "rgba(0,0,0,0.6)" };
  if (!frame.exists) {
    return (
      <View style={{ aspectRatio: 1.6, borderRadius: 12, borderWidth: 1.5, borderStyle: "dashed", borderColor: c.statusWarning }}>
        <Placeholder theme={theme} text="File missing" warn />
      </View>
    );
  }
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`Preview ${frame.ui ?? ""} ${frame.name}`} onPress={onOpen}>
      {({ hovered }: Hover) => (
        <View style={{ aspectRatio: 1.6, borderRadius: 12, borderWidth: 1, borderColor: hovered ? c.foregroundMuted : c.border, backgroundColor: c.surface1, overflow: "hidden" }}>
          <Fitted theme={theme} spec={spec} frame={frame} />
          <View style={{ ...tag, right: 10, width: 28, height: 28, justifyContent: "center", paddingHorizontal: 0, opacity: hovered ? 1 : 0 }}>
            <LineIcon name="maximize-2" size={13} color="#fff" />
          </View>
        </View>
      )}
    </Pressable>
  );
}

function Seg<K extends string>({ theme, value, options, onChange, iconsOnly = false }: { theme: PluginTheme; value: K; options: { key: K; label: string; icon?: Parameters<typeof LineIcon>[0]["name"] }[]; onChange: (key: K) => void; iconsOnly?: boolean }) {
  const c = theme.colors;
  return (
    <View accessibilityRole="radiogroup" style={{ flexDirection: "row", gap: 2, padding: 3, borderRadius: 9, backgroundColor: c.surface2 }}>
      {options.map((option) => {
        const on = option.key === value;
        return (
          <Pressable
            key={option.key}
            accessibilityRole="radio"
            accessibilityState={{ checked: on }}
            accessibilityLabel={option.label}
            onPress={() => onChange(option.key)}
            style={({ hovered }: Hover) => ({ flexDirection: "row", alignItems: "center", gap: 6, height: 28, paddingHorizontal: iconsOnly ? 9 : 10, borderRadius: 7, backgroundColor: on ? c.surface0 : hovered ? tint(c.foreground, 0.05) : "transparent" })}
          >
            {option.icon ? <LineIcon name={option.icon} size={14} color={on ? c.foreground : c.foregroundMuted} /> : null}
            {iconsOnly ? null : <Text style={{ color: on ? c.foreground : c.foregroundMuted, fontSize: 12.5, fontWeight: on ? "700" : "600" }}>{option.label}</Text>}
          </Pressable>
        );
      })}
    </View>
  );
}

function IconBox({ theme, icon, label, onPress, disabled = false, size = 34 }: { theme: PluginTheme; icon: Parameters<typeof LineIcon>[0]["name"]; label: string; onPress: () => void; disabled?: boolean; size?: number }) {
  const c = theme.colors;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={({ hovered }: Hover) => ({ width: size, height: size, borderRadius: size / 2 > 17 ? 19 : 9, borderWidth: 1, borderColor: c.border, alignItems: "center", justifyContent: "center", backgroundColor: hovered ? tint(c.foreground, 0.06) : c.surface0, opacity: disabled ? 0.4 : 1 })}
    >
      <LineIcon name={icon} size={16} color={c.foregroundMuted} />
    </Pressable>
  );
}

/** A UI block's text as lines: "• a • b" (how the parser keeps bullets) becomes a list again. */
export function blockLines(text: string): { bullet: boolean; text: string }[] {
  const out: { bullet: boolean; text: string }[] = [];
  for (const para of text.split(/\n{2,}/)) {
    const parts = para.split(/\s*•\s+/);
    if ((parts[0] ?? "").trim()) out.push({ bullet: false, text: (parts[0] as string).trim() });
    for (const part of parts.slice(1)) if (part.trim()) out.push({ bullet: true, text: part.trim() });
  }
  return out;
}

export interface ViewerItem {
  frame: DesignFrame;
  title: string;
  /** The UI block's text, for the side panel. */
  text: string | null;
  serves: string[];
}

/**
 * The full-page viewer. `openFile` opens the file in Paseo where the client can (null hides it).
 * The ✕ and the back gesture of the host close it. "Full screen" hides the
 * chrome and, where the client is a browser, also asks it for real full screen.
 * Esc leaves full screen (it never closes the viewer).
 */
export function DesignViewer({ theme, spec, items, index, onIndex, onClose, compact, openFile }: { theme: PluginTheme; spec: SpecEntry; items: ViewerItem[]; index: number; onIndex: (index: number) => void; onClose: () => void; compact: boolean; openFile: ((path: string) => void) | null }) {
  const c = theme.colors;
  const item = items[index];
  const [device, setDevice] = useState<Device>(compact ? "phone" : "desktop");
  const [scale, setScale] = useState<"fit" | "actual">("fit");
  const [stage, setStage] = useState({ width: 0, height: 0 });
  const [full, setFull] = useState(false);
  const root = useRef<View>(null);
  useEffect(() => setScale("fit"), [index]);
  useEffect(() => {
    if (!full) return;
    const node = root.current as unknown as WebNode | null;
    const doc = webDocument();
    if (node?.requestFullscreen && doc && !doc.fullscreenElement) node.requestFullscreen().catch(() => undefined);
    const onKey = (event: { key: string }) => {
      if (event.key === "Escape") setFull(false);
    };
    const onChange = () => {
      if (doc && !doc.fullscreenElement) setFull(false);
    };
    doc?.addEventListener("keydown", onKey);
    doc?.addEventListener("fullscreenchange", onChange);
    return () => {
      doc?.removeEventListener("keydown", onKey);
      doc?.removeEventListener("fullscreenchange", onChange);
      if (doc?.fullscreenElement) doc.exitFullscreen?.().catch(() => undefined);
    };
  }, [full]);
  if (!item) return null;
  const html = item.frame.kind === "html";
  const prev = () => onIndex((index - 1 + items.length) % items.length);
  const next = () => onIndex((index + 1) % items.length);
  const title = (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexShrink: 1, minWidth: 0 }}>
      {item.frame.ui ? <Text numberOfLines={1} style={{ flexShrink: 0, color: c.foregroundMuted, fontFamily: MONO, fontSize: 12, fontWeight: "600" }}>{item.frame.ui}</Text> : null}
      <Text numberOfLines={1} style={{ flexShrink: 1, color: c.foreground, fontSize: compact ? 14 : 15, fontWeight: "700" }}>{item.title}</Text>
      <Text style={{ color: c.foregroundMuted, fontSize: FONT.meta, fontVariant: ["tabular-nums"] }}>{compact ? `${index + 1}/${items.length}` : `${index + 1} of ${items.length}`}</Text>
    </View>
  );
  const devices = html ? (
    <Seg
      theme={theme}
      value={device}
      onChange={setDevice}
      iconsOnly={compact}
      options={(compact ? (["desktop", "phone"] as Device[]) : (["desktop", "tablet", "phone"] as Device[])).map((key) => ({ key, label: DEVICE[key].label, icon: DEVICE[key].icon }))}
    />
  ) : null;
  const canvas = (
    <View
      style={{ flex: 1, minWidth: 0, minHeight: 0, backgroundColor: c.surface1, alignItems: "center", justifyContent: "center" }}
      onLayout={(event) => setStage({ width: Math.floor(event.nativeEvent.layout.width), height: Math.floor(event.nativeEvent.layout.height) })}
    >
      <DesignCanvas key={`${item.frame.path}|${device}`} theme={theme} spec={spec} frame={item.frame} width={Math.max(0, stage.width - (compact ? 24 : full ? 120 : 96))} height={Math.max(0, stage.height - (compact ? 24 : full ? 32 : 88))} device={device} scale={scale} interactive />
      {!compact && items.length > 1 ? (
        <>
          <View style={{ position: "absolute", left: 16, top: "50%", marginTop: -19 }}>
            <IconBox theme={theme} icon="chevron-left" label="Previous mockup" onPress={prev} size={38} />
          </View>
          <View style={{ position: "absolute", right: 16, top: "50%", marginTop: -19 }}>
            <IconBox theme={theme} icon="chevron-right" label="Next mockup" onPress={next} size={38} />
          </View>
        </>
      ) : null}
      {!compact && !full ? (
        <View style={{ position: "absolute", bottom: 14, left: 16, right: 16, flexDirection: "row", alignItems: "center" }}>
          <View style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 6 }}>
            <LineIcon name={html ? "code-xml" : "image"} size={12} color={c.foregroundMuted} />
            <Text numberOfLines={1} style={{ flexShrink: 1, color: c.foregroundMuted, fontSize: FONT.meta }}>
              {item.frame.path}
              {html ? " · sandboxed, no network" : ""}
            </Text>
          </View>
          <Seg theme={theme} value={scale} onChange={setScale} options={[{ key: "fit", label: "Fit" }, { key: "actual", label: "100%" }]} />
          <View style={{ flex: 1 }} />
        </View>
      ) : null}
    </View>
  );
  const serves = item.serves.length > 0 ? <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 5 }}>{item.serves.map((id) => <IdChip key={id} theme={theme} id={id} />)}</View> : null;
  const label = { color: c.foregroundMuted, fontSize: 12, fontWeight: "600" as const, marginBottom: 8 };
  const fullButton = <IconBox theme={theme} icon={full ? "minimize-2" : "maximize-2"} label={full ? "Exit full screen" : "Full screen"} onPress={() => setFull((on) => !on)} size={compact ? 32 : 34} />;
  if (full) {
    return (
      <View ref={root} accessibilityViewIsModal style={{ position: "absolute", left: 0, top: 0, right: 0, bottom: 0, zIndex: 60, backgroundColor: c.surface1 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: compact ? 8 : 12, height: compact ? 48 : 50, paddingHorizontal: compact ? 10 : 16, borderBottomWidth: 1, borderBottomColor: c.border, backgroundColor: c.surface0 }}>
          {title}
          <View style={{ flex: 1 }} />
          {devices}
          {compact ? null : <Seg theme={theme} value={scale} onChange={setScale} options={[{ key: "fit", label: "Fit" }, { key: "actual", label: "100%" }]} />}
          {fullButton}
        </View>
        <View style={{ flex: 1, minHeight: 0, flexDirection: "row" }}>{canvas}</View>
      </View>
    );
  }
  return (
    <View ref={root} accessibilityViewIsModal style={{ position: "absolute", left: 0, top: 0, right: 0, bottom: 0, zIndex: 60, backgroundColor: c.surface0 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: compact ? 8 : 12, height: compact ? 52 : 58, paddingHorizontal: compact ? 10 : 18, borderBottomWidth: 1, borderBottomColor: c.border }}>
        {compact ? <IconBox theme={theme} icon="x" label="Close the preview" onPress={onClose} size={32} /> : null}
        {title}
        <View style={{ flex: 1 }} />
        {compact ? null : devices}
        {!compact && openFile ? (
          <Pressable accessibilityRole="link" accessibilityLabel={`Open ${item.frame.path} in Paseo`} onPress={() => openFile(item.frame.path)} style={({ hovered }: Hover) => ({ flexDirection: "row", alignItems: "center", gap: 7, height: 34, paddingHorizontal: 11, borderRadius: 9, borderWidth: 1, borderColor: c.border, backgroundColor: hovered ? tint(c.foreground, 0.05) : c.surface0 })}>
            <LineIcon name="external-link" size={14} color={c.foregroundMuted} />
            <Text style={{ color: c.foreground, fontSize: 13, fontWeight: "600" }}>Open file</Text>
          </Pressable>
        ) : null}
        {fullButton}
        {compact ? null : <IconBox theme={theme} icon="x" label="Close the preview" onPress={onClose} />}
      </View>
      <View style={{ flex: 1, flexDirection: "row", minHeight: 0 }}>
        {!compact && items.length > 1 ? (
          <ScrollView style={{ width: 200, flexGrow: 0, borderRightWidth: 1, borderRightColor: c.border }} contentContainerStyle={{ padding: 14, gap: 14 }}>
            {items.map((entry, at) => {
              const on = at === index;
              return (
                <Pressable key={entry.frame.path} accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityLabel={`${entry.frame.ui ?? ""} ${entry.title}`} onPress={() => onIndex(at)} style={{ gap: 6 }}>
                  <View style={{ aspectRatio: 1.6, borderRadius: 8, borderWidth: on ? 2 : 1, borderColor: on ? c.foreground : c.border, backgroundColor: c.surface1, overflow: "hidden" }}>
                    <Fitted theme={theme} spec={spec} frame={entry.frame} />
                  </View>
                  <Text numberOfLines={2} style={{ color: on ? c.foreground : c.foregroundMuted, fontSize: 12, fontWeight: "600" }}>
                    {entry.frame.ui ? `${entry.frame.ui} ` : ""}
                    {entry.title}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        ) : null}
        {canvas}
        {!compact ? (
          <ScrollView style={{ width: 300, flexGrow: 0, borderLeftWidth: 1, borderLeftColor: c.border }} contentContainerStyle={{ padding: 18, gap: 20 }}>
            {serves ? (
              <View>
                <Text style={label}>Serves</Text>
                {serves}
              </View>
            ) : null}
            {item.text ? (
              <View>
                <Text style={label}>From the spec</Text>
                <View style={{ gap: 6 }}>
                  {blockLines(item.text).map((line, at) => (
                    <View key={at} style={{ flexDirection: "row", gap: 8 }}>
                      {line.bullet ? <View style={{ width: 4, height: 4, borderRadius: 2, marginTop: 9, backgroundColor: c.foregroundMuted }} /> : null}
                      <Text style={{ flex: 1, color: c.foregroundMuted, fontSize: 13.5, lineHeight: 21 }}>{line.text}</Text>
                    </View>
                  ))}
                </View>
              </View>
            ) : null}
            <View>
              <Text style={label}>Design</Text>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start", height: 28, paddingHorizontal: 10, borderRadius: 14, borderWidth: 1, borderColor: c.border }}>
                <LineIcon name={spec.meta.designApproved ? "circle-check" : "circle"} size={13} color={spec.meta.designApproved ? c.statusSuccess : c.foregroundMuted} />
                <Text style={{ color: c.foreground, fontSize: 12.5, fontWeight: "600" }}>{spec.meta.designApproved ? `Approved ${spec.meta.designApproved}` : "Not approved"}</Text>
              </View>
            </View>
          </ScrollView>
        ) : null}
      </View>
      {compact ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, paddingTop: 10, paddingBottom: 14, borderTopWidth: 1, borderTopColor: c.border }}>
          {devices}
          <View style={{ flex: 1, flexDirection: "row", gap: 5, justifyContent: "flex-end", overflow: "hidden" }}>{item.serves.slice(0, 2).map((id) => <IdChip key={id} theme={theme} id={id} />)}</View>
          <IconBox theme={theme} icon="chevron-left" label="Previous mockup" onPress={prev} disabled={items.length < 2} size={32} />
          <IconBox theme={theme} icon="chevron-right" label="Next mockup" onPress={next} disabled={items.length < 2} size={32} />
        </View>
      ) : null}
    </View>
  );
}

/** The bits of the DOM used for browser full screen; absent on native clients. */
type WebNode = { requestFullscreen?: () => Promise<void> };
type WebDocument = {
  fullscreenElement: unknown;
  exitFullscreen?: () => Promise<void>;
  addEventListener(type: string, listener: (event: { key: string }) => void): void;
  removeEventListener(type: string, listener: (event: { key: string }) => void): void;
};
function webDocument(): WebDocument | null {
  const doc = (globalThis as { document?: WebDocument }).document;
  return doc && typeof doc.addEventListener === "function" ? doc : null;
}
