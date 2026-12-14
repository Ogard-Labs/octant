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
 * The composer a chord acts on: the one that holds focus; else, unless the
 * workspace is covered, the one that held focus last and is still mounted;
 * else, unless covered, the only mounted one. Otherwise none.
 */
function targetComposer(covered: boolean): ComposerEntry | undefined {
  const focused = composerHolding(document.activeElement);
  if (focused !== undefined) return mounted(focused) ? focused : undefined;
  if (covered) return undefined;
  if (focusedLast !== undefined && composers.has(focusedLast) && mounted(focusedLast)) {
    return focusedLast;
  }
  const shown = [...composers].filter(mounted);
  return shown.length === 1 ? shown[0] : undefined;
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
  const control = actionId === undefined ? undefined : CONTROL_OF[actionId];
  if (control === undefined) return;
  const actions = targetComposer(isWorkspaceCovered())?.controls.get(control);
  for (const action of actions ?? []) {
    if (action()) {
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
