import type { PluginClientContext } from "@getpaseo/plugin/client";
import { changesSub, chimeRpc, snapshotRpc } from "../shared/board";
import { cardState } from "./data";

/**
 * On phones: plays the finish chime when an agent becomes done, as the PC does. Only while the app
 * is open; a backgrounded app runs no code. Follows the board's Sound setting and volume.
 */
export function phoneChime(client: PluginClientContext) {
  let done: Set<string> | null = null; // null until the first look, which only sets the baseline
  let busy = false;
  let stopped = false;

  const check = async () => {
    if (busy || stopped) return;
    busy = true;
    try {
      const data = await client.rpc(snapshotRpc, {});
      const now = new Set(
        data.workspaces.flatMap((w) => w.sessions.filter((s) => cardState(s) === "done").map((s) => s.terminalId)),
      );
      const fresh = done ? [...now].some((id) => !done!.has(id)) : false;
      done = now;
      if (fresh && data.config.sound) {
        const chime = await client.rpc(chimeRpc, {});
        // older apps have no playAudio
        if (chime.sound && chime.base64 && typeof client.playAudio === "function")
          await client.playAudio({ base64: chime.base64, mimeType: "audio/wav" });
      }
    } catch {
      // offline for a moment; the next check catches up
    } finally {
      busy = false;
    }
  };

  const sub = client.subscribe(changesSub, {}, () => void check());
  const timer = setInterval(check, 3000);
  void check();
  return () => {
    stopped = true;
    clearInterval(timer);
    sub();
  };
}
