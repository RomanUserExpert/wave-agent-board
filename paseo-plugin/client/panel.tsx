import type { PluginSidebarItemProps, PluginWorkspaceRowBadgeItemProps } from "@getpaseo/plugin/client";
import { SidebarRow, WorkspaceRowBadge } from "@getpaseo/plugin/client/ui";
import { Text, View } from "react-native";
import { Spinner } from "./spinner";
import { cardState, STATE_LABEL, stateColor, useBoard, type CardState } from "./data";

const COUNTED: readonly CardState[] = ["waiting", "done", "working"];

/** Sidebar row: "terminals", with live counts of what needs a look; opens the board page. */
export function TerminalsItem({ theme, currentScreen, openScreen }: PluginSidebarItemProps) {
  const board = useBoard();
  const states = (board.data?.workspaces ?? []).flatMap((w) => w.sessions).map(cardState);
  return (
    <SidebarRow
      icon="SquareTerminal"
      label="Agents overview"
      active={currentScreen?.screenId === "board"}
      onPress={() => openScreen({ screenId: "board" })}
      trailing={
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingRight: 4 }}>
          {COUNTED.map((state) => {
            const n = states.filter((s) => s === state).length;
            if (n === 0) return null;
            return (
              <View key={state} style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                {state === "working" ? (
                  <Spinner size={11} color={stateColor(theme, state)} />
                ) : (
                  <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: stateColor(theme, state) }} />
                )}
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{n}</Text>
              </View>
            );
          })}
        </View>
      }
    />
  );
}

const BADGE: Record<"waiting" | "done" | "working", { icon: string | typeof Spinner; tone: "warning" | "info" | "success" }> = {
  waiting: { icon: "CircleAlert", tone: "warning" },
  done: { icon: "CircleCheck", tone: "info" },
  working: { icon: Spinner, tone: "success" },
};

/** Under each workspace in the sidebar: its most urgent agent state, with a count. */
export function WorkspaceTerminalsBadge({ workspaceId }: PluginWorkspaceRowBadgeItemProps) {
  const board = useBoard();
  const states = board.data?.workspaces.find((w) => w.id === workspaceId)?.sessions.map(cardState) ?? [];
  for (const state of ["waiting", "done", "working"] as const) {
    const n = states.filter((s) => s === state).length;
    if (n > 0) {
      const label = n > 1 ? `${n} ${STATE_LABEL[state]}` : STATE_LABEL[state];
      return <WorkspaceRowBadge icon={BADGE[state].icon} tone={BADGE[state].tone} label={label} />;
    }
  }
  return null;
}
