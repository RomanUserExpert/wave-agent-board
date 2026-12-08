import type { PluginServerContext } from "@getpaseo/plugin/server";
import {
  cancelEnd,
  clearTerminal,
  endSession,
  launchers,
  markSeen,
  pruneImages,
  restoreTerminals,
  setLayout,
  onStatusChange,
  chimeForClient,
  setOrder,
  sendInput,
  sessionReference,
  setConfig,
  snapshot,
  startAgent,
  startEnd,
  usePaseoApi,
} from "./server/board";
import {
  clearRpc,
  configRpc,
  copyRefRpc,
  endRpc,
  launchersRpc,
  restoreRpc,
  changesSub,
  chimeRpc,
  orderRpc,
  layoutRpc,
  seenRpc,
  sendRpc,
  snapshotRpc,
  startRpc,
} from "./shared/board";

export default function contribute(server: PluginServerContext) {
  pruneImages();

  server.handle(snapshotRpc, async (_input, { paseo }) => {
    usePaseoApi(paseo);
    return snapshot();
  });
  server.handle(seenRpc, async ({ terminalId }, { paseo }) => {
    usePaseoApi(paseo);
    markSeen(terminalId);
    return { ok: true };
  });
  server.handle(sendRpc, async ({ terminalId, text, images }, { paseo }) => {
    usePaseoApi(paseo);
    if (!text.trim()) throw new Error("text is required");
    await sendInput(terminalId, text, images ?? {});
    return { ok: true };
  });
  server.handle(copyRefRpc, async ({ terminalId }, { paseo }) => {
    usePaseoApi(paseo);
    return { text: await sessionReference(terminalId) };
  });
  server.handle(endRpc, async ({ terminalId, now, cancel }, { paseo }) => {
    usePaseoApi(paseo);
    if (cancel) cancelEnd(terminalId);
    else if (now) {
      cancelEnd(terminalId);
      await endSession(terminalId);
    } else startEnd(terminalId);
    return { ok: true };
  });
  server.handle(clearRpc, async ({ terminalIds }, { paseo }) => {
    usePaseoApi(paseo);
    const single = terminalIds.length === 1;
    const results: Record<string, "cleared" | "skipped" | "failed"> = {};
    for (const id of terminalIds) {
      try {
        results[id] = await clearTerminal(id, single);
      } catch (e) {
        results[id] = "failed";
        if (single) throw e;
      }
    }
    return { results };
  });
  server.handle(launchersRpc, async () => launchers());
  server.handle(startRpc, async ({ terminalId, provider, mode }, { paseo }) => {
    usePaseoApi(paseo);
    await startAgent(terminalId, provider, mode);
    return { ok: true };
  });
  server.handle(configRpc, async (patch) => setConfig(patch));
  server.handle(restoreRpc, async (_input, { paseo }) => {
    usePaseoApi(paseo);
    return restoreTerminals();
  });
  server.handle(changesSub, async (_input, { push, signal }) => {
    const off = onStatusChange(() => void push({ at: Date.now() }).catch(() => {}));
    await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }));
    off();
  });
  server.handle(orderRpc, async (input) => setOrder(input));
  server.handle(chimeRpc, async () => chimeForClient());
  server.handle(layoutRpc, async ({ panes, titles }) => {
    setLayout(panes, titles);
    return { ok: true };
  });

  return () => {};
}
