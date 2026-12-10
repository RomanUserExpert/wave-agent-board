import { usePaseo, useRpc, useTerminals, type PluginScreenProps } from "@getpaseo/plugin/client";
import type { PluginTheme } from "@getpaseo/plugin";
import { copyText, Icon, ScrollView, TextInput } from "@getpaseo/plugin/client/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Image, Platform, Pressable, Text, View, type PressableProps, type StyleProp, type ViewStyle } from "react-native";
import {
  clearRpc,
  configRpc,
  copyRefRpc,
  endRpc,
  launchersRpc,
  orderRpc,
  seenRpc,
  sendRpc,
  startRpc,
  type BoardOrder,
  type BoardSession,
} from "../shared/board";
import { StatusDot } from "./dot";
import { attachImageInput, attachReorder, canAttachImages, canReorder, moveId, pickImages } from "./web";
import { BOARD_KEY, cardState, STATE_LABEL, STATE_ORDER, stateColor, useBoard, useRefreshBoard } from "./data";

// ---------- small pieces ----------
type HoverState = { pressed: boolean; hovered: boolean };

/** Soft hover changes on web and desktop (react-native-web passes CSS transitions through); none on phones. */
export const TRANSITION = (Platform.OS === "web"
  ? {
      transitionProperty: "background-color, border-color, color, opacity, text-decoration-color",
      transitionDuration: "100ms",
      transitionTimingFunction: "ease-out",
    }
  : {}) as ViewStyle;

/** Pressable that also knows when the mouse is over it (desktop and web; phones never hover). */
export function Hover({
  style,
  children,
  ...rest
}: Omit<PressableProps, "style" | "children"> & {
  style(state: HoverState): StyleProp<ViewStyle>;
  children?: ReactNode | ((state: HoverState) => ReactNode);
}) {
  const [hovered, setHovered] = useState(false);
  return (
    <Pressable
      {...rest}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={({ pressed }) => [TRANSITION, style({ pressed, hovered })]}
    >
      {({ pressed }) => (typeof children === "function" ? children({ pressed, hovered }) : children)}
    </Pressable>
  );
}

export function Button({
  theme,
  label,
  onPress,
  tone = "default",
  disabled,
}: {
  theme: PluginTheme;
  label: string;
  onPress(): void;
  /** primary: filled (an agent's Message); outline: accent border, no fill (a plain terminal's Start) */
  tone?: "default" | "primary" | "outline" | "danger";
  disabled?: boolean;
}) {
  const fg =
    tone === "primary"
      ? theme.colors.accentForeground
      : tone === "outline"
        ? theme.colors.accent
        : tone === "danger"
          ? theme.colors.statusDanger
          : theme.colors.foreground;
  return (
    <Hover
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed, hovered }) => {
        const active = !disabled && (hovered || pressed);
        return {
          paddingHorizontal: 10,
          paddingVertical: 5,
          borderRadius: 6,
          borderWidth: 1,
          borderColor: tone === "primary" || tone === "outline" ? theme.colors.accent : theme.colors.border,
          backgroundColor:
            tone === "primary"
              ? theme.colors.accent
              : pressed
                ? theme.colors.border
                : active
                  ? theme.colors.surface2
                  : tone === "outline"
                    ? "transparent"
                    : theme.colors.surface1,
          opacity: disabled ? 0.5 : tone === "primary" && active ? (pressed ? 0.75 : 0.88) : 1,
        };
      }}
    >
      {({ hovered, pressed }) => (
        <Text
          style={[
            TRANSITION as object,
            {
              color: tone === "default" && !disabled && (hovered || pressed) ? theme.colors.accent : fg,
              fontSize: 12,
            },
          ]}
        >
          {label}
        </Text>
      )}
    </Hover>
  );
}

/** A button that asks for a second click within 3 seconds. */
export function ConfirmButton({ theme, label, confirmLabel, onConfirm, tone }: {
  theme: PluginTheme;
  label: string;
  confirmLabel: string;
  onConfirm(): void;
  tone?: "default" | "danger";
}) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 3000);
    return () => clearTimeout(t);
  }, [armed]);
  return (
    <Button
      theme={theme}
      tone={armed ? "danger" : tone}
      label={armed ? confirmLabel : label}
      onPress={() => {
        if (armed) {
          setArmed(false);
          onConfirm();
        } else setArmed(true);
      }}
    />
  );
}

