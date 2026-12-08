import { useRpc, useWorkspaceLayout, type PluginButtonIconProps } from "@getpaseo/plugin/client";
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { StatusDot } from "./dot";
import { seenRpc } from "../shared/board";
import { cardState, stateColor, useBoard, useRefreshBoard } from "./data";
import { isOnScreen } from "./web";

/** The header icons now mounted: a popover checks it opened from one that is on screen. */
export const headerIcons = new Set<{ current: unknown }>();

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
  useEffect(() => {
    headerIcons.add(ref);
    return () => void headerIcons.delete(ref);
  }, []);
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

  // one indicator for every agent in every project: needs you (yellow), finished and unseen (blue),
  // working (blinking green), otherwise grey
  const states = (board.data?.workspaces ?? []).flatMap((w) => w.sessions.filter((x) => x.agent).map(cardState));
  const top = (["waiting", "done", "working"] as const).find((st) => states.includes(st));
  // a rounded square outline, like Lucide's Square, with the status dot in its middle. Whole pixels,
  // with the dot's leftover space even on both sides, or the dot lands half a pixel off center.
  const border = 2;
  let box = size;
  let dot = Math.max(6, Math.round(size * 0.42));
  if ((size - box) % 2) box -= 1;
  if ((box - 2 * border - dot) % 2) dot += 1;
  const inset = (box - 2 * border - dot) / 2;
  return (
    <View ref={ref} style={{ width: size, height: size, alignItems: "center", justifyContent: "center" }}>
      <View style={{ width: box, height: box }}>
        {/* the outline, in the grey of the app's own header icons */}
        <View
          style={{
            position: "absolute",
            left: 0,
            top: 0,
            right: 0,
            bottom: 0,
            borderRadius: Math.round(size * 0.2),
            borderWidth: border,
            borderColor: "#D0D0D4",
          }}
        />
        <View style={{ position: "absolute", left: border + inset, top: border + inset }}>
          <StatusDot
            size={dot}
            color={top ? stateColor(theme, top) : theme.colors.foregroundMuted}
            blink={top === "working"}
          />
        </View>
      </View>
    </View>
  );
}

