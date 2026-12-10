// The wave-agent-board logic, on Paseo terminals.
// Claude Code hooks (wave-agent-board/src/hook.mjs) write ~/.wave-agent-board/status/paseo-<terminalId>.json;
// the screen, read through Paseo, tells whether the agent is actually running right now.
/// <reference types="node" />
import { execCommand, type PluginHandlerContext } from "@getpaseo/plugin/server";

type PaseoApi = PluginHandlerContext["paseo"];
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { BoardConfig, BoardSession, SessionState } from "../shared/board";

const HOME_DIR = path.join(os.homedir(), ".wave-agent-board");
const STATUS_DIR = path.join(HOME_DIR, "status");
const CONFIG_FILE = path.join(HOME_DIR, "config.json");
const SEEN_FILE = path.join(HOME_DIR, "paseo-seen.json");
const IMAGES_DIR = path.join(HOME_DIR, "images");

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

// ---------- files ----------
function readJson<T = any>(file: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as T;
  } catch {
    return null;
  }
}

function writeJson(file: string, data: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data));
  fs.renameSync(tmp, file);
}

interface HookStatus {
  state?: "idle" | "working" | "waiting" | "ended";
  task?: string;
  activity?: string;
  lastMessage?: string;
  sessionId?: string;
  transcriptPath?: string;
  cwd?: string;
  updatedAt?: number;
  workingSince?: number | null;
  doneAt?: number | null;
}
const statusOf = (terminalId: string) => readJson<HookStatus>(path.join(STATUS_DIR, `paseo-${terminalId}.json`));

export function getConfig(): BoardConfig & Record<string, any> {
  return { sound: true, volume: 27, ...(readJson(CONFIG_FILE) || {}) };
}

function clip(s: unknown, n = 300) {
  if (!s) return "";
  const t = String(s).replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
}

// The last exchange, read from the transcript: your last prompt and the agent's reply to it.
// The Stop hook can fire before the final reply reaches the transcript, so this is read here, cached by mtime.
type Exchange = { input: string; output: string };
const exchangeCache = new Map<string, { size: number; value: Exchange }>();

/** A typed prompt, or "" for tool results, slash-command plumbing and other non-prompts. */
function promptText(obj: any): string {
  if (obj.type !== "user" || obj.isMeta || obj.isCompactSummary) return "";
  const content = obj.message?.content;
  let text = "";
  if (typeof content === "string") text = content;
  else if (Array.isArray(content)) {
    if (content.some((c: any) => c.type === "tool_result")) return "";
    text = content.filter((c: any) => c.type === "text").map((c: any) => c.text).join(" ");
  }
  text = text.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, "").trim();
  if (!text || /^(<command-|<local-command|Caveat:|\[Request interrupted)/.test(text)) return "";
  return text;
}

function assistantText(obj: any): string {
  if (obj.type !== "assistant" || !Array.isArray(obj.message?.content)) return "";
  return obj.message.content
    .filter((c: any) => c.type === "text")
    .map((c: any) => c.text)
    .join(" ")
    .trim();
}

function parseLine(line: string): any {
  // cheap filter first: most lines are tool calls and results
  const isUser = line.includes('"type":"user"') && !line.includes('"tool_result"');
  const isAssistant = line.includes('"type":"assistant"') && line.includes('"text"');
  if (!isUser && !isAssistant) return null;
  try {
    const obj = JSON.parse(line);
    return obj.isSidechain ? null : obj;
  } catch {
    return null; // a partial line
  }
}

function readRange(file: string, start: number, end: number): string {
  const len = end - start;
  if (len <= 0) return "";
  const fd = fs.openSync(file, "r");
  try {
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, start);
    return buf.toString("utf8");
  } finally {
    fs.closeSync(fd);
  }
}

/** First read of a transcript: from the end back, in growing tails, until the last prompt turns up. */
function scanBack(file: string, size: number): Exchange {
  let input = "";
  let output = "";
  for (const want of [1, 8, 64].map((mb) => mb * 1024 * 1024)) {
    const len = Math.min(size, want);
    output = "";
    for (const line of readRange(file, size - len, size).split("\n").reverse()) {
      const obj = parseLine(line);
      if (!obj) continue;
      const text = assistantText(obj);
      if (!output && text) output = clip(text, 600);
      const prompt = promptText(obj);
      if (prompt) {
        input = clip(prompt, 400);
        break;
      }
    }
    if (input || len === size) break;
  }
  return { input, output };
}