function elapsed(since: number | null) {
  if (!since) return "";
  const s = Math.max(0, Math.round((Date.now() - since) / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

// ---------- one card ----------
/** One side of the last exchange: a small caption over a quiet block of text. */
function Exchange({ theme, label, text, lines, extra }: {
  theme: PluginTheme;
  label: string;
  text: string;
  lines: number;
  extra?: ReactNode;
}) {
  return (
    <View style={{ backgroundColor: theme.colors.surface0, borderRadius: 6, paddingHorizontal: 10, paddingVertical: 7, gap: 3 }}>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10, fontWeight: "600", letterSpacing: 0.6 }}>{label}</Text>
      {extra}
      {text ? (
        <Text style={{ color: theme.colors.foreground, fontSize: 13, lineHeight: 18 }} numberOfLines={lines}>
          {text}
        </Text>
      ) : null}
    </View>
  );
}

type Reorder = { group: string; onMove(fromId: string, toId: string, after: boolean): void };

/** Refs for a draggable item: `target` is what moves and takes drops, `handle` is what you grab. */
function useReorder(reorder: Reorder | undefined, id: string, color: string) {
  const target = useRef<View>(null);
  const handle = useRef<View>(null);
  const onMove = useRef(reorder?.onMove);
  onMove.current = reorder?.onMove;
  const group = reorder?.group;
  useEffect(() => {
    if (!group || !canReorder) return;
    return attachReorder(handle.current, target.current, group, id, color, (from, to, after) =>
      onMove.current?.(from, to, after),
    );
  }, [group, id, color]);
  return { target, handle };
}

/** The grab handle of a draggable item (desktop only). */
function Grip({ theme, handle }: { theme: PluginTheme; handle: { current: View | null } }) {
  if (!canReorder) return null;
  return (
    <View ref={handle} accessibilityLabel="Drag to reorder" style={{ marginLeft: -4, marginRight: -4 }}>
      <Icon name="GripVertical" size={14} color={theme.colors.foregroundMuted} />
    </View>
  );
}

function Card({
  theme,
  s,
  title,
  onFocus,
  reorder,
}: {
  theme: PluginTheme;
  s: BoardSession;
  title: string;
  onFocus(s: BoardSession): void;
  reorder?: Reorder;
}) {
  const drag = useReorder(reorder, s.terminalId, theme.colors.accent);
  const send = useRpc(sendRpc);
  const copyRef = useRpc(copyRefRpc);
  const end = useRpc(endRpc);
  const clear = useRpc(clearRpc);
  const start = useRpc(startRpc);
  const fetchLaunchers = useRpc(launchersRpc);
  const refresh = useRefreshBoard();
  const [composer, setComposer] = useState(false);
  const [text, setText] = useState("");
  // pasted, dropped or picked images: "N" -> data URL, each shown in the text as [Image #N]
  const [images, setImages] = useState<Record<string, string>>({});
  const nextImage = useRef(1);
  const inputRef = useRef<unknown>(null);
  const [note, setNote] = useState("");
  const [picker, setPicker] = useState<string | null>(null); // provider being picked
  const launchers = useQuery({ queryKey: ["terminals-launchers"], queryFn: () => fetchLaunchers({}), enabled: !s.agent });

  const state = cardState(s);
  const color = stateColor(theme, state);
  const flash = (msg: string) => {
    setNote(msg);
    setTimeout(() => setNote(""), 2500);
  };
  const run = (msg: string, job: Promise<unknown>) =>
    job.then(() => (flash(msg), refresh())).catch((e: unknown) => flash(e instanceof Error ? e.message : String(e)));

  const addImage = (dataUrl: string) => {
    if (dataUrl.length > 15 * 1024 * 1024) {
      flash("Image too large (max ~10 MB)");
      return;
    }
    const n = String(nextImage.current++);
    setImages((prev) => ({ ...prev, [n]: dataUrl }));
    setText((t) => `${t}${t && !/\s$/.test(t) ? " " : ""}[Image #${n}] `);
  };
  const removeImage = (n: string) => {
    setImages(({ [n]: _gone, ...rest }) => rest);
    setText((t) => t.replace(`[Image #${n}]`, "").replace(/ {2,}/g, " "));
  };

  useEffect(() => {
    if (!composer) return;
    return attachImageInput(inputRef.current, addImage);
  }, [composer]);

  const submit = () => {
    if (!text.trim()) return;
    const value = text;
    // only the images whose mark is still in the text
    const used = Object.fromEntries(Object.entries(images).filter(([n]) => value.includes(`[Image #${n}]`)));
    setText("");
    setImages({});
    nextImage.current = 1;
    run("Sent ✓", send({ terminalId: s.terminalId, text: value, images: used }));
  };


  const busy = s.state === "working" || s.state === "waiting";
  const now = busy ? s.spinner || s.activity : "";

  return (
    <View ref={drag.target} style={{ borderRadius: 10 }}>
    <Hover
      accessible={false}
      focusable={false}
      style={() =>
        (s.agent
          ? {
              // an agent: a filled card with a light hairline
              borderWidth: 1,
              borderColor: theme.colors.border,
              borderRadius: 10,
              padding: 12,
              marginBottom: 8,
              backgroundColor: theme.colors.surface1,
              gap: 6,
              cursor: "auto",
            }
          : {
              // a plain shell: a light dashed outline, no fill
              borderWidth: 1,
              borderStyle: "dashed",
              borderColor: theme.colors.border,
              borderRadius: 8,
              paddingHorizontal: 12,
              paddingVertical: 8,
              marginBottom: 6,
              backgroundColor: "transparent",
              gap: 4,
              cursor: "auto",
            }) as ViewStyle}
    >
      <Hover
        accessibilityRole="button"
        accessibilityLabel={`Go to ${s.name}`}
        onPress={() => onFocus(s)}
        style={({ hovered, pressed }) => ({
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          marginHorizontal: -6,
          marginTop: -4,
          paddingHorizontal: 6,
          paddingVertical: 4,
          borderRadius: 6,
          backgroundColor: pressed ? theme.colors.border : hovered ? theme.colors.surface2 : "transparent",
        })}
      >
        {({ hovered }) => (
          <>
          <Grip theme={theme} handle={drag.handle} />
          {!s.agent ? (
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, fontFamily: "monospace", fontWeight: "700" }}>
              {">_"}
            </Text>
          ) : (
            <StatusDot size={9} color={color} blink={state === "working"} />
          )}
          <Text
            style={{
              color: hovered ? theme.colors.accent : s.agent ? theme.colors.foreground : theme.colors.foregroundMuted,
              fontSize: s.agent ? 12 : 11,
              fontWeight: s.agent ? "700" : "600",
              flexShrink: 1,
              textDecorationLine: "underline",
              textDecorationColor: hovered ? theme.colors.accent : "transparent",
              ...(TRANSITION as object),
            }}
            numberOfLines={1}
          >
            {s.name || title}
          </Text>
          {s.agent ? (
            <>
              <View
                style={{
                  paddingHorizontal: 6,
                  paddingVertical: 1,
                  borderRadius: 4,
                  backgroundColor: theme.colors.surface2,
                }}
              >
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10, fontWeight: "600", letterSpacing: 0.3 }}>
                  CLAUDE CODE
                </Text>
              </View>
              <Text style={{ color, fontSize: 12 }}>{STATE_LABEL[state]}</Text>
            </>
          ) : null}
          {s.bgAgents > 0 ? (
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>· {s.bgAgents} background {s.bgAgents === 1 ? "agent" : "agents"}</Text>
          ) : null}
          <View style={{ flex: 1 }} />
          {s.since ? <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{elapsed(s.since)}</Text> : null}
          </>
        )}
      </Hover>

      {s.agent && s.lastPrompt ? <Exchange theme={theme} label="INPUT" text={s.lastPrompt} lines={3} /> : null}
      {s.agent && (s.lastMessage || now) ? (
        <Exchange
          theme={theme}
          label="OUTPUT"
          text={s.lastMessage}
          lines={3}
          extra={
            now ? (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <Text style={{ color, fontSize: 12, flexShrink: 1 }} numberOfLines={1}>
                  {now}
                </Text>
              </View>
            ) : undefined
          }
        />
      ) : null}
      {s.agent && !s.hooked ? (
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontStyle: "italic" }}>
          Started before the board hooks: status only
        </Text>
      ) : null}
      {!s.agent && s.lastLine ? (
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, fontFamily: "monospace" }} numberOfLines={1}>
          {s.lastLine}
        </Text>
      ) : null}
      {s.ending ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Text style={{ color: theme.colors.statusWarning, fontSize: 12 }}>
            {s.ending === "waiting" ? "Will wrap up and exit after this turn" : "Wrapping up, then exiting…"}
          </Text>
          <Button theme={theme} label="Cancel" onPress={() => run("End cancelled", end({ terminalId: s.terminalId, cancel: true }))} />
        </View>
      ) : null}

      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 2 }}>
        {s.agent ? (
          <>
            <Button theme={theme} tone="primary" label={composer ? "Hide" : "Message"} onPress={() => setComposer((v) => !v)} />
            <Button
              theme={theme}
              label="Copy session ID"
              onPress={() =>
                copyRef({ terminalId: s.terminalId })
                  .then((r) => copyText(r.text))
                  .then(() => flash("Copied ✓"))
                  .catch((e: unknown) => flash(e instanceof Error ? e.message : String(e)))
              }
            />
            <ConfirmButton
              theme={theme}
              label="/clear"
              confirmLabel="Click again to clear"
              onConfirm={() => run("Cleared ✓", clear({ terminalIds: [s.terminalId] }))}
            />
            {!s.ending ? (
              <ConfirmButton
                theme={theme}
                label="End session"
                confirmLabel="Click again to end"
                onConfirm={() => run("Will end after wrap-up", end({ terminalId: s.terminalId }))}
              />
            ) : null}
            <ConfirmButton
              theme={theme}
              tone="danger"
              label="Exit now"
              confirmLabel="Click again to exit"
              onConfirm={() => run("Ended ✓", end({ terminalId: s.terminalId, now: true }))}
            />
          </>
        ) : (
          <>
            {Object.entries(launchers.data ?? {}).map(([id, l], i) => (
              <Button
                key={id}
                theme={theme}
                tone={i === 0 ? "outline" : "default"}
                label={`Start ${l.label}`}
                onPress={() => setPicker(picker === id ? null : id)}
              />
            ))}
            <ConfirmButton
              theme={theme}
              label="cls"
              confirmLabel="Click again to clear"
              onConfirm={() => run("Cleared ✓", clear({ terminalIds: [s.terminalId] }))}
            />
          </>
        )}
        {note ? <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, alignSelf: "center" }}>{note}</Text> : null}
        <View style={{ flex: 1 }} />
        <Hover
          accessibilityRole="button"
          accessibilityLabel={`Go to ${s.name || "terminal"}`}
          onPress={() => onFocus(s)}
          style={({ hovered, pressed }) => ({
            width: 30,
            height: 28,
            borderRadius: 6,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: pressed ? theme.colors.border : hovered ? theme.colors.surface2 : "transparent",
          })}
        >
          {({ hovered }) => (
            <Icon name="ArrowUpRight" size={16} color={hovered ? theme.colors.accent : theme.colors.foregroundMuted} />
          )}
        </Hover>
      </View>

      {picker && launchers.data?.[picker] ? (
        <View style={{ gap: 4, marginTop: 4 }}>
          {launchers.data[picker].modes.map((m) => (
            <Hover
              key={m.id}
              accessibilityRole="button"
              onPress={() => {
                setPicker(null);
                run("Started ✓", start({ terminalId: s.terminalId, provider: picker, mode: m.id }));
              }}
              style={({ pressed, hovered }) => ({
                padding: 8,
                borderRadius: 6,
                backgroundColor: pressed ? theme.colors.border : hovered ? theme.colors.surface2 : theme.colors.surface0,
              })}
            >
              <Text style={{ color: theme.colors.foreground, fontSize: 13 }}>{m.label}</Text>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>{m.hint}</Text>
            </Hover>
          ))}
        </View>
      ) : null}

      {composer && s.agent ? (
        <View style={{ gap: 6, marginTop: 4 }}>
        {Object.keys(images).length ? (
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {Object.entries(images).map(([n, uri]) => (
              <View key={n} style={{ width: 64, height: 64, borderRadius: 6, overflow: "hidden", backgroundColor: theme.colors.surface0 }}>
                <Image source={{ uri }} style={{ width: 64, height: 64 }} resizeMode="cover" />
                <Text
                  style={{
                    position: "absolute",
                    left: 3,
                    bottom: 3,
                    paddingHorizontal: 4,
                    borderRadius: 3,
                    fontSize: 10,
                    color: theme.colors.foreground,
                    backgroundColor: theme.colors.surface1,
                  }}
                >
                  #{n}
                </Text>
                <Hover
                  accessibilityRole="button"
                  accessibilityLabel={`Remove image ${n}`}
                  onPress={() => removeImage(n)}
                  style={({ hovered }) => ({
                    position: "absolute",
                    top: 3,
                    right: 3,
                    width: 18,
                    height: 18,
                    borderRadius: 9,
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor: hovered ? theme.colors.statusDanger : theme.colors.surface1,
                  })}
                >
                  {({ hovered }) => (
                    <Icon name="X" size={12} color={hovered ? theme.colors.accentForeground : theme.colors.foreground} />
                  )}
                </Hover>
              </View>
            ))}
          </View>
        ) : null}
        <View style={{ flexDirection: "row", gap: 6, alignItems: "flex-end" }}>
          <TextInput
            ref={inputRef as never}
            value={text}
            onChangeText={setText}
            multiline
            placeholder={
              (s.state === "working" ? "Queue a message…" : "Message Claude…") + (canAttachImages ? "  (paste or drop images)" : "")
            }
            placeholderTextColor={theme.colors.foregroundMuted}
            onKeyPress={(e) => {
              // Enter sends, Shift+Enter is a new line (keyboards with Enter only: the button)
              const ev = e.nativeEvent as { key: string; shiftKey?: boolean };
              if (Platform.OS === "web" && ev.key === "Enter" && !ev.shiftKey) {
                (e as unknown as { preventDefault(): void }).preventDefault();
                submit();
              }
            }}
            style={{
              flex: 1,
              minHeight: 36,
              maxHeight: 140,
              color: theme.colors.foreground,
              backgroundColor: theme.colors.surface0,
              borderWidth: 1,
              borderColor: theme.colors.border,
              borderRadius: 6,
              paddingHorizontal: 8,
              paddingVertical: 6,
              fontSize: 13,
            }}
          />
          {canAttachImages ? (
            <Hover
              accessibilityRole="button"
              accessibilityLabel="Attach images"
              onPress={() => pickImages(addImage)}
              style={({ hovered, pressed }) => ({
                width: 32,
                height: 30,
                borderRadius: 6,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: pressed ? theme.colors.border : hovered ? theme.colors.surface2 : "transparent",
              })}
            >
              {({ hovered }) => (
                <Icon name="ImagePlus" size={16} color={hovered ? theme.colors.accent : theme.colors.foregroundMuted} />
              )}
            </Hover>
          ) : null}
          <Button theme={theme} tone="primary" label="Send" onPress={submit} disabled={!text.trim()} />
        </View>
        </View>
      ) : null}
    </Hover>
    </View>
  );
}

