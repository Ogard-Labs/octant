import { createContext, useContext, useEffect, useRef } from "react";

/**
 * The composer controls a window key reaches: the prompt, the five pickers,
 * the two effort steps, and Stop. A picker's chord only opens it; the person still picks. The
 * effort steps send the command a pick in the Reasoning row sends. The
 * window listener that sends the chords loads apart from this, in
 * `composerControlShortcuts.ts`.
 */
export type ComposerControl =
  | "type"
  | "model"
  | "effort"
  | "access"
  | "where"
  | "branch"
  | "effort-up"
  | "effort-down"
  | "stop";

/** Answers whether the control acted; a missing, disabled or locked one does not. */
export type ComposerControlAction = (key: string) => boolean;

export interface ComposerControlRegistry {
  readonly register: (control: ComposerControl, action: ComposerControlAction) => () => void;
}

const ComposerControlContext = createContext<ComposerControlRegistry | undefined>(undefined);
export const ComposerControlProvider = ComposerControlContext.Provider;

/** A picker joins the composer around it, so the chord for `control` reaches it. */
export function useComposerControl(control: ComposerControl, action: ComposerControlAction): void {
  const registry = useContext(ComposerControlContext);
  const latest = useRef(action);
  latest.current = action;
  useEffect(() => {
    if (registry === undefined) return;
    return registry.register(control, (key) => latest.current(key));
  }, [registry, control]);
}

let workspaceCovered = false;

/**
 * Whether a covering page (Settings, Usage, Zen, a hidden workspace) hides the
 * composers, kept current by the window. A chord then reaches only a composer
 * that holds focus itself.
 */
export function noteWorkspaceCovered(covered: boolean): void {
  workspaceCovered = covered;
}

export function isWorkspaceCovered(): boolean {
  return workspaceCovered;
}
