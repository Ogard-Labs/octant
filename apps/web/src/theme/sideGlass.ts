import type { SidePanels } from "@octant/theme/side-panels";
import { useSyncExternalStore } from "react";

/**
 * The panels beside the stage while a picture lies behind the whole window: the
 * scheme they are drawn in, and the spot where the picture troubles their words
 * most. A terminal and an editor work their colours out themselves and ask here.
 */
export interface SideGlass {
  readonly mode: "light" | "dark";
  readonly ground: string;
}

let shown: SideGlass | undefined;
const listeners = new Set<() => void>();

function show(next: SideGlass | undefined): void {
  shown = next;
  for (const listener of listeners) listener();
}

/**
 * Hands the document what the side panels are drawn in (ground.css), and
 * answers with what takes it away again. Panels that let nothing through are
 * the sidebar's own tone, and keep the theme's own colours.
 */
export function showSideGlass(
  { coat, ground, inks }: SidePanels,
  mode: SideGlass["mode"],
): () => void {
  const root = document.documentElement;
  const clear = coat < 100;
  const written = new Map([["--octant-side-veil", `${String(coat)}%`]]);
  if (clear) {
    written.set("--octant-side-tone", ground);
    for (const [role, ink] of Object.entries(inks)) written.set(`--octant-side-${role}`, ink);
    root.dataset.octantSideGlass = "true";
    show({ mode, ground });
  }
  for (const [name, value] of written) root.style.setProperty(name, value);
  return () => {
    for (const name of written.keys()) root.style.removeProperty(name);
    if (!clear) return;
    delete root.dataset.octantSideGlass;
    show(undefined);
  };
}

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** What the side panels stand on now, or undefined where that is the sidebar's own tone. */
export function useSideGlass(): SideGlass | undefined {
  return useSyncExternalStore(
    subscribe,
    () => shown,
    () => undefined,
  );
}
