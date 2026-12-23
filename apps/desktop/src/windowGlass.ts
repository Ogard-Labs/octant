import { createRequire } from "node:module";
import { resolve } from "node:path";
import { WINDOW_GLASS_FILENAME } from "./runtimePaths";
import { OPAQUE_WINDOW_COLOR, type WindowMaterial } from "./windowPresentation";

/**
 * macOS 26's NSGlassEffectView, reached through Octant's own module. Every way
 * it can fail (not macOS, an unpackaged build with no module, an older macOS,
 * a module that throws) reads as glass being unavailable, and the window keeps
 * Electron's sidebar vibrancy instead. Nothing here throws to its caller.
 */
export interface WindowGlass {
  readonly available: boolean;
  /** True once glass sits behind the window's web contents. */
  readonly attach: (nativeWindowHandle: Buffer) => boolean;
  readonly detach: (nativeWindowHandle: Buffer) => void;
}

export const UNAVAILABLE_WINDOW_GLASS: WindowGlass = {
  available: false,
  attach: () => false,
  detach: () => undefined,
};

function answered(value: unknown, status: string): boolean {
  return (
    typeof value === "object" && value !== null && "status" in value && value.status === status
  );
}

/** Reads a loaded module defensively: only the three functions Octant built count. */
export function windowGlassFrom(loaded: unknown): WindowGlass {
  if (
    typeof loaded !== "object" ||
    loaded === null ||
    !("available" in loaded) ||
    typeof loaded.available !== "function" ||
    !("attach" in loaded) ||
    typeof loaded.attach !== "function" ||
    !("detach" in loaded) ||
    typeof loaded.detach !== "function"
  )
    return UNAVAILABLE_WINDOW_GLASS;
  const { available, attach, detach } = loaded;
  let present = false;
  try {
    present = Reflect.apply(available, loaded, []) === true;
  } catch {
    present = false;
  }
  if (!present) return UNAVAILABLE_WINDOW_GLASS;
  return {
    available: true,
    attach: (handle) => {
      try {
        return answered(Reflect.apply(attach, loaded, [handle]), "attached");
      } catch {
        return false;
      }
    },
    detach: (handle) => {
      try {
        Reflect.apply(detach, loaded, [handle]);
      } catch {
        /* A window that is already gone has no glass to take away. */
      }
    },
  };
}

/** Loads the module only on macOS, and only from the packaged app's native folder. */
export function loadWindowGlass(
  platform: NodeJS.Platform,
  load: () => unknown = () =>
    createRequire(import.meta.url)(resolve(process.resourcesPath, "native", WINDOW_GLASS_FILENAME)),
  report?: (line: string) => void,
): WindowGlass {
  if (platform !== "darwin") return UNAVAILABLE_WINDOW_GLASS;
  try {
    const glass = windowGlassFrom(load());
    report?.(`[octant] window glass module: ${glass.available ? "available" : "unavailable"}`);
    return glass;
  } catch (error) {
    // An unpackaged build has no module; the line says so instead of a stack.
    report?.(
      `[octant] window glass module did not load: ${error instanceof Error ? error.message.split("\n")[0] : "unknown"}`,
    );
    return UNAVAILABLE_WINDOW_GLASS;
  }
}

let shared: WindowGlass | undefined;
/** One module per process, loaded the first time a window asks. */
export function windowGlass(report?: (line: string) => void): WindowGlass {
  shared ??= loadWindowGlass(process.platform, undefined, report);
  return shared;
}

/** The parts of a BrowserWindow a window material touches. */
export interface MaterialWindow {
  readonly getNativeWindowHandle: () => Buffer;
  readonly setVibrancy: (vibrancy: "sidebar" | null) => void;
  readonly setBackgroundColor: (color: string) => void;
  readonly setBackgroundMaterial: (material: "none" | "mica") => void;
}

/**
 * Puts one material behind a window's web contents and takes the others away.
 * Answers false only when glass would not attach; the window is then left
 * with no material, and the caller picks the fallback.
 */
export function applyWindowMaterial(
  window: MaterialWindow,
  material: WindowMaterial | null,
  platform: NodeJS.Platform,
  glass: WindowGlass,
): boolean {
  if (platform === "win32") {
    // The background turns clear only with Mica set, and back to the opaque
    // frame colour before Mica goes, so the window is never black or sharp.
    if (material === "mica") {
      window.setBackgroundMaterial("mica");
      window.setBackgroundColor("#00000000");
    } else {
      window.setBackgroundColor(OPAQUE_WINDOW_COLOR);
      window.setBackgroundMaterial("none");
    }
    return true;
  }
  if (platform !== "darwin") return true;
  if (material === "glass") {
    window.setVibrancy(null);
    return glass.attach(window.getNativeWindowHandle());
  }
  if (glass.available) glass.detach(window.getNativeWindowHandle());
  window.setVibrancy(material === "sidebar" ? "sidebar" : null);
  return true;
}