/**
 * Your last prompt and the agent's reply to it. The first call per transcript reads back from the end
 * once; after that only the bytes appended since are read, in order.
 */
function lastExchange(transcriptPath?: string): Exchange {
  const none = { input: "", output: "" };
  if (!transcriptPath) return none;
  try {
    const size = fs.statSync(transcriptPath).size;
    const hit = exchangeCache.get(transcriptPath);
    if (hit && hit.size === size) return hit.value;
    if (!hit || size < hit.size) {
      // first read, or the file was rewritten: only whole lines count, so start at the end
      const value = scanBack(transcriptPath, size);
      exchangeCache.set(transcriptPath, { size, value });
      return value;
    }
    const chunk = readRange(transcriptPath, hit.size, size);
    // keep a trailing partial line for the next read
    const lastNewline = chunk.lastIndexOf("\n");
    if (lastNewline < 0) return hit.value;
    let { input, output } = hit.value;
    for (const line of chunk.slice(0, lastNewline).split("\n")) {
      const obj = parseLine(line);
      if (!obj) continue;
      const prompt = promptText(obj);
      if (prompt) {
        input = clip(prompt, 400);
        output = "";
        continue;
      }
      const text = assistantText(obj);
      if (text) output = clip(text, 600);
    }
    const value = { input, output };
    exchangeCache.set(transcriptPath, { size: hit.size + Buffer.byteLength(chunk.slice(0, lastNewline + 1)), value });
    return value;
  } catch {
    return none;
  }
}

