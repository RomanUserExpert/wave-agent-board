// Browser-only pieces (desktop app and web). Everything here is a no-op on phones.
import { Platform } from "react-native";

const isWeb = Platform.OS === "web";
const isImage = (f: any) => !!f && typeof f.type === "string" && f.type.startsWith("image/");

function readAsDataUrl(file: any, onImage: (dataUrl: string) => void) {
  const reader = new (globalThis as any).FileReader();
  reader.onload = () => onImage(String(reader.result));
  reader.readAsDataURL(file);
}

/**
 * Images pasted (Ctrl+V) or dropped onto `target`, the DOM node behind a TextInput, come back as data
 * URLs. Text pastes are left alone. Returns the cleanup.
 */
export function attachImageInput(target: unknown, onImage: (dataUrl: string) => void): () => void {
  const node = target as any;
  if (!isWeb || !node || typeof node.addEventListener !== "function") return () => {};
  const onPaste = (e: any) => {
    const items: any[] = Array.from(e.clipboardData?.items ?? []);
    const files = items.filter((i) => i.kind === "file").map((i) => i.getAsFile()).filter(isImage);
    if (!files.length) return;
    e.preventDefault();
    files.forEach((f) => readAsDataUrl(f, onImage));
  };
  const onDragOver = (e: any) => {
    if (Array.from(e.dataTransfer?.types ?? []).includes("Files")) e.preventDefault();
  };
  const onDrop = (e: any) => {
    const files = Array.from(e.dataTransfer?.files ?? []).filter(isImage);
    if (!files.length) return;
    e.preventDefault();
    files.forEach((f) => readAsDataUrl(f, onImage));
  };
  node.addEventListener("paste", onPaste);
  node.addEventListener("dragover", onDragOver);
  node.addEventListener("drop", onDrop);
  return () => {
    node.removeEventListener("paste", onPaste);
    node.removeEventListener("dragover", onDragOver);
    node.removeEventListener("drop", onDrop);
  };
}

/** Opens the system file picker for images. Does nothing on phones. */
export function pickImages(onImage: (dataUrl: string) => void) {
  const doc = (globalThis as any).document;
  if (!isWeb || !doc) return;
  const input = doc.createElement("input");
  input.type = "file";
  input.accept = "image/png,image/jpeg,image/gif,image/webp";
  input.multiple = true;
  input.onchange = () => Array.from(input.files ?? []).filter(isImage).forEach((f) => readAsDataUrl(f, onImage));
  input.click();
}

export const canAttachImages = isWeb;

/**
 * Whether a view (its DOM node on the web) is on screen: attached, laid out (a hidden screen is
 * display:none, so it has no boxes) and in a window that isn't minimized or in a background tab.
 * Off the web there is no way to tell, so it counts as on screen.
 */
export function isOnScreen(target: unknown): boolean {
  if (!isWeb) return true;
  const node = target as any;
  const doc = (globalThis as any).document;
  if (!node || typeof node.getClientRects !== "function") return false;
  if (doc && doc.visibilityState === "hidden") return false;
  if (!node.isConnected || node.getClientRects().length === 0) return false;
  const box = node.getBoundingClientRect();
  return box.width > 0 && box.height > 0;
}

/** Drag-to-reorder works on desktop and web (HTML drag and drop); phones have none. */
export const canReorder = isWeb;

let dragging: { group: string; id: string } | null = null;

/**
 * Makes `handle` drag `target` (a DOM node behind a View) within `group`, and `target` a drop spot
 * for others of the group. A line in `color` marks where the drop lands: above or below the target,
 * by which half the pointer is over. Returns the cleanup.
 */
