import { useRpc, useWorkspaceLayout, type PluginButtonIconProps } from "@getpaseo/plugin/client";
import { useEffect } from "react";
import { View } from "react-native";
import { seenRpc } from "../shared/board";
import { cardState, stateColor, useBoard, useRefreshBoard } from "./data";
import { Spinner } from "./spinner";

/**
 * The icon of the header button each workspace gets. A header is drawn only while its workspace is
 * on screen, so this is also where the board learns what you are looking at: a finished session in
 * the focused tab counts as seen, the way the active tab did in Wave.
 */
export function WorkspaceHeaderIcon({ workspaceId, size, color, theme }: PluginButtonIconProps) {
  const board = useBoard();
  const refresh = useRefreshBoard();
  const seen = useRpc(seenRpc);
  // every value of the focused tab's params: a terminal tab names its terminal there
  const focusedParams = useWorkspaceLayout(workspaceId, (state) => {
    const tab = state.tabs.find((t) => t.id === state.focusedTabId);
    return tab ? Object.values(tab.params).map(String).join("|") : "";
  });
  const sessions = board.data?.workspaces.find((w) => w.id === workspaceId)?.sessions ?? [];
  const lookedAt = sessions.find((s) => s.unread && focusedParams.split("|").includes(s.terminalId));

  useEffect(() => {
    if (lookedAt) void seen({ terminalId: lookedAt.terminalId }).then(refresh);
  }, [lookedAt?.terminalId, focusedParams]);

  const states = sessions.map(cardState);
  const top = (["waiting", "done", "working"] as const).find((st) => states.includes(st));
  if (top === "working") return <Spinner size={size} color={stateColor(theme, "working")} />;
  return (
    <View style={{ width: size, height: size, alignItems: "center", justifyContent: "center" }}>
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
    </View>
  );
}
