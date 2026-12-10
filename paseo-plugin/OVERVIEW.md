# Agents overview

A page with every Claude Code session running in your Paseo terminals, grouped by project, most urgent first: working, needs you, done (finished and not looked at yet), idle. Plain terminals are listed below the agents.

Each agent card shows your last message (INPUT) and the agent's reply (OUTPUT); while it works, what it is doing right now. From the card you can message the agent, copy its session ID and transcript path, run `/clear`, end the session after a wrap-up turn, or exit at once. A plain terminal's card starts Claude Code, Codex or Cursor in a chosen permission mode. The arrow in a card's corner jumps to its terminal.

The sidebar row counts what needs a look, each workspace row gets a badge with its most urgent state, and each workspace header gets a button: an outlined square whose dot shows the most urgent state across all agents (grey idle, blinking green working, blue finished and unseen, amber needs you). It opens a dropdown of every running agent; click a row to jump to it, or open the full overview. A "done" mark clears when the terminal is the focused tab of the workspace on screen, and only while the window is visible.

## Setup

Status, task and the last exchange come from the Claude Code hooks of [wave-agent-board](https://github.com/RomanUserExpert/wave-agent-board) (`paseo` branch): install its hooks, and the plugin reads `~/.wave-agent-board/status/paseo-<terminal>.json` and the session transcript. Without the hooks, the plugin still reads each terminal's screen and shows the state, but not the task or the exchange.

The finish chime (Sound on/off and volume in the page header) plays on the Windows PC, and on a phone while the Paseo app is open there. The board refreshes the moment a hook writes a status, so the done mark appears with the chime.

Terminals that outlive the app also keep their split panes: on desktop the plugin records which pane each terminal tab sits in and rebuilds the splits after a restart (left to right; Paseo does not expose split direction or sizes).

## Limits

- Detects Claude Code only; Codex or Cursor running in a terminal shows as a plain terminal.
- Images can't be pasted into the message box yet.

The page header's Refresh button re-reads every terminal at once instead of waiting for the 2-second poll. A terminal back at its shell prompt after `/exit` counts as a plain terminal, even with Claude Code's footer still on screen above it.

On desktop, drag a card by its grip to reorder it within its project, or a project by the grip beside its name; the order is kept across restarts. Show/Hide plain terminals is remembered too.

Cards are titled with the terminal tab's name (Rename terminal in the tab's menu); a restored terminal reopens under that name.
