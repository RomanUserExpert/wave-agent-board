import type { PluginClientContext } from "@getpaseo/plugin/client";
import { Platform } from "react-native";
import { BoardScreen } from "./client/board";
import { TerminalsItem, WorkspaceTerminalsBadge } from "./client/panel";
import { WorkspaceHeaderIcon } from "./client/presence";
import { makeHeaderMenu } from "./client/header-menu";
import { restoreRpc } from "./shared/board";
import { trackLayouts } from "./client/layout";
import { phoneChime } from "./client/phone-chime";

export default function contribute(client: PluginClientContext) {
  const removeScreen = client.addScreen({ id: "board", title: "Agents overview", Component: BoardScreen });
  // Reopen the terminals (and Claude sessions) the last run had open; the server does it once per start.
  // On desktop their split panes come back too (phones have no splits).
  const layouts = Platform.OS === "web" ? trackLayouts(client) : undefined;
  // phones play the finish chime themselves; the desktop app is on the PC that already plays it
  const stopChime = Platform.OS === "web" ? undefined : phoneChime(client);
  client
    .rpc(restoreRpc, {})
    .then((r) => layouts?.restore(r.layouts ?? []))
    .catch(() => layouts?.restore([]));

  // On desktop, the app opens on this page. Not on phones, where it would take over the screen.
  const openOnLaunch =
    Platform.OS === "web" ? setTimeout(() => client.openScreen({ screenId: "board" }), 800) : undefined;
  const removeItem = client.addSidebarHeaderItem({
    id: "terminals",
    title: "Agents overview",
    Component: TerminalsItem,
  });
  const removeBadge = client.addWorkspaceRowBadgeItem({
    id: "terminal-status",
    title: "Terminal status",
    icon: "SquareTerminal",
    Component: WorkspaceTerminalsBadge,
  });
  const removeCommand = client.addCommandCenterItem({
    id: "open-board",
    title: "Open Agents overview",
    icon: "SquareTerminal",
    context: "global",
    onSelect({ openScreen }) {
      openScreen({ screenId: "board" });
    },
  });

  // A header button on every workspace: shows its state, opens the board, and tells the board which
  // terminal is on screen. Workspaces come and go, so the list is refreshed now and then.
  const HeaderMenu = makeHeaderMenu(() => client.openScreen({ screenId: "board" }));
  const buttons = new Map<string, { remove(): void }>();
  let stopped = false;
  const syncButtons = async () => {
    try {
      const { entries } = await client.paseo.workspaces.list();
      if (stopped) return;
      const ids = new Set(entries.map((w) => w.id));
      for (const id of ids) {
        if (buttons.has(id)) continue;
        buttons.set(
          id,
          client.addHeaderButton({
            // button ids must match /^[a-z][a-z0-9-]*$/, so wks_… becomes wks-…
            id: `board-${id.toLowerCase().replace(/[^a-z0-9-]/g, "-")}`,
            workspaceId: id,
            button: {
              title: "Agents overview",
              icon: WorkspaceHeaderIcon,
              behavior: { kind: "popover", Content: HeaderMenu },
            },
          }),
        );
      }
      for (const [id, b] of buttons) if (!ids.has(id)) (b.remove(), buttons.delete(id));
      layouts?.sync(ids);
    } catch {
      // not connected yet; the next round tries again
    }
  };
  void syncButtons();
  const timer = setInterval(syncButtons, 10_000);

  return () => {
    clearTimeout(openOnLaunch);
    stopped = true;
    clearInterval(timer);
    layouts?.stop();
    stopChime?.();
    for (const b of buttons.values()) b.remove();
    removeScreen();
    removeItem();
    removeBadge();
    removeCommand();
  };
}
