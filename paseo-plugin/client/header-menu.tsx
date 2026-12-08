import { usePaseo, useRpc, useTerminals, type PluginButtonContentProps } from "@getpaseo/plugin/client";
import { ScrollView } from "@getpaseo/plugin/client/ui";
import { useEffect, useLayoutEffect, useRef } from "react";
import { Text, View } from "react-native";
import { seenRpc, type BoardSession } from "../shared/board";
import { Hover } from "./board";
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
              return (
                <Hover
                  key={s.terminalId}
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
                </Hover>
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
