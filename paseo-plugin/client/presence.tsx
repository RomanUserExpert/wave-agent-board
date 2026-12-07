import { useRpc, useWorkspaceLayout, type PluginButtonIconProps } from "@getpaseo/plugin/client";
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { seenRpc } from "../shared/board";
import { cardState, stateColor, useBoard, useRefreshBoard } from "./data";
import { Spinner } from "./spinner";
import { isOnScreen } from "./web";

/** Whether the view behind `ref` is on screen now, checked every second (always true off the web). */
function useOnScreen(ref: { current: unknown }) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const check = () => setVisible(isOnScreen(ref.current));
    check();
    const timer = setInterval(check, 1000);
    return () => clearInterval(timer);
  }, [ref]);
  return visible;
}

/**
 * The icon of the header button each workspace gets, and where the board learns what you are looking
 * at: a finished session in the focused tab counts as seen, the way the active tab did in Wave. The
 * app keeps the screens of workspaces you left mounted but hidden, so this checks that its header is
 * actually on screen and the window isn't minimized.
 */
export function WorkspaceHeaderIcon({ workspaceId, size, color, theme }: PluginButtonIconProps) {
  const board = useBoard();
  const refresh = useRefreshBoard();
  const seen = useRpc(seenRpc);
  const ref = useRef<View>(null);
  const onScreen = useOnScreen(ref);
  // every value of the focused tab's params: a terminal tab names its terminal there
  const focusedParams = useWorkspaceLayout(workspaceId, (state) => {
    const tab = state.tabs.find((t) => t.id === state.focusedTabId);
    return tab ? Object.values(tab.params).map(String).join("|") : "";
  });
  const sessions = board.data?.workspaces.find((w) => w.id === workspaceId)?.sessions ?? [];
  const lookedAt = onScreen
    ? sessions.find((s) => s.unread && focusedParams.split("|").includes(s.terminalId))
    : undefined;

  useEffect(() => {
    if (lookedAt) void seen({ terminalId: lookedAt.terminalId }).then(refresh);
  }, [lookedAt?.terminalId, focusedParams]);

  const states = sessions.map(cardState);
  const top = (["waiting", "done", "working"] as const).find((st) => states.includes(st));
  return (
    <View ref={ref} style={{ width: size, height: size, alignItems: "center", justifyContent: "center" }}>
      {top === "working" ? (
        <Spinner size={size} color={stateColor(theme, "working")} />
      ) : (
        <View
          style={{
            width: size * 0.5,
            height: size * 0.5,
            borderRadius: size * 0.25,
            backgroundColor: top ? stateColor(theme, top) : "transparent",
            borderWidth: top ? 0 : 1.5,
            borderColor: color,
          }}
        />
      )}
    </View>
  );
}