// ---------- the screen ----------
const CLAUDE_UI = /bypass permissions|\? for shortcuts|esc to interrupt|shift\+tab to cycle|accept edits on|plan mode on|auto mode on/i;
// A shell prompt on the last line: Claude Code has exited, its footer is just left above it
const SHELL_PROMPT = /^(PS [^>]*>|[A-Za-z]:\\[^>]*>|\S+@\S+[^$#]*[$#])\s*$/;

// Below its footer Claude Code lists background agents ("● main", "◯ general-purpose …")
function stripAgentPanel(lines: string[]) {
  let running = 0;
  while (lines.length && (!lines[lines.length - 1].trim() || /^\s*[●◯○◉]\s+\S/.test(lines[lines.length - 1]))) {
    if (/^\s*[◯○◉]\s+\S/.test(lines.pop() as string)) running++;
  }
  return running;
}

interface Screen {
  claudeUi: boolean;
  busy: boolean;
  bgAgents: number;
  spinner: string;
  asking: boolean;
  recap: string;
  lastLine: string;
  /** Claude Code's input line ("❯ …"): the last such line followed by the box's bottom border. */
  inputLine: string;
}

function analyze(raw: readonly string[]): Screen {
  const lines = raw.map((l) => l.replace(/\r/g, ""));
  const bgAgents = stripAgentPanel(lines);
  const tail = lines.slice(-40);
  const tailText = tail.join("\n");
  const spinner = [...tail.slice(-12)]
    .reverse()
    .find((l) => /^\s*[·✢✳✶✻✽*]\s+(\S[^\n]*…\s*\(|Waiting for \d+ background)/.test(l));
  const res: Screen = {
    claudeUi:
      CLAUDE_UI.test(tail.slice(-8).join("\n")) && !SHELL_PROMPT.test((tail.filter((l) => l.trim()).pop() || "").trim()),
    busy: !!spinner || bgAgents > 0 || /esc to interrupt/i.test(tailText),
    bgAgents,
    spinner: spinner ? spinner.trim().replace(/^[·✢✳✶✻✽*]\s+/, "") : "",
    asking: /Do you want to (proceed|make this edit|create)|❯\s*1\.\s*Yes/i.test(tailText),
    recap: "",
    lastLine: (tail.filter((l) => l.trim()).pop() || "").trim().slice(0, 200),
    inputLine: "",
  };
  for (let k = tail.length - 2; k >= 0; k--) {
    if (/^❯/.test(tail[k].trim()) && /^[─━]{10,}/.test(tail[k + 1].trim())) {
      res.inputLine = tail[k].trim();
      break;
    }
  }
  let i = -1;
  tail.forEach((l, k) => {
    if (/※\s*recap:/i.test(l)) i = k;
  });
  if (i >= 0) {
    const parts = [tail[i].replace(/.*※\s*recap:\s*/i, "")];
    for (let j = i + 1; j < tail.length && tail[j].trim() && !/^[─━]+$/.test(tail[j].trim()); j++) parts.push(tail[j].trim());
    res.recap = parts.join(" ").replace(/\(disable recaps.*?\)/i, "").replace(/\s+/g, " ").trim();
  }
  return res;
}

let paseo: PaseoApi | null = null;
export function usePaseoApi(api: PaseoApi) {
  paseo = api;
}
function api(): PaseoApi {
  if (!paseo) throw new Error("Paseo is not connected yet");
  return paseo;
}

async function screen(terminalId: string): Promise<Screen | null> {
  try {
    const cap = await api().terminals.ref(terminalId).capture({ start: -60, stripAnsi: true });
    return analyze(cap.lines);
  } catch {
    return null;
  }
}

// ---------- typing into a terminal ----------
const ESC = "\x1b";
const CTRL_C = "\x03";
const CTRL_U = "\x15";
const PASTE_START = "\x1b[200~";
const PASTE_END = "\x1b[201~";

function write(terminalId: string, data: string) {
  api().terminals.ref(terminalId).write(data);
}

/** Text as a bracketed paste (keeps new lines and stops autocomplete), optionally followed by Enter. */
async function paste(terminalId: string, text: string, enter: boolean) {
  write(terminalId, PASTE_START + text + PASTE_END);
  if (enter) {
    await sleep(150);
    write(terminalId, "\r");
  }
}

async function typeLine(terminalId: string, text: string) {
  write(terminalId, text);
  await sleep(80);
  write(terminalId, "\r");
}

const IMAGE_TYPES: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp" };
const IMAGE_MARK = /\[Image #(\d+)\]/g;

function saveImage(dataUrl: string) {
  const m = /^data:(image\/[\w+.-]+);base64,(.+)$/s.exec(dataUrl);
  if (!m || !IMAGE_TYPES[m[1]]) throw new Error("unsupported image type");
  fs.mkdirSync(IMAGES_DIR, { recursive: true });
  const file = path.join(IMAGES_DIR, `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${IMAGE_TYPES[m[1]]}`);
  fs.writeFileSync(file, Buffer.from(m[2], "base64"));
  return file;
}

export function pruneImages() {
  try {
    for (const f of fs.readdirSync(IMAGES_DIR)) {
      const p = path.join(IMAGES_DIR, f);
      if (Date.now() - fs.statSync(p).mtimeMs > 7 * 86400_000) fs.rmSync(p, { force: true });
    }
  } catch {
    // no images yet
  }
}

/** [Image #N] marks become pasted file paths, which Claude Code turns into attachments. */
export async function sendInput(terminalId: string, text: string, images: Record<string, string> = {}) {
  const parts: { text: string }[] = [];
  let last = 0;
  for (const m of text.matchAll(IMAGE_MARK)) {
    const image = images[m[1]];
    if (!image) continue;
    parts.push({ text: text.slice(last, m.index) }, { text: saveImage(image) });
    last = (m.index ?? 0) + m[0].length;
  }
  parts.push({ text: text.slice(last) });
  const nonEmpty = parts.filter((p) => p.text.trim());
  for (const [i, p] of nonEmpty.entries()) {
    const isLast = i === nonEmpty.length - 1;
    await paste(terminalId, p.text.replace(/^[\r\n]+|[\r\n]+$/g, ""), isLast);
    if (!isLast) await sleep(150);
  }
  markSeen(terminalId);
}

// ---------- seen ----------
let seen: Record<string, number> = readJson(SEEN_FILE) || {};
export function markSeen(terminalId: string) {
  seen = { ...(readJson(SEEN_FILE) || {}), [terminalId]: Date.now() };
  writeJson(SEEN_FILE, seen);
  cache = null;
}

// ---------- snapshot ----------
const lastState = new Map<string, SessionState>();
const observedDoneAt = new Map<string, number>();
const pendingEnds = new Map<string, { phase: "waiting" | "wrapping-up"; cancelled: boolean }>();

function fill(terminalId: string, workspaceId: string, name: string, cwd: string, sb: Screen | null): BoardSession {
  const st = statusOf(terminalId);
  const agentRunning = sb ? sb.claudeUi : !!st && st.state !== "ended";
  const dir = st?.cwd || cwd;
  const base: BoardSession = {
    terminalId,
    workspaceId,
    name,
    project: dir ? path.basename(dir.replace(/[\\/]+$/, "")) : "",
    state: "shell",
    unread: false,
    agent: false,
    hooked: !!st && st.state !== "ended",
    task: st?.task || "",
    activity: "",
    spinner: "",
    recap: "",
    lastMessage: "",
    lastPrompt: "",
    lastLine: sb?.lastLine || "",
    bgAgents: 0,
    since: null,
    ending: null,
    sessionId: st?.sessionId || "",
  };
  if (!agentRunning) {
    lastState.set(terminalId, "shell");
    return base;
  }

  // Hooks give the meaning (task, tool); the screen tells whether the agent is running right now
  let state: SessionState = st?.state && st.state !== "ended" ? st.state : "idle";
  if (sb) {
    if (sb.asking) state = "waiting";
    else if (sb.busy) state = "working";
    else if (state === "working" && Date.now() - (st?.updatedAt || 0) > 10_000) state = "idle";
  }
  const prev = lastState.get(terminalId);
  if (prev === "working" && state === "idle") observedDoneAt.set(terminalId, Date.now());
  if (state === "working") observedDoneAt.delete(terminalId);
  lastState.set(terminalId, state);
  const doneAt = Math.max(st?.doneAt || 0, observedDoneAt.get(terminalId) || 0);
  const exchange = lastExchange(st?.transcriptPath);

  return {
    ...base,
    agent: true,
    state,
    unread: state === "idle" && doneAt > (seen[terminalId] || 0),
    activity: st?.activity || "",
    spinner: sb?.spinner || "",
    recap: sb?.recap || "",
    lastMessage: exchange.output || (exchange.input ? "" : st?.lastMessage || ""),
    lastPrompt: exchange.input || st?.task || "",
    bgAgents: sb?.bgAgents || 0,
    since: state === "working" ? st?.workingSince || null : null,
    ending: pendingEnds.get(terminalId)?.phase || null,
  };
}

type Snapshot = { workspaces: { id: string; name: string; sessions: BoardSession[] }[]; config: BoardConfig; generatedAt: number };
let cache: { at: number; data: Snapshot } | null = null;
let pending: Promise<Snapshot> | null = null;

// ---------- terminals that outlive the app ----------
// Paseo's terminals end with the app. The board keeps the list (workspace, name, directory, Claude
// session) in ~/.wave-agent-board/paseo-terminals.json and, when the app starts again, opens the
// missing ones and resumes their Claude Code sessions.
const SAVED_FILE = path.join(HOME_DIR, "paseo-terminals.json");
type SavedTerminal = {
  workspaceId: string;
  name: string;
  cwd: string;
  /** Claude Code was running here. */
  claude?: boolean;
  /** Its conversation, when it has one to resume (a session with no messages has no transcript). */
  sessionId?: string;
  /** Which split pane of the workspace held its tab, in reading order (0 or absent: the first). */
  pane?: number;
  /** Its tab's title, as you named it; a restored terminal is opened under it. */
  title?: string;
};

/** Each terminal's tab title, as the desktop app last reported it (or as restored). */
const titleOf = new Map<string, string>();

/** Each terminal's pane, as the desktop app last reported it (or as restored). */
const paneOf = new Map<string, number>();

/** The desktop app reports a workspace's panes: terminal ids per pane, in reading order. */
export function setLayout(panes: string[][], titles: Record<string, string> = {}) {
  panes.forEach((ids, i) => ids.forEach((id) => paneOf.set(id, i)));
  let changed = false;
  for (const [id, title] of Object.entries(titles)) {
    const t = title.trim();
    if (t && titleOf.get(id) !== t) (titleOf.set(id, t), (changed = true));
  }
  if (changed) cache = null;
}

export type RestoredLayout = { workspaceId: string; panes: string[][] };
const serverStartedAt = Date.now();
let restoreDone = false;
let lastSaved = "";

function hasTranscript(terminalId: string) {
  const st = statusOf(terminalId);
  return !!st?.sessionId && !!st.transcriptPath && fs.existsSync(st.transcriptPath);
}

function rememberTerminals(list: SavedTerminal[]) {
  // Right after a start the terminals are gone; wait for the restore (or two minutes without one)
  // so the empty list doesn't overwrite the saved one
  if (!restoreDone && Date.now() - serverStartedAt < 120_000) return;
  const json = JSON.stringify(list);
  if (json === lastSaved) return;
  writeJson(SAVED_FILE, list);
  lastSaved = json;
}

const psQuote = (s: string) => `'${s.replace(/'/g, "''")}'`;

/**
 * A terminal whose tab carries its name. Paseo shows the title the console sets; cmd.exe appends the
 * running command to it, PowerShell keeps it. Claude Code is told not to replace it with the topic.
 */
export function namedShell(name: string, startup?: string) {
  const script = [
    `$Host.UI.RawUI.WindowTitle = ${psQuote(name)}`,
    "$env:CLAUDE_CODE_DISABLE_TERMINAL_TITLE = '1'",
    startup,
  ]
    .filter(Boolean)
    .join("; ");
  return { command: "powershell.exe", args: ["-NoLogo", "-NoExit", "-Command", script] };
}

const claudeCommand = (t: SavedTerminal) =>
  t.sessionId
    ? `claude --dangerously-skip-permissions --resume ${t.sessionId}`
    : t.claude
      ? "claude --dangerously-skip-permissions"
      : undefined;

export async function restoreTerminals(): Promise<{ opened: number; layouts: RestoredLayout[] }> {
  if (restoreDone) return { opened: 0, layouts: [] };
  const saved = readJson<SavedTerminal[]>(SAVED_FILE) || [];
  let opened = 0;
  const layouts: RestoredLayout[] = [];
  try {
    const p = api();
    const { entries: workspaces } = await p.workspaces.list();
    for (const ws of workspaces) {
      const { entries } = await p.terminals.list({ workspaceId: ws.id });
      // match by name, counting duplicates ("Terminal 1" twice is two terminals)
      const open = new Map<string, string[]>();
      for (const t of entries) open.set(t.name, [...(open.get(t.name) || []), t.id]);
      const panes: string[][] = [];
      for (const t of saved.filter((x) => x.workspaceId === ws.id)) {
        let id = open.get(t.name)?.shift();
        if (!id) {
          const name = t.title || t.name;
          const created = await p.terminals.create({
            workspaceId: ws.id,
            name,
            cwd: t.cwd || undefined,
            ...namedShell(name, claudeCommand(t)),
          });
          id = created.id;
          opened++;
        }
        if (t.title) titleOf.set(id, t.title);
        const pane = t.pane || 0;
        paneOf.set(id, pane);
        (panes[pane] ||= []).push(id);
      }
      // the app puts new tabs in one pane; it rebuilds the splits from this
      const kept = panes.filter((ids) => ids?.length);
      if (kept.length > 1) layouts.push({ workspaceId: ws.id, panes: kept });
    }
  } finally {
    restoreDone = true;
    cache = null;
  }
  return { opened, layouts };
}

async function build(): Promise<Snapshot> {
  const p = api();
  seen = readJson(SEEN_FILE) || {};
  const { entries: workspaces } = await p.workspaces.list();
  const groups = await Promise.all(
    workspaces.map(async (ws) => {
      const { entries } = await p.terminals.list({ workspaceId: ws.id });
      const sessions = await Promise.all(
        entries.map(async (t) => fill(t.id, ws.id, titleOf.get(t.id) || t.name, t.cwd, await screen(t.id))),
      );
      const keep = sessions.map((sess, i) => ({
        workspaceId: ws.id,
        name: entries[i].name,
        cwd: entries[i].cwd,
        // only a running Claude Code session is resumed
        claude: sess.agent || undefined,
        sessionId: sess.agent && hasTranscript(entries[i].id) ? sess.sessionId : undefined,
        pane: paneOf.get(entries[i].id) || undefined,
        title: titleOf.get(entries[i].id),
      }));
      return { id: ws.id, name: ws.projectCustomName || ws.projectDisplayName, sessions, keep };
    }),
  );
  rememberTerminals(groups.flatMap((g) => g.keep));
  const { sound, volume, order, showShells } = getConfig();
  return { workspaces: groups.filter((g) => g.sessions.length).map(({ keep: _k, ...g }) => g), config: { sound, volume, order, showShells }, generatedAt: Date.now() };
}

export async function snapshot(): Promise<Snapshot> {
  if (cache && Date.now() - cache.at < 1000) return cache.data;
  pending ||= build()
    .then((data) => {
      cache = { at: Date.now(), data };
      return data;
    })
    .finally(() => {
      pending = null;
    });
  return pending;
}

async function sessionNow(terminalId: string) {
  cache = null;
  return (await snapshot()).workspaces.flatMap((w) => w.sessions).find((s) => s.terminalId === terminalId);
}

// ---------- copy reference ----------
export async function sessionReference(terminalId: string) {
  const s = await sessionNow(terminalId);
  if (!s) throw new Error("session not found");
  const st = statusOf(terminalId);
  const lines = [
    `Claude Code session "${s.project}" (Paseo terminal "${s.name}")`,
    `Session ID: ${s.sessionId || "unknown (started before the board hooks were installed)"}`,
  ];
  if (st?.transcriptPath) lines.push(`Transcript (JSONL, read it for the full context): ${st.transcriptPath}`);
  if (st?.cwd) lines.push(`Working directory: ${st.cwd}`);
  lines.push(`To message it, run: paseo terminal send-keys -l ${terminalId} "<your message>" && paseo terminal send-keys ${terminalId} Enter`);
  return lines.join("\n");
}

// ---------- end session ----------
async function claudeExited(terminalId: string, since: number) {
  for (let i = 0; i < 20; i++) {
    await sleep(250);
    const st = statusOf(terminalId);
    if (st?.state === "ended" && (st.updatedAt || 0) >= since) return true;
    const sb = await screen(terminalId);
    if (sb && !sb.claudeUi && /^(PS .*>|.*[$#>%])\s*$/.test(sb.lastLine)) return true;
  }
  return false;
}

/** Types /exit, so Claude Code shuts down the usual way; the terminal stays open. */
export async function endSession(terminalId: string) {
  const sb = await screen(terminalId);
  if (!sb?.claudeUi) throw new Error("no Claude Code session in this terminal");
  const since = Date.now();
  if (sb.busy || sb.asking) {
    write(terminalId, ESC);
    await sleep(600);
  }
  write(terminalId, CTRL_C); // clears anything typed in the prompt
  await sleep(200);
  await typeLine(terminalId, "/exit");
  if (await claudeExited(terminalId, since)) return;
  write(terminalId, CTRL_C);
  await sleep(150);
  write(terminalId, CTRL_C);
  if (!(await claudeExited(terminalId, since))) throw new Error("Claude Code didn't exit");
}

const WRAP_UP_PROMPT =
  "I'm about to close this session; it will exit as soon as you finish this reply. Before that, wrap up: " +
  "save any progress worth keeping (commit only if that is how we have been working here), update docs and memory " +
  "if this session changed something they describe, and note anything left unfinished so the next session can pick it up. " +
  "Don't start new work and don't ask me questions; if something needs my decision, list it briefly at the end.";
const WRAP_UP_TIMEOUT = 30 * 60_000;

async function wrapUpAndEnd(terminalId: string, job: { phase: "waiting" | "wrapping-up"; cancelled: boolean }) {
  const deadline = Date.now() + WRAP_UP_TIMEOUT;
  const alive = () => !job.cancelled && Date.now() < deadline;
  let s = await sessionNow(terminalId);
  while (alive() && s?.agent && s.state !== "idle") {
    await sleep(2000);
    s = await sessionNow(terminalId);
  }
  if (!alive() || !s?.agent) return;

  job.phase = "wrapping-up";
  const sentAt = Date.now();
  await sendInput(terminalId, getConfig().wrapUpPrompt || WRAP_UP_PROMPT);
  let sawWorking = false;
  let idleSince = 0;
  while (alive()) {
    await sleep(2000);
    s = await sessionNow(terminalId);
    if (!s?.agent) return;
    if (s.state === "working") {
      sawWorking = true;
      idleSince = 0;
    } else if (s.state === "idle") idleSince ||= Date.now();
    else idleSince = 0;
    const stopped = (statusOf(terminalId)?.doneAt || 0) > sentAt;
    if (s.state === "idle" && (stopped || (sawWorking && Date.now() - idleSince > 4000))) break;
  }
  if (!alive()) return;
  await endSession(terminalId);
}

export function startEnd(terminalId: string) {
  if (pendingEnds.has(terminalId)) return;
  const job = { phase: "waiting" as const, cancelled: false } as { phase: "waiting" | "wrapping-up"; cancelled: boolean };
  pendingEnds.set(terminalId, job);
  wrapUpAndEnd(terminalId, job)
    .catch((e) => console.error("end session failed", terminalId, e?.message))
    .finally(() => {
      if (pendingEnds.get(terminalId) === job) pendingEnds.delete(terminalId);
      cache = null;
    });
}

export function cancelEnd(terminalId: string) {
  const job = pendingEnds.get(terminalId);
  if (job) job.cancelled = true;
  pendingEnds.delete(terminalId);
}

// ---------- clear ----------
export async function clearTerminal(terminalId: string, interrupt: boolean): Promise<"cleared" | "skipped"> {
  const sb = await screen(terminalId);
  if (!sb) throw new Error("terminal not found");
  if (!sb.claudeUi) {
    // a plain shell: clear its screen, but only at a prompt, never into a program that is running
    const prompt = sb.lastLine;
    if (/>\s*$/.test(prompt)) await typeLine(terminalId, "cls");
    else if (/[$#%]\s*$/.test(prompt)) await typeLine(terminalId, "clear");
    else return "skipped";
    return "cleared";
  }
  if (sb.busy || sb.asking) {
    if (!interrupt) return "skipped";
    // Ctrl+C, not Esc: on Windows a lone Esc is held back by the console until the next key
    write(terminalId, CTRL_C);
    await sleep(800);
  }
  // empty the input line (Ctrl+U; a second Ctrl+C here would quit Claude Code), then send /clear
  // as a paste: typed, its autocomplete menu can swallow the Enter and leave "/clear" in the box
  write(terminalId, CTRL_U);
  await sleep(100);
  await paste(terminalId, "/clear", true);
  // still sitting in the input box? press Enter once more
  await sleep(1200);
  const after = await screen(terminalId);
  if (after?.claudeUi && /^❯\s*\/clear\s*$/.test(after.inputLine)) write(terminalId, "\r");
  return "cleared";
}

// ---------- start an agent ----------
const LAUNCHERS: Record<string, { label: string; modes: { id: string; label: string; hint: string; command: string }[] }> = {
  claude: {
    label: "Claude Code",
    modes: [
      { id: "default", label: "Default", hint: "Asks before edits and commands", command: "claude" },
      { id: "acceptEdits", label: "Accept edits", hint: "Edits files freely, asks before commands", command: "claude --permission-mode acceptEdits" },
      { id: "plan", label: "Plan", hint: "Reads and plans, changes nothing", command: "claude --permission-mode plan" },
      { id: "auto", label: "Auto", hint: "Runs safe actions on its own, asks about risky ones", command: "claude --permission-mode auto" },
      { id: "bypass", label: "Bypass permissions", hint: "Never asks. Use where nothing can break", command: "claude --dangerously-skip-permissions" },
    ],
  },
  codex: {
    label: "Codex",
    modes: [
      { id: "default", label: "Default", hint: "Asks before commands that leave the sandbox", command: "codex" },
      { id: "readOnly", label: "Read only", hint: "Can read and answer, not change files", command: "codex --sandbox read-only" },
      { id: "fullAuto", label: "Full auto", hint: "Edits and runs commands in the workspace sandbox", command: "codex --full-auto" },
      { id: "bypass", label: "Bypass (yolo)", hint: "No approvals, no sandbox", command: "codex --dangerously-bypass-approvals-and-sandbox" },
    ],
  },
  cursor: {
    label: "Cursor",
    modes: [
      { id: "default", label: "Default", hint: "Asks before running commands", command: "cursor-agent" },
      { id: "plan", label: "Plan", hint: "Plans without changing anything", command: "cursor-agent --mode plan" },
      { id: "ask", label: "Ask", hint: "Answers questions, read only", command: "cursor-agent --mode ask" },
      { id: "force", label: "Force", hint: "Runs commands without asking", command: "cursor-agent --force" },
    ],
  },
};
export const launchers = () => ({ ...LAUNCHERS, ...(getConfig().launchers || {}) });

export async function startAgent(terminalId: string, provider: string, modeId: string) {
  const mode = launchers()[provider]?.modes?.find((m: { id: string }) => m.id === modeId);
  if (!mode) throw new Error("unknown agent or mode");
  const sb = await screen(terminalId);
  if (!sb) throw new Error("terminal not found");
  if (sb.claudeUi) throw new Error("an agent is already running here");
  await typeLine(terminalId, mode.command);
  cache = null;
}

// ---------- sound ----------
export function setConfig(patch: { sound?: boolean; volume?: number; showShells?: boolean }) {
  const config = getConfig();
  if (typeof patch.showShells === "boolean") config.showShells = patch.showShells;
  if (typeof patch.sound === "boolean") config.sound = patch.sound;
  if (Number.isFinite(patch.volume)) config.volume = Math.round(Math.max(0, Math.min(100, patch.volume as number)));
  writeJson(CONFIG_FILE, config);
  cache = null;
  // a sample of the chime, for a change to the sound
  if (config.sound && (patch.sound !== undefined || patch.volume !== undefined)) void playChime();
  return { sound: config.sound, volume: config.volume, showShells: config.showShells };
}

// The same chime as the Wave board's (src/sound.mjs): a soft two-note bell, generated per volume
// into ~/.wave-agent-board/chime-<volume>.wav. Volume 0..100 maps to peak amplitude 0..0.2.
function makeChime(volume: number): Buffer {
  const amp = (volume / 100) * 0.2;
  const rate = 44100;
  const notes = [
    { freq: 659.25, start: 0.0, dur: 0.45 }, // E5
    { freq: 987.77, start: 0.09, dur: 0.46 }, // B5
  ];
  const n = Math.floor(rate * 0.55);
  const pcm = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    let v = 0;
    for (const note of notes) {
      const lt = t - note.start;
      if (lt < 0 || lt > note.dur) continue;
      const env = Math.min(1, lt / 0.015) * Math.min(1, (note.dur - lt) / 0.12) * Math.exp(-lt * 6);
      const w = 2 * Math.PI * note.freq * lt;
      v += (Math.sin(w) + 0.18 * Math.sin(2 * w) * Math.exp(-lt * 10)) * env;
    }
    pcm.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v * amp)) * 32767), i * 2);
  }
  const h = Buffer.alloc(44);
  h.write("RIFF", 0);
  h.writeUInt32LE(36 + pcm.length, 4);
  h.write("WAVE", 8);
  h.write("fmt ", 12);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write("data", 36);
  h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

function chimeFile() {
  const volume = Math.round(Math.max(0, Math.min(100, Number(getConfig().volume) || 0)));
  const file = path.join(HOME_DIR, `chime-${volume}.wav`);
  if (!fs.existsSync(file)) {
    fs.mkdirSync(HOME_DIR, { recursive: true });
    fs.writeFileSync(file, makeChime(volume));
  }
  return file;
}

async function playChime() {
  if (process.platform !== "win32") return;
  const file = chimeFile().replace(/'/g, "''");
  try {
    await execCommand(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", `(New-Object Media.SoundPlayer '${file}').PlaySync()`],
      { timeout: 10_000 },
    );
  } catch (e: any) {
    console.error("chime failed", e?.message);
  }
}


// ---------- live changes ----------
// The hooks write a status file per session; watching the folder lets the board update the moment
// an agent finishes (as its chime plays) instead of on the next poll.
const statusListeners = new Set<() => void>();
let statusWatcher: fs.FSWatcher | null = null;
let statusTimer: ReturnType<typeof setTimeout> | undefined;

export function onStatusChange(listener: () => void): () => void {
  statusListeners.add(listener);
  if (!statusWatcher) {
    try {
      fs.mkdirSync(STATUS_DIR, { recursive: true });
      statusWatcher = fs.watch(STATUS_DIR, () => {
        // a write is a burst of events; one refresh for it
        clearTimeout(statusTimer);
        // and once more a moment later: the screen can still show the spinner right as the hook fires
        const emit = () => {
          cache = null;
          for (const l of statusListeners) l();
        };
        statusTimer = setTimeout(() => {
          emit();
          statusTimer = setTimeout(emit, 700);
        }, 80);
      });
    } catch {
      // no watching here: the poll still runs
    }
  }
  return () => {
    statusListeners.delete(listener);
    if (statusListeners.size === 0) {
      statusWatcher?.close();
      statusWatcher = null;
    }
  };
}

/** The chime for a phone to play: the PC's speakers are no use when you are away from it. */
export function chimeForClient() {
  const { sound } = getConfig();
  return { sound: !!sound, base64: sound ? fs.readFileSync(chimeFile()).toString("base64") : "" };
}

/** Keeps the order the page was dragged into. */
export function setOrder(input: { workspaces?: string[]; workspaceId?: string; terminals?: string[] }) {
  const config = getConfig();
  const order = { workspaces: [] as string[], terminals: {} as Record<string, string[]>, ...(config.order || {}) };
  if (input.workspaces) order.workspaces = input.workspaces;
  if (input.workspaceId && input.terminals) order.terminals = { ...order.terminals, [input.workspaceId]: input.terminals };
  config.order = order;
  writeJson(CONFIG_FILE, config);
  cache = null;
  return { ok: true };
}
