import { matchKeybinding, type OctantKeybindingActionId } from "@octant/domain";
import { createContext, useContext, useEffect, useMemo, useRef, type RefObject } from "react";
import { useKeybindings } from "../keybindings/useKeybindings";
import { isApplePlatform } from "../platform";
import { TERMINAL_SURFACE_ATTRIBUTE } from "../shell/terminalSlot";

/**
 * The composer controls a window chord reaches: the five pickers, and the two
 * effort steps. A picker's chord only opens it; the person still picks. The
 * effort steps send the command a pick in the Reasoning row sends.
 */
export type ComposerControl =
  | "model"
  | "effort"
  | "access"
  | "where"
  | "branch"
  | "effort-up"
  | "effort-down";

/** Answers whether the control acted; a missing, disabled or locked one does not. */
type ComposerControlAction = () => boolean;

const CONTROL_OF: Partial<Record<OctantKeybindingActionId, ComposerControl>> = {
  "composer-model-picker": "model",
  "composer-effort-picker": "effort",
  "composer-access-picker": "access",
  "composer-where-picker": "where",
  "composer-branch-picker": "branch",
  "composer-effort-up": "effort-up",
  "composer-effort-down": "effort-down",
};

interface ComposerEntry {
  readonly root: RefObject<HTMLElement | null>;
  readonly controls: Map<ComposerControl, Set<ComposerControlAction>>;
}

const composers = new Set<ComposerEntry>();
let focusedLast: ComposerEntry | undefined;

function mounted(entry: ComposerEntry): boolean {
  return entry.root.current?.isConnected === true;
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
  if (focused !== undefined) return focused;
  if (covered) return undefined;
  if (focusedLast !== undefined && composers.has(focusedLast) && mounted(focusedLast)) {
    return focusedLast;
  }
  const shown = [...composers].filter(mounted);
  return shown.length === 1 ? shown[0] : undefined;
}

interface ComposerControlRegistry {
  readonly register: (control: ComposerControl, action: ComposerControlAction) => () => void;
}

const ComposerControlContext = createContext<ComposerControlRegistry | undefined>(undefined);
export const ComposerControlProvider = ComposerControlContext.Provider;

/** A composer's surface: its root, and the registry its pickers join. */
export function useComposerControlRegistry(
  root: RefObject<HTMLElement | null>,
): ComposerControlRegistry {
  const entry = useMemo<ComposerEntry>(() => ({ root, controls: new Map() }), [root]);
  useEffect(() => {
    composers.add(entry);
    return () => {
      composers.delete(entry);
      if (focusedLast === entry) focusedLast = undefined;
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

/** A picker joins the composer around it, so the chord for `control` reaches it. */
export function useComposerControl(control: ComposerControl, action: ComposerControlAction): void {
  const registry = useContext(ComposerControlContext);
  const latest = useRef(action);
  latest.current = action;
  useEffect(() => {
    if (registry === undefined) return;
    return registry.register(control, () => latest.current());
  }, [registry, control]);
}

/**
 * The window listener for the composer chords, mounted once. It skips a press
 * another surface already took (a paired Browser page prevents what it
 * forwards), one that commits an input method's text, a held key's repeat, and
 * any press in the code editor or a terminal, which keep their own keys.
 * `covered` is the test the reply detail chord uses for a hidden workspace.
 */
export function useComposerControlShortcuts(covered: boolean): void {
  const { keybindings } = useKeybindings();
  const coveredNow = useRef(covered);
  coveredNow.current = covered;
  useEffect(() => {
    function onFocusIn(event: FocusEvent): void {
      const entry = composerHolding(event.target instanceof Element ? event.target : null);
      if (entry !== undefined) focusedLast = entry;
    }
    function onKeyDown(event: KeyboardEvent): void {
      if (event.defaultPrevented || event.isComposing || event.repeat) return;
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest(`.monaco-editor, [${TERMINAL_SURFACE_ATTRIBUTE}]`) != null) return;
      const actionId = matchKeybinding(keybindings, event, isApplePlatform());
      const control = actionId === undefined ? undefined : CONTROL_OF[actionId];
      if (control === undefined) return;
      const actions = targetComposer(coveredNow.current)?.controls.get(control);
      for (const action of actions ?? []) {
        if (action()) {
          event.preventDefault();
          return;
        }
      }
    }
    document.addEventListener("focusin", onFocusIn);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("focusin", onFocusIn);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [keybindings]);
}