export function attachReorder(
  handle: unknown,
  target: unknown,
  group: string,
  id: string,
  color: string,
  onMove: (fromId: string, toId: string, after: boolean) => void,
): () => void {
  const h = handle as any;
  const t = target as any;
  if (!isWeb || !h?.addEventListener || !t?.addEventListener) return () => {};
  const mark = (after: boolean | null) => {
    t.style.boxShadow = after === null ? "" : `0 ${after ? 3 : -3}px 0 0 ${color}`;
  };
  const isAfter = (e: any) => {
    const r = t.getBoundingClientRect();
    return e.clientY > r.top + r.height / 2;
  };
  const accepts = () => !!dragging && dragging.group === group && dragging.id !== id;

  const onDragStart = (e: any) => {
    dragging = { group, id };
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", id);
    const r = t.getBoundingClientRect();
    e.dataTransfer.setDragImage?.(t, e.clientX - r.left, e.clientY - r.top);
    // the drag image is taken now; dim the original a frame later
    setTimeout(() => (t.style.opacity = "0.4"), 0);
    e.stopPropagation();
  };
  const onDragEnd = () => {
    dragging = null;
    t.style.opacity = "";
  };
  const onDragOver = (e: any) => {
    if (!accepts()) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = "move";
    mark(isAfter(e));
  };
  const onDragLeave = (e: any) => {
    if (!t.contains(e.relatedTarget)) mark(null);
  };
  const onDrop = (e: any) => {
    if (!accepts()) return;
    e.preventDefault();
    e.stopPropagation();
    mark(null);
    onMove(dragging!.id, id, isAfter(e));
    dragging = null;
  };

  h.draggable = true;
  h.style.cursor = "grab";
  h.addEventListener("dragstart", onDragStart);
  h.addEventListener("dragend", onDragEnd);
  t.addEventListener("dragover", onDragOver);
  t.addEventListener("dragleave", onDragLeave);
  t.addEventListener("drop", onDrop);
  return () => {
    h.draggable = false;
    h.removeEventListener("dragstart", onDragStart);
    h.removeEventListener("dragend", onDragEnd);
    t.removeEventListener("dragover", onDragOver);
    t.removeEventListener("dragleave", onDragLeave);
    t.removeEventListener("drop", onDrop);
    mark(null);
  };
}

/** Moves `fromId` next to `toId` in `ids`. */
export function moveId(ids: readonly string[], fromId: string, toId: string, after: boolean): string[] {
  const rest = ids.filter((x) => x !== fromId);
  const at = rest.indexOf(toId);
  if (at < 0) return [...ids];
  rest.splice(after ? at + 1 : at, 0, fromId);
  return rest;
}

/**
 * Whether a popover node opened from one of `anchors` (DOM nodes behind header icons): it starts just
 * below an anchor that is on screen and overlaps it sideways. Off the web every popover counts.
 */
export function isAnchored(popover: unknown, anchors: readonly unknown[]): boolean {
  if (!isWeb) return true;
  const p = popover as any;
  if (!p?.getBoundingClientRect) return true;
  const r = p.getBoundingClientRect();
  return anchors.some((a: any) => {
    if (!isOnScreen(a)) return false;
    const b = a.getBoundingClientRect();
    // near the button, above or below it, and overlapping it sideways
    const near = r.bottom >= b.top - 120 && r.top <= b.bottom + 120;
    return near && r.left <= b.right + 60 && r.right >= b.left - 60;
  });
}

/**
 * Hides or shows the app's popover frame around `node` (its background and shadow too): the
 * ancestors that hug the node. `visibility` keeps the layout, so the popover stays placed.
 */
export function setPopoverHidden(node: unknown, hidden: boolean) {
  const n = node as any;
  if (!isWeb || !n?.getBoundingClientRect) return;
  const r = n.getBoundingClientRect();
  let frame = n;
  for (let el = n.parentElement, i = 0; el && i < 6; el = el.parentElement, i++) {
    const b = el.getBoundingClientRect();
    if (b.width - r.width > 60 || b.height - r.height > 60) break;
    frame = el;
  }
  frame.style.visibility = hidden ? "hidden" : "";
}
