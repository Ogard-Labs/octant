import { createContext, useContext, useSyncExternalStore } from "react";
import { WELCOME_QUESTION } from "../composer/welcomeQuestion";

/**
 * The place on Home where the workspace puts its New thread composer. Home and
 * New thread are one draft: the workspace already holds that composer, its
 * draft and what sending it does, and Home covers the workspace rather than
 * replacing it. So Home only gives the composer a place, and the workspace
 * draws the one it has there, instead of the page loading a second.
 */
let slot: HTMLElement | null = null;
const listeners = new Set<() => void>();

/** A ref callback for the element Home gives the composer; React hands it null when Home closes. */
export function setHomeComposerSlot(element: HTMLElement | null): void {
  if (slot === element) return;
  slot = element;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Home's place for the composer, or null while Home is closed. */
export function useHomeComposerSlot(): HTMLElement | null {
  return useSyncExternalStore(subscribe, () => slot);
}

/**
 * True inside the composer that stands on Home. The page around it has the
 * title, the plan's limits and the work to pick up, so the composer leaves out
 * its own.
 */
export const ComposerOnHomeContext = createContext(false);

/** A start composer's empty words: on Home, whose title greets, the box asks the question itself. */
export function useStartPlaceholder(words: string): string {
  return useContext(ComposerOnHomeContext) ? WELCOME_QUESTION : words;
}
