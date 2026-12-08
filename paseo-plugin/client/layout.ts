import type { PluginClientContext, PluginWorkspaceLayout, PluginWorkspaceLayoutState } from "@getpaseo/plugin/client";
import { layoutRpc } from "../shared/board";

const TERMINAL_PANEL = "paseo/terminal";

/** Terminal ids per split pane, in reading order. Panes without terminals are left out. */
function terminalPanes(state: PluginWorkspaceLayoutState): string[][] {
  return state.panes
    .filter((p) => p.kind === "main")
    .map((p) =>
      p.tabIds
        .map((id) => state.tabs.find((t) => t.id === id))
        .filter((t) => t?.panelId === TERMINAL_PANEL && typeof t.params.terminalId === "string")
        .map((t) => String(t!.params.terminalId)),
    )
    .filter((ids) => ids.length > 0);
}

/** Each terminal tab's title, by terminal id: the name the page shows and a restart keeps. */
function terminalTitles(state: PluginWorkspaceLayoutState): Record<string, string> {
  const titles: Record<string, string> = {};
  for (const t of state.tabs) {
    if (t.panelId === TERMINAL_PANEL && typeof t.params.terminalId === "string" && t.title.trim()) {
      titles[t.params.terminalId] = t.title.trim();
    }
  }
  return titles;
}

/**
 * Puts the restored terminals back into their panes: the first pane's terminals stay where the app
 * opened them, each next pane is split off to the right of the one before. Returns false while some
 * terminal has no tab yet.
 */
function arrange(layout: PluginWorkspaceLayout, panes: string[][]): boolean {
  const state = layout.get();
  const tabOf = (terminalId: string) =>
    state.tabs.find((t) => t.panelId === TERMINAL_PANEL && t.params.terminalId === terminalId);
  if (!panes.flat().every(tabOf)) return false;
  if (JSON.stringify(terminalPanes(state)) === JSON.stringify(panes)) return true; // already so
  let prev = tabOf(panes[0][0])!.paneId;
  if (!prev) return true; // a phone: no splits
  for (let i = 0; i < panes.length; i++) {
    for (const [j, terminalId] of panes[i].entries()) {
      const tab = tabOf(terminalId)!;
      if (i === 0) {
        if (tab.paneId !== prev) layout.move(tab.id, { type: "pane", paneId: prev });
      } else if (j === 0) {
        prev = layout.move(tab.id, { type: "split", paneId: prev, side: "right" }).paneId ?? prev;
      } else {
        layout.move(tab.id, { type: "pane", paneId: prev });
      }
    }
  }
  return true;
}

/**
 * Keeps split panes across restarts, on desktop. Reports every workspace's panes to the server (it
 * saves them with the terminals), and rebuilds the splits of the restored workspaces once their
 * terminal tabs appear. A workspace is not reported until it is rebuilt, so the app's one-pane
 * start doesn't overwrite what was saved.
 */
export function trackLayouts(client: PluginClientContext) {
  const pending = new Map<string, string[][]>();
  const watched = new Map<string, () => void>();
  const sent = new Map<string, string>();
  // nothing is reported before the restore answers: until then every workspace is still one pane
  let ready = false;

  const check = (workspaceId: string) => {
    if (!ready) return;
    try {
      const layout = client.workspaceLayout(workspaceId);
      const want = pending.get(workspaceId);
      if (want) {
        if (!arrange(layout, want)) return;
        pending.delete(workspaceId);
      }
      const state = layout.get();
      const panes = terminalPanes(state);
      const titles = terminalTitles(state);
      const json = JSON.stringify([panes, titles]);
      if (sent.get(workspaceId) === json) return;
      sent.set(workspaceId, json);
      void client.rpc(layoutRpc, { workspaceId, panes, titles }).catch(() => sent.delete(workspaceId));
    } catch {
      // the app doesn't know this workspace yet
    }
  };

  const watch = (workspaceId: string) => {
    if (watched.has(workspaceId)) return;
    try {
      watched.set(workspaceId, client.workspaceLayout(workspaceId).subscribe(() => check(workspaceId)));
    } catch {
      return;
    }
    check(workspaceId);
  };

  return {
    /** The splits the server restored terminals into. */
    restore(layouts: { workspaceId: string; panes: string[][] }[]) {
      for (const l of layouts) pending.set(l.workspaceId, l.panes);
      ready = true;
      for (const id of new Set([...watched.keys(), ...pending.keys()])) check(id);
    },
    /** Called with the current workspaces; also retries what is still pending. */
    sync(workspaceIds: Iterable<string>) {
      for (const id of workspaceIds) watch(id);
      for (const id of pending.keys()) check(id);
    },
    stop() {
      for (const unsubscribe of watched.values()) unsubscribe();
      watched.clear();
    },
  };
}
