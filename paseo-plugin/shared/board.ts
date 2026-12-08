import { defineRpc, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";

export const sessionState = z.enum(["working", "waiting", "idle", "shell"]);
export type SessionState = z.infer<typeof sessionState>;

export const boardSession = z.object({
  terminalId: z.string(),
  workspaceId: z.string(),
  name: z.string(),
  project: z.string(),
  state: sessionState,
  /** Finished and not looked at yet. */
  unread: z.boolean(),
  /** Claude Code is running in this terminal. */
  agent: z.boolean(),
  /** Hooks know this session (task, tool); false for sessions started before them. */
  hooked: z.boolean(),
  task: z.string(),
  activity: z.string(),
  spinner: z.string(),
  recap: z.string(),
  lastMessage: z.string(),
  /** Your last prompt in this session. */
  lastPrompt: z.string(),
  lastLine: z.string(),
  bgAgents: z.number(),
  since: z.number().nullable(),
  ending: z.enum(["waiting", "wrapping-up"]).nullable(),
  sessionId: z.string(),
});
export type BoardSession = z.infer<typeof boardSession>;

/** The page's own order: projects, and each project's terminals by name ("name#2" for a second of a name). */
export const boardOrder = z.object({
  workspaces: z.array(z.string()),
  terminals: z.record(z.string(), z.array(z.string())),
});
export type BoardOrder = z.infer<typeof boardOrder>;
export const boardConfig = z.object({
  sound: z.boolean(),
  volume: z.number(),
  order: boardOrder.optional(),
  /** Plain terminals shown on the page (Show/Hide plain terminals). */
  showShells: z.boolean().optional(),
});
export type BoardConfig = z.infer<typeof boardConfig>;

export const snapshotRpc = defineRpc({
  name: "board.snapshot",
  input: z.object({}),
  output: z.object({
    workspaces: z.array(
      z.object({ id: z.string(), name: z.string(), sessions: z.array(boardSession) }),
    ),
    config: boardConfig,
    generatedAt: z.number(),
  }),
});

const byTerminal = z.object({ terminalId: z.string() });
const ok = z.object({ ok: z.boolean() });

export const seenRpc = defineRpc({ name: "board.seen", input: byTerminal, output: ok });

export const sendRpc = defineRpc({
  name: "board.send",
  input: z.object({
    terminalId: z.string(),
    text: z.string(),
    /** "N" -> data URL, for each [Image #N] in the text. */
    images: z.record(z.string(), z.string()).optional(),
  }),
  output: ok,
});

export const copyRefRpc = defineRpc({
  name: "board.copy-ref",
  input: byTerminal,
  output: z.object({ text: z.string() }),
});

export const endRpc = defineRpc({
  name: "board.end",
  input: z.object({ terminalId: z.string(), now: z.boolean().optional(), cancel: z.boolean().optional() }),
  output: ok,
});

export const clearRpc = defineRpc({
  name: "board.clear",
  input: z.object({ terminalIds: z.array(z.string()).min(1) }),
  output: z.object({ results: z.record(z.string(), z.enum(["cleared", "skipped", "failed"])) }),
});

export const launcherMode = z.object({
  id: z.string(),
  label: z.string(),
  hint: z.string(),
  command: z.string(),
});
export const launchersRpc = defineRpc({
  name: "board.launchers",
  input: z.object({}),
  output: z.record(z.string(), z.object({ label: z.string(), modes: z.array(launcherMode) })),
});

export const startRpc = defineRpc({
  name: "board.start",
  input: z.object({ terminalId: z.string(), provider: z.string(), mode: z.string() }),
  output: ok,
});

export const configRpc = defineRpc({
  name: "board.config",
  input: z.object({ sound: z.boolean().optional(), volume: z.number().optional(), showShells: z.boolean().optional() }),
  output: boardConfig,
});

/** Called once by the app when it starts: reopens the terminals the last run had open. */
export const restoreRpc = defineRpc({
  name: "board.restore",
  input: z.object({}),
  output: z.object({
    opened: z.number(),
    /** Workspaces whose terminals were split across panes: terminal ids per pane, in reading order. */
    layouts: z.array(z.object({ workspaceId: z.string(), panes: z.array(z.array(z.string())) })),
  }),
});


/** The desktop app reports how a workspace's terminals are split across panes, so a restart keeps it. */
export const layoutRpc = defineRpc({
  name: "board.layout",
  input: z.object({
    workspaceId: z.string(),
    panes: z.array(z.array(z.string())),
    /** Each terminal tab's title as the app shows it (the name you gave the tab). */
    titles: z.record(z.string(), z.string()).optional(),
  }),
  output: ok,
});

/** Fires when an agent's status changes (a hook wrote it), so the board refreshes at once, not on the next poll. */
export const changesSub = defineSubscription({
  name: "board.changes",
  input: z.object({}),
  event: z.object({ at: z.number() }),
});

/** The finish chime at the set volume, as base64 WAV, for clients that play it themselves (phones). */
export const chimeRpc = defineRpc({
  name: "board.chime",
  input: z.object({}),
  output: z.object({ sound: z.boolean(), base64: z.string() }),
});

/** Saves an order set by dragging: the projects, or one project's terminals. */
export const orderRpc = defineRpc({
  name: "board.order",
  input: z.object({
    workspaces: z.array(z.string()).optional(),
    workspaceId: z.string().optional(),
    terminals: z.array(z.string()).optional(),
  }),
  output: ok,
});
