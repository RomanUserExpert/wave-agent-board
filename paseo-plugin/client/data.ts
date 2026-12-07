import { useRpc, useSubscription } from "@getpaseo/plugin/client";
import type { PluginTheme } from "@getpaseo/plugin";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { changesSub, snapshotRpc, type BoardSession } from "../shared/board";

export const BOARD_KEY = ["terminals-board"] as const;
const NO_INPUT = {};

/**
 * One shared poll of the board for the page, the sidebar row and the workspace badges, refreshed at
 * once when an agent's status changes.
 */
export function useBoard() {
  const fetchSnapshot = useRpc(snapshotRpc);
  const queryClient = useQueryClient();
  useSubscription(changesSub, NO_INPUT, () => void queryClient.invalidateQueries({ queryKey: BOARD_KEY }));
  return useQuery({
    queryKey: BOARD_KEY,
    queryFn: () => fetchSnapshot({}),
    refetchInterval: 2000,
    refetchIntervalInBackground: true,
  });
}

export function useRefreshBoard() {
  const client = useQueryClient();
  return () => client.invalidateQueries({ queryKey: BOARD_KEY });
}

/** What a card shows as its state: finished-and-unseen counts as its own state. */
export type CardState = "working" | "waiting" | "done" | "idle" | "shell";
export const cardState = (s: BoardSession): CardState => (s.state === "idle" && s.unread ? "done" : s.state);

export const STATE_LABEL: Record<CardState, string> = {
  working: "working",
  waiting: "needs you",
  done: "done",
  idle: "idle",
  shell: "terminal",
};

/** Most urgent first. */
export const STATE_ORDER: readonly CardState[] = ["waiting", "done", "working", "idle", "shell"];

/** The theme has no blue (its accent can be green, like working), so done gets the info-badge blue. */
const DONE_BLUE = "#3b82f6";

export function stateColor(theme: PluginTheme, state: CardState): string {
  switch (state) {
    case "working":
      return theme.colors.statusSuccess;
    case "waiting":
      return theme.colors.statusWarning;
    case "done":
      return DONE_BLUE;
    case "idle":
      return theme.colors.foregroundMuted;
    default:
      return theme.colors.border;
  }
}
