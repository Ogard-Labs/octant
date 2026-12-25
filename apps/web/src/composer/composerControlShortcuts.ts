import {
  matchKeybinding,
  type OctantKeybindingActionId,
  type OctantKeybindings,
} from "@octant/domain";
import { useEffect, useMemo, type RefObject } from "react";
import { useKeybindings } from "../keybindings/useKeybindings";
import { isApplePlatform } from "../platform";
import { TERMINAL_SURFACE_ATTRIBUTE } from "../shell/terminalSlot";
import {
  isWorkspaceCovered,
  type ComposerControl,
  type ComposerControlAction,
  type ComposerControlRegistry,
} from "./composerControl";

export {
  ComposerControlProvider,
  noteWorkspaceCovered,
  useComposerControl,
} from "./composerControl";
export type { ComposerControl } from "./composerControl";

const CONTROL_OF: Partial<Record<OctantKeybindingActionId, ComposerControl>> = {
  "composer-model-picker": "model",
  "composer-effort-picker": "effort",
  "composer-access-picker": "access",
  "composer-where-picker": "where",
  "composer-branch-picker": "branch",
  "composer-effort-up": "effort-up",
  "composer-effort-down": "effort-down",
  "thread-stop": "stop",
};

interface ComposerEntry {
  readonly root: RefObject<HTMLElement | null>;
  readonly controls: Map<ComposerControl, Set<ComposerControlAction>>;
}

const composers = new Set<ComposerEntry>();
let focusedLast: ComposerEntry | undefined;

// A split workspace keeps a pane's composer mounted but hidden while a
// browser capture or a generated image fills that pane; a chord must not
// open a picker nobody can see.
function mounted(entry: ComposerEntry): boolean {
  const root = entry.root.current;
  return root?.isConnected === true && root.closest("[hidden], [inert]") === null;
}

// Typing in a dialog or another field keeps its keys: a picker opening behind
// a modal dialog, or out of a search box, would take the press from it.
function elsewhereTakesKeys(element: Element | null): boolean {
  if (element === null || composerHolding(element) !== undefined) return false;
  return (
    element.closest(
      '[role="dialog"], [role="alertdialog"], [aria-modal="true"], input, textarea, select, [contenteditable]:not([contenteditable="false"])',
    ) !== null
  );
}

function composerHolding(element: Element | null): ComposerEntry | undefined {
  if (element === null) return undefined;
  for (const entry of composers) {
    if (entry.root.current?.contains(element) === true) return entry;
  }
  return undefined;
}

/**
 * A key reaches the focused composer. With the workspace uncovered it
 * can also reach the last focused composer still available, or the only
 * available one. Otherwise there is no clear destination.
 */
function targetComposer(covered: boolean, available = mounted): ComposerEntry | undefined {
  const focused = composerHolding(document.activeElement);
  if (focused !== undefined) return available(focused) ? focused : undefined;
  if (covered) return undefined;
  if (focusedLast !== undefined && composers.has(focusedLast) && available(focusedLast)) {
    return focusedLast;
  }
  const shown = [...composers].filter(available);
  return shown.length === 1 ? shown[0] : undefined;
}

// A click on blank space can leave focus on the pane or transcript itself
// (both tabindex=-1). Their descendants, like every other control, keep keys.
function isBackground(element: Element | null): boolean {
  return (
    element === null ||
    element === document.body ||
    element === document.documentElement ||
    element.matches('.workspace-pane[data-active="true"], [data-transcript-window]')
  );
}

function startsTyping(event: KeyboardEvent, target: Element | null): boolean {
  // Space in a focused transcript scrolls it, in either direction.
  if (event.key === " " && document.activeElement?.matches("[data-transcript-window]"))
    return false;
  return (
    !event.metaKey &&
    !event.ctrlKey &&
    !event.altKey &&
    event.keyCode !== 229 &&
    /^[^\p{C}]$/u.test(event.key) &&
    isBackground(target) &&
    isBackground(document.activeElement) &&
    document.getSelection()?.isCollapsed !== false
  );
}

const CONVERSATION =
  ".chat-workspace, .work-thread-workspace, .code-thread-workspace, .workspace-pane";

