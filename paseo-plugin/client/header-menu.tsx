import { usePaseo, useRpc, useTerminals, type PluginButtonContentProps } from "@getpaseo/plugin/client";
import { copyText, ScrollView } from "@getpaseo/plugin/client/ui";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Text, View } from "react-native";
import { clearRpc, copyRefRpc, endRpc, seenRpc, type BoardSession } from "../shared/board";
import { Button, ConfirmButton, Hover } from "./board";
import { cardState, STATE_LABEL, STATE_ORDER, stateColor, useBoard, useRefreshBoard } from "./data";
import { StatusDot } from "./dot";
import { headerIcons } from "./presence";
import { isAnchored, setPopoverHidden } from "./web";

/** One line on what a terminal is doing now. */
function nowLine(s: BoardSession): string {
  if (!s.agent) return s.lastLine;
  if (s.state === "working" || s.state === "waiting") return s.spinner || s.activity || s.lastPrompt;
  return s.lastMessage || s.lastPrompt;
}

/**
 * The header button's dropdown: every running agent, each with its project, state and what it is doing,
 * a click on a row jumps to it, and a button opens the full Agents overview page.
 */
export function makeHeaderMenu(openBoard: () => void) {
  return function HeaderMenu({ theme, close }: PluginButtonContentProps) {
    const board = useBoard();
    const refresh = useRefreshBoard();
    const seen = useRpc(seenRpc);
    const refs = useTerminals();
    const paseo = usePaseo();
    const copyRef = useRpc(copyRefRpc);
    const clear = useRpc(clearRpc);
    const end = useRpc(endRpc);
    // the row whose actions are open, and a short note on what the last action did
    const [open, setOpen] = useState<string | null>(null);
    const [note, setNote] = useState("");
    const flash = (msg: string) => {
      setNote(msg);
      setTimeout(() => setNote(""), 2500);
    };
    const run = (msg: string, job: Promise<unknown>) =>
      job.then(() => (flash(msg), refresh())).catch((e: unknown) => flash(e instanceof Error ? e.message : String(e)));
    const rank = (s: BoardSession) => STATE_ORDER.indexOf(cardState(s));
    // every running agent, in every project, most urgent first: like a notifications list
    const sessions = (board.data?.workspaces ?? [])
      .flatMap((w) => w.sessions.filter((s) => s.agent).map((s) => ({ ...s, workspaceName: w.name })))
      .sort((a, b) => rank(a) - rank(b));

    const goTo = (s: BoardSession) => {
      const ref = refs.find((r) => r.id === s.terminalId);
      if (ref) paseo.terminals.ref(ref).focus();
      void seen({ terminalId: s.terminalId }).then(refresh);
      close();
    };

    // The app keeps hidden copies of workspace screens, and their buttons open this too, drawn in a
    // corner. Only the copy under a button on screen shows anything.
    const root = useRef<View>(null);
    // hidden, frame and all, before the first paint, until it proves to be the one under the button
    useLayoutEffect(() => setPopoverHidden(root.current, true), []);
    useEffect(() => {
      // the popover is placed after it mounts: look a few times before deciding it is a stray
      let tries = 0;
      const timer = setInterval(() => {
        tries++;
        if (isAnchored(root.current, [...headerIcons].map((r) => r.current))) {
          setPopoverHidden(root.current, false);
          clearInterval(timer);
        } else if (tries >= 8) {
          clearInterval(timer);
        }
      }, 40);
      return () => clearInterval(timer);
    }, []);
    return (
      <View
        ref={root}
        style={{ width: 340, maxHeight: 420, backgroundColor: theme.colors.surface0, padding: 8, gap: 8 }}
      >
        <ScrollView style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 2 }}>
          {sessions.length === 0 ? (
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, padding: 8 }}>No agents running</Text>
          ) : (
            sessions.map((s) => {
              const state = cardState(s);
              const color = stateColor(theme, state);
              const line = nowLine(s);
              const expanded = open === s.terminalId;
              return (
                <View key={s.terminalId}>
                <Hover
                  accessibilityRole="button"
                  accessibilityLabel={`Go to ${s.name || "terminal"}`}
                  onPress={() => goTo(s)}
                  style={({ hovered, pressed }) => ({
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 10,
                    paddingHorizontal: 8,
                    paddingVertical: 7,
                    borderRadius: 6,
                    backgroundColor: pressed ? theme.colors.border : hovered ? theme.colors.surface2 : "transparent",
                  })}
                >
                  <StatusDot size={9} color={color} blink={state === "working"} />
                  <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                      <Text
                        style={{ color: theme.colors.foreground, fontSize: 13, fontWeight: "600", flexShrink: 1 }}
                        numberOfLines={1}
                      >
                        {s.name || s.project || "terminal"}
                      </Text>
                      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, flexShrink: 2 }} numberOfLines={1}>
                        {s.workspaceName}
                      </Text>
                      <Text style={{ color, fontSize: 11 }}>{STATE_LABEL[state]}</Text>
                    </View>
                    {line ? (
                      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }} numberOfLines={1}>
                        {line}
                      </Text>
                    ) : null}
                  </View>
                  <Hover
                    accessibilityRole="button"
                    accessibilityLabel={`Actions for ${s.name || "terminal"}`}
                    onPress={() => {
                      setNote("");
                      setOpen(expanded ? null : s.terminalId);
                    }}
                    style={({ hovered, pressed }) => ({
                      width: 26,
                      height: 26,
                      borderRadius: 6,
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: 2,
                      backgroundColor: pressed || expanded ? theme.colors.border : hovered ? theme.colors.surface2 : "transparent",
                    })}
                  >
                    {[0, 1, 2].map((i) => (
                      <View
                        key={i}
                        style={{ width: 3, height: 3, borderRadius: 1.5, backgroundColor: theme.colors.foregroundMuted }}
                      />
                    ))}
                  </Hover>
                </Hover>
                {expanded ? (
                  <View style={{ paddingLeft: 27, paddingRight: 8, paddingBottom: 8, gap: 6 }}>
                    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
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
                    </View>
                    {note ? <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{note}</Text> : null}
                  </View>
                ) : null}
                </View>
              );
            })
          )}
        </ScrollView>
        <Hover
          accessibilityRole="button"
          accessibilityLabel="Open full overview"
          onPress={() => {
            close();
            openBoard();
          }}
          style={({ hovered, pressed }) => ({
            height: 36,
            borderRadius: 8,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: theme.colors.accent,
            opacity: pressed ? 0.75 : hovered ? 0.88 : 1,
          })}
        >
          <Text style={{ color: theme.colors.accentForeground, fontSize: 13, fontWeight: "600" }}>Open full overview</Text>
        </Hover>
      </View>
    );
  };
}
