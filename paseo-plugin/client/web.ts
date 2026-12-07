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