function overlayTakesTyping(root: HTMLElement): boolean {
  for (const overlay of document.querySelectorAll(
    'dialog[open], [role="dialog"], [role="alertdialog"], [aria-modal="true"], [role="menu"], [role="listbox"]',
  )) {
    if (
      overlay.closest('[hidden], [inert], [aria-hidden="true"], [data-closed]') ||
      overlay.checkVisibility?.({ checkVisibilityCSS: true }) === false
    )
      continue;
    // Sidebar results and another conversation's suggestions can outlive focus.
    if (overlay.matches('[role="listbox"]')) {
      const owner = overlay.closest(CONVERSATION);
      if (overlay.matches(".sidebar-search-results__list") || (owner && !owner.contains(root)))
        continue;
    }
    return true;
  }
  return false;
}

// A pane can become active without focusing its composer. A transcript
// (including Side Chat) can only start a draft in its own conversation.
function availableForTyping(entry: ComposerEntry): boolean {
  const root = entry.root.current;
  const surface = document.activeElement?.closest(CONVERSATION);
  return (
    root !== null &&
    mounted(entry) &&
    (surface == null || surface.contains(root)) &&
    root.closest('.workspace-pane[data-active="false"], [aria-hidden="true"]') === null &&
    root.checkVisibility?.({ checkVisibilityCSS: true }) !== false
  );
}

let keybindingsNow: OctantKeybindings | undefined;

function onFocusIn(event: FocusEvent): void {
  const entry = composerHolding(event.target instanceof Element ? event.target : null);
  if (entry !== undefined) focusedLast = entry;
}

/**
 * The window listener for the composer chords, installed once while any
 * composer is mounted. It skips a press another surface already took (a
 * paired Browser page prevents what it forwards), one that commits an input
 * method's text, a held key's repeat, and any press in the code editor, a
 * terminal, a dialog or another text field, which keep their own keys.
 */
function onKeyDown(event: KeyboardEvent): void {
  if (keybindingsNow === undefined) return;
  if (event.defaultPrevented || event.isComposing || event.repeat) return;
  const target = event.target instanceof Element ? event.target : null;
  if (target?.closest(`.monaco-editor, [${TERMINAL_SURFACE_ATTRIBUTE}]`) != null) return;
  if (elsewhereTakesKeys(target) || elsewhereTakesKeys(document.activeElement)) return;
  const actionId = matchKeybinding(keybindingsNow, event, isApplePlatform());
  const control = startsTyping(event, target) ? "type" : actionId && CONTROL_OF[actionId];
  if (control === undefined) return;
  const composer = targetComposer(
    isWorkspaceCovered(),
    control === "type" ? availableForTyping : mounted,
  );
  if (!composer) return;
  if (control === "type" && (!composer.root.current || overlayTakesTyping(composer.root.current)))
    return;
  const actions = composer.controls.get(control);
  for (const action of actions ?? []) {
    if (action(event.key)) {
      event.preventDefault();
      return;
    }
  }
}

/**
 * A composer's surface: its root, and the registry its pickers join. The
 * first composer to mount installs the window listener and the last to leave
 * removes it, so the window carries none of this until a composer is drawn.
 */
export function useComposerControlRegistry(
  root: RefObject<HTMLElement | null>,
): ComposerControlRegistry {
  const { keybindings } = useKeybindings();
  useEffect(() => {
    keybindingsNow = keybindings;
  }, [keybindings]);
  const entry = useMemo<ComposerEntry>(() => ({ root, controls: new Map() }), [root]);
  useEffect(() => {
    if (composers.size === 0) {
      document.addEventListener("focusin", onFocusIn);
      window.addEventListener("keydown", onKeyDown);
    }
    composers.add(entry);
    return () => {
      composers.delete(entry);
      if (focusedLast === entry) focusedLast = undefined;
      if (composers.size === 0) {
        document.removeEventListener("focusin", onFocusIn);
        window.removeEventListener("keydown", onKeyDown);
      }
    };
  }, [entry]);
  return useMemo(
    () => ({
      register: (control, action) => {
        const registered = entry.controls.get(control) ?? new Set();
        registered.add(action);
        entry.controls.set(control, registered);
        return () => {
          registered.delete(action);
          if (registered.size === 0) entry.controls.delete(control);
        };
      },
    }),
    [entry],
  );
}
