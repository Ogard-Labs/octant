import {
  MAX_HUMAN_FRAME_WIDTH,
  MAX_HUMAN_FRAME_HEIGHT,
} from "@octant/contracts/browser-presentation";
import { BrowserWindow } from "electron";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { BROWSER_EDITABLE_PRELOAD_FILENAME } from "./runtimePaths";
import { ownBrowserTextInput } from "./browserTextInput";
import type { BrowserSurfaceHostOptions, BrowserSurfaceViewPort } from "./browserSurfaceHost";
import type { HumanBrowserSource } from "./browserPresentation";

/** The owning Stable process alone creates and opens the profile partition. */
export function createOffscreenBrowserSurface(
  options: Parameters<BrowserSurfaceHostOptions["createView"]>[0],
  extras: { readonly fidoPasskeys?: boolean } = {},
): BrowserSurfaceViewPort & { readonly nativeWebContents: Electron.WebContents } {
  const window = new BrowserWindow({
    show: false,
    width: 800,
    height: 600,
    useContentSize: true,
    paintWhenInitiallyHidden: true,
    webPreferences: {
      partition: options.partition,
      ...options.webPreferences,
      ...(extras.fidoPasskeys === true
        ? { additionalArguments: ["--octant-fido-passkeys=1"] }
        : {}),
      preload: resolve(dirname(fileURLToPath(import.meta.url)), BROWSER_EDITABLE_PRELOAD_FILENAME),
      // The sandboxed observer preload runs in every frame, so a field in a
      // nested frame is observed from document start like one in the page.
      nodeIntegrationInSubFrames: true,
      offscreen: false,
      backgroundThrottling: false,
    },
  });
  const caret = ownBrowserTextInput(window);
  let shown = false;
  let generation = 0;
  let capturing = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let frameListener: Parameters<HumanBrowserSource["frames"]>[0] | undefined;
  let width = 800;
  let height = 600;
  const heldKeys = new Set<string>();
  const heldButtons = new Map<"left" | "middle" | "right", { x: number; y: number }>();
  const release = () => {
    if (window.isDestroyed() || window.webContents.isDestroyed()) return;
    for (const keyCode of heldKeys)
      window.webContents.sendInputEvent({ type: "keyUp", keyCode: electronKeyCode(keyCode) });
    for (const button of heldButtons.keys())
      window.webContents.sendInputEvent({ type: "mouseUp", button, x: -1, y: -1, clickCount: 1 });
    heldKeys.clear();
    heldButtons.clear();
  };
  const capture = () => {
    if (
      !shown ||
      frameListener === undefined ||
      window.isDestroyed() ||
      window.webContents.isDestroyed() ||
      capturing
    )
      return;
    capturing = true;
    const epoch = generation;
    void window.webContents
      .capturePage({ x: 0, y: 0, width, height }, { stayHidden: true, stayAwake: true })
      .then((image) => {
        if (epoch !== generation || !shown || frameListener === undefined) return;
        const raw = image.getSize();
        if (
          !Number.isInteger(raw.width) ||
          !Number.isInteger(raw.height) ||
          raw.width < 1 ||
          raw.height < 1 ||
          raw.width * raw.height > MAX_HUMAN_FRAME_WIDTH * MAX_HUMAN_FRAME_HEIGHT * 4
        )
          return;
        const frame =
          raw.width === width && raw.height === height
            ? image
            : image.resize({ width, height, quality: "good" });
        try {
          frameListener(frame);
        } catch {
          console.warn("Octant could not retain an embedded Browser frame.");
        }
      })
      .catch(() => {})
      .finally(() => {
        capturing = false;
        if (shown && frameListener !== undefined && !window.isDestroyed())
          timer = setTimeout(capture, 100);
      });
  };
  const human: HumanBrowserSource = {
    frames(listener) {
      frameListener = listener;
      capture();
      return () => {
        if (frameListener === listener) frameListener = undefined;
      };
    },
    visible(visible) {
      if (window.isDestroyed()) return;
      shown = visible;
      generation++;
      clearTimeout(timer);
      if (visible) {
        window.webContents.focus();
        capture();
      } else release();
    },
    caret(start, end) {
      if (!shown || window.isDestroyed() || window.webContents.isDestroyed()) return undefined;
      return caret.read(start, end);
    },
    bounds(nextWidth, nextHeight) {
      generation++;
      width = nextWidth;
      height = nextHeight;
      if (!window.isDestroyed()) window.setContentSize(width, height);
    },
    input(input) {
      if (input.type === "keyDown") heldKeys.add(input.keyCode);
      if (input.type === "keyUp") heldKeys.delete(input.keyCode);
      if (input.type === "mouseDown") heldButtons.set(input.button, { x: input.x, y: input.y });
      if (input.type === "mouseUp") heldButtons.delete(input.button);
      const native =
        input.type === "keyDown" || input.type === "keyUp"
          ? { ...input, keyCode: electronKeyCode(input.keyCode) }
          : input;
      const { modifiers, ...event } = native;
      window.webContents.sendInputEvent({
        ...event,
        ...(modifiers === undefined ? {} : { modifiers: [...modifiers] }),
      });
    },
  };
  return {
    human,
    close: () => {
      shown = false;
      generation++;
      clearTimeout(timer);
      frameListener = undefined;
      caret.close();
      if (!window.isDestroyed()) window.destroy();
    },
    setBounds(bounds) {
      human.bounds(bounds.width, bounds.height);
    },
    setVisible: human.visible,
    webContents: window.webContents,
    nativeWebContents: window.webContents,
  };
}

// DOM ArrowDown reached hidden Chromium as an empty key in the native fixture;
// Electron's documented accelerator names preserve the actual directional key.
function electronKeyCode(keyCode: string): string {
  switch (keyCode) {
    case "ArrowLeft":
      return "Left";
    case "ArrowRight":
      return "Right";
    case "ArrowUp":
      return "Up";
    case "ArrowDown":
      return "Down";
    default:
      return keyCode;
  }
}
