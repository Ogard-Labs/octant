import { createContext } from "react";

/**
 * How one Terminal tab is split: a shell, or two halves side by side (`right`)
 * or one above the other (`down`). Every shell is its own, with its own id.
 * There is no limit on splits.
 */
export type TerminalSplitLayout =
  | { readonly kind: "shell"; readonly terminalId: string }
  | {
      readonly kind: "split";
      readonly direction: "right" | "down";
      readonly first: TerminalSplitLayout;
      readonly second: TerminalSplitLayout;
    };

/** The layout with the shell `terminalId` split, the new shell after it. */
export function splitShell(
  layout: TerminalSplitLayout,
  terminalId: string,
  direction: "right" | "down",
  newTerminalId: string,
): TerminalSplitLayout {
  if (layout.kind === "shell") {
    return layout.terminalId === terminalId
      ? {
          kind: "split",
          direction,
          first: layout,
          second: { kind: "shell", terminalId: newTerminalId },
        }
      : layout;
  }
  return {
    ...layout,
    first: splitShell(layout.first, terminalId, direction, newTerminalId),
    second: splitShell(layout.second, terminalId, direction, newTerminalId),
  };
}

/** The layout without the shell `terminalId`; its sibling takes its half's place. */
export function withoutShell(
  layout: TerminalSplitLayout,
  terminalId: string,
): TerminalSplitLayout | undefined {
  if (layout.kind === "shell") return layout.terminalId === terminalId ? undefined : layout;
  const first = withoutShell(layout.first, terminalId);
  const second = withoutShell(layout.second, terminalId);
  if (first === undefined) return second;
  if (second === undefined) return first;
  return { ...layout, first, second };
}

/** The shells in reading order: left before right, top before bottom. */
export function shellsOf(layout: TerminalSplitLayout): ReadonlyArray<string> {
  return layout.kind === "shell"
    ? [layout.terminalId]
    : [...shellsOf(layout.first), ...shellsOf(layout.second)];
}

/**
 * Splits are remembered per window, the way the window remembers its panes:
 * in this window's session storage, so a reload keeps them and another window
 * starts from its own. The key names the tab's own shell as well as the tab,
 * because the dock's thread Terminal is one tab id for every thread.
 */
const STORAGE_PREFIX = "octant.terminal-splits.v1:";

function storageKey(tabId: string, primaryTerminalId: string): string {
  return `${STORAGE_PREFIX}${tabId}:${primaryTerminalId}`;
}

function sessionStore(): Pick<Storage, "getItem" | "setItem" | "removeItem"> | undefined {
  try {
    return globalThis.sessionStorage;
  } catch {
    return undefined;
  }
}

export function readTerminalSplits(
  tabId: string,
  primaryTerminalId: string,
  storage = sessionStore(),
): TerminalSplitLayout {
  const single: TerminalSplitLayout = { kind: "shell", terminalId: primaryTerminalId };
  let saved: unknown;
  try {
    const text = storage?.getItem(storageKey(tabId, primaryTerminalId));
    saved = text === null || text === undefined ? undefined : JSON.parse(text);
  } catch {
    return single;
  }
  const layout = decodeLayout(saved);
  // A saved layout that lost the tab's own shell belongs to another one.
  return layout !== undefined && shellsOf(layout).includes(primaryTerminalId) ? layout : single;
}

export function writeTerminalSplits(
  tabId: string,
  primaryTerminalId: string,
  layout: TerminalSplitLayout,
  storage = sessionStore(),
): void {
  const key = storageKey(tabId, primaryTerminalId);
  try {
    if (layout.kind === "shell") storage?.removeItem(key);
    else storage?.setItem(key, JSON.stringify(layout));
  } catch {
    // Best effort: the split still holds for this sitting.
  }
}

function decodeLayout(value: unknown): TerminalSplitLayout | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const record = value as Readonly<Record<string, unknown>>;
  if (record.kind === "shell") {
    return typeof record.terminalId === "string" && record.terminalId !== ""
      ? { kind: "shell", terminalId: record.terminalId }
      : undefined;
  }
  if (record.kind !== "split") return undefined;
  if (record.direction !== "right" && record.direction !== "down") return undefined;
  const first = decodeLayout(record.first);
  const second = decodeLayout(record.second);
  return first === undefined || second === undefined
    ? undefined
    : { kind: "split", direction: record.direction, first, second };
}

/**
 * What a shell inside a split Terminal tab is offered: the cycle chords move
 * the caret through the tab's shells before leaving it.
 */
export interface TerminalSplitPlace {
  /** Takes the caret to the next or previous shell in the tab; false at either end. */
  readonly step: (direction: "next" | "previous") => boolean;
  /** A mounted shell says how to take the caret; the return value forgets it. */
  readonly register: (focus: () => void) => () => void;
}

export const TerminalSplitContext = createContext<TerminalSplitPlace | undefined>(undefined);

/**
 * Closes the tab a terminal is shown in, the way its tab strip's close does,
 * which asks about a busy program and stops the tab's shells itself. Absent
 * where the terminal has no tab of its own to close.
 */
export const TerminalTabCloseContext = createContext<(() => void) | undefined>(undefined);