// ---------- the page ----------
/** One project's block on the page; its title carries the handle for dragging the whole block. */
function Section({
  theme,
  id,
  name,
  reorder,
  children,
}: {
  theme: PluginTheme;
  id: string;
  name: string;
  reorder: Reorder;
  children: ReactNode;
}) {
  const drag = useReorder(reorder, id, theme.colors.accent);
  return (
    <View ref={drag.target} style={{ marginBottom: 18, maxWidth: 900 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 8 }}>
        <Grip theme={theme} handle={drag.handle} />
        <Text
          style={{
            color: theme.colors.foregroundMuted,
            fontSize: 11,
            fontWeight: "600",
            textTransform: "uppercase",
          }}
        >
          {name}
        </Text>
      </View>
      {children}
    </View>
  );
}

export function BoardScreen({ theme, layout }: PluginScreenProps) {
  const board = useBoard();
  const refs = useTerminals();
  const paseo = usePaseo();
  const seen = useRpc(seenRpc);
  const clear = useRpc(clearRpc);
  const setConfig = useRpc(configRpc);
  const refresh = useRefreshBoard();
  // remembered on the server, so the page opens the way you left it
  const [showShellsLocal, setShowShellsLocal] = useState<boolean | null>(null);
  const showShells = showShellsLocal ?? board.data?.config.showShells ?? true;
  const toggleShells = () => {
    const next = !showShells;
    setShowShellsLocal(next);
    void setConfig({ showShells: next }).then(refresh);
  };
  const [note, setNote] = useState("");
  const [reloading, setReloading] = useState(false);
  const reload = () => {
    if (reloading) return;
    setReloading(true);
    void board.refetch().finally(() => setReloading(false));
  };

  const focus = (s: BoardSession) => {
    const ref = refs.find((r) => r.id === s.terminalId);
    if (ref) paseo.terminals.ref(ref).focus();
    void seen({ terminalId: s.terminalId }).then(refresh);
  };

  // The order you dragged things into; whatever was never placed follows, terminals by state
  const order = board.data?.config.order;
  const all = useMemo(() => {
    const rank = (s: BoardSession) => STATE_ORDER.indexOf(cardState(s));
    const LAST = 1e9;
    const at = (list: readonly string[] | undefined, key: string) => {
      const i = list ? list.indexOf(key) : -1;
      return i < 0 ? LAST : i;
    };
    return [...(board.data?.workspaces ?? [])]
      .sort((a, b) => at(order?.workspaces, a.id) - at(order?.workspaces, b.id))
      .map((w) => {
        // a terminal's key is its name, which outlives restarts ("name#2" for a second of a name)
        const seenNames = new Map<string, number>();
        const keys: Record<string, string> = {};
        for (const t of w.sessions) {
          const n = (seenNames.get(t.name) || 0) + 1;
          seenNames.set(t.name, n);
          keys[t.terminalId] = n > 1 ? `${t.name}#${n}` : t.name;
        }
        const placed = order?.terminals[w.id];
        return {
          ...w,
          keys,
          // "Linkedin - 1", "Linkedin - 2": numbered in the workspace's own terminal order, so numbers stay put
          titles: Object.fromEntries(w.sessions.map((t, i) => [t.terminalId, `${w.name} - ${i + 1}`])),
          sessions: [...w.sessions].sort(
            (a, b) => at(placed, keys[a.terminalId]) - at(placed, keys[b.terminalId]) || rank(a) - rank(b),
          ),
        };
      });
  }, [board.data, order]);
  const groups = all
    .map((w) => ({ ...w, sessions: w.sessions.filter((t) => showShells || t.agent) }))
    .filter((w) => w.sessions.length);

  const saveOrder = useRpc(orderRpc);
  const queryClient = useQueryClient();
  const setOrder = (input: { workspaces?: string[]; workspaceId?: string; terminals?: string[] }) => {
    // show it at once, then save
    queryClient.setQueryData(BOARD_KEY, (data: typeof board.data) => {
      if (!data) return data;
      const prev: BoardOrder = { workspaces: [], terminals: {}, ...data.config.order };
      const next: BoardOrder = {
        workspaces: input.workspaces ?? prev.workspaces,
        terminals:
          input.workspaceId && input.terminals ? { ...prev.terminals, [input.workspaceId]: input.terminals } : prev.terminals,
      };
      return { ...data, config: { ...data.config, order: next } };
    });
    void saveOrder(input).then(refresh);
  };
  const moveWorkspace = (from: string, to: string, after: boolean) =>
    setOrder({ workspaces: moveId(all.map((w) => w.id), from, to, after) });
  const moveTerminal = (workspaceId: string) => (from: string, to: string, after: boolean) => {
    const w = all.find((x) => x.id === workspaceId);
    if (!w) return;
    const ids = moveId(w.sessions.map((t) => t.terminalId), from, to, after);
    setOrder({ workspaceId, terminals: ids.map((id) => w.keys[id]) });
  };
  const workspaceReorder = { group: "workspaces", onMove: moveWorkspace };

  const config = board.data?.config;
  const agents = (board.data?.workspaces ?? []).flatMap((w) => w.sessions).filter((s) => s.agent);
  const pad = layout.compact ? 12 : 20;

  return (
    <View style={{ flex: 1, minHeight: 0, backgroundColor: theme.colors.surface0 }}>
      <View
        style={{
          flexDirection: "row",
          flexWrap: "wrap",
          alignItems: "center",
          gap: 8,
          paddingHorizontal: pad,
          paddingVertical: 12,
          borderBottomWidth: 1,
          borderBottomColor: theme.colors.border,
        }}
      >
        <Text style={{ color: theme.colors.foreground, fontSize: 16, fontWeight: "600" }}>Agents overview</Text>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{agents.length} {agents.length === 1 ? "agent" : "agents"}</Text>
        <View style={{ flex: 1 }} />
        {note ? <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{note}</Text> : null}
        <Button theme={theme} label={reloading ? "↻ Refreshing…" : "↻ Refresh"} onPress={reload} disabled={reloading} />
        <Button
          theme={theme}
          label={showShells ? "Hide plain terminals" : "Show plain terminals"}
          onPress={toggleShells}
        />
        {config ? (
          <>
            <Button
              theme={theme}
              label={config.sound ? "🔔 Sound on" : "🔕 Sound off"}
              onPress={() => void setConfig({ sound: !config.sound }).then(refresh)}
            />
            {config.sound ? (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                <Button theme={theme} label="−" onPress={() => void setConfig({ volume: config.volume - 5 }).then(refresh)} />
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, minWidth: 28, textAlign: "center" }}>
                  {config.volume}
                </Text>
                <Button theme={theme} label="+" onPress={() => void setConfig({ volume: config.volume + 5 }).then(refresh)} />
              </View>
            ) : null}
          </>
        ) : null}
        <ConfirmButton
          theme={theme}
          label="Clear all"
          confirmLabel="Click again to clear all"
          onConfirm={() => {
            // agents and plain terminals alike; busy agents and shells running a program are skipped
            const ids = (board.data?.workspaces ?? []).flatMap((w) => w.sessions).map((s) => s.terminalId);
            if (!ids.length) {
              setNote("Nothing to clear");
              return;
            }
            void clear({ terminalIds: ids }).then((r) => {
              const skipped = Object.values(r.results).filter((v) => v === "skipped").length;
              setNote(skipped ? `Cleared, skipped ${skipped} busy` : "Cleared ✓");
              setTimeout(() => setNote(""), 3000);
              refresh();
            });
          }}
        />
      </View>

      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: pad, paddingBottom: 40 }}>
        {board.isLoading ? (
          <Text style={{ color: theme.colors.foregroundMuted }}>Loading…</Text>
        ) : board.error ? (
          <Text style={{ color: theme.colors.statusDanger }}>
            {board.error instanceof Error ? board.error.message : String(board.error)}
          </Text>
        ) : groups.length === 0 ? (
          <Text style={{ color: theme.colors.foregroundMuted }}>
            {showShells ? "No open terminals" : "No agents. Turn on “Show plain terminals” to start one."}
          </Text>
        ) : (
          groups.map((w) => (
            <Section key={w.id} theme={theme} id={w.id} name={w.name} reorder={workspaceReorder}>
              {w.sessions
                .filter((s) => s.agent)
                .map((s) => (
                  <Card
                    key={s.terminalId}
                    theme={theme}
                    s={s}
                    title={w.titles[s.terminalId]}
                    onFocus={focus}
                    reorder={{ group: `terminals:${w.id}`, onMove: moveTerminal(w.id) }}
                  />
                ))}
              {w.sessions.some((s) => !s.agent) ? (
                <Text
                  style={{
                    color: theme.colors.foregroundMuted,
                    fontSize: 11,
                    marginTop: w.sessions.some((s) => s.agent) ? 6 : 0,
                    marginBottom: 6,
                  }}
                >
                  Plain terminals
                </Text>
              ) : null}
              {w.sessions
                .filter((s) => !s.agent)
                .map((s) => (
                  <Card
                    key={s.terminalId}
                    theme={theme}
                    s={s}
                    title={w.titles[s.terminalId]}
                    onFocus={focus}
                    reorder={{ group: `terminals:${w.id}`, onMove: moveTerminal(w.id) }}
                  />
                ))}
            </Section>
          ))
        )}
      </ScrollView>
    </View>
  );
}
