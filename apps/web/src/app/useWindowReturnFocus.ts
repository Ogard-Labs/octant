import { useCallback, useEffect, useRef } from "react";
import { flushSync } from "react-dom";

// Where focus only passes through: what opened it had focus before.
const PASSING_FOCUS =
  '.settings-layer, .sidebar__settings-list, [role="menu"], [role="listbox"], [role="dialog"], [role="alertdialog"]';

export type SettingsReturnOverlay = "zen" | "usage" | undefined;

interface SettingsReturnSnapshot {
  readonly focus: ReadonlyArray<HTMLElement | null>;
  readonly over: SettingsReturnOverlay;
}

function isFocusableCandidate(element: HTMLElement | null): element is HTMLElement {
  if (element === null || !element.isConnected) return false;
  if (element.closest("[hidden], [inert]") !== null) return false;
  try {
    if (element.matches(":disabled")) return false;
  } catch {
    // Non-form elements or limited selector engines simply fall through.
  }
  return true;
}

function matchesFocusVisible(element: HTMLElement): boolean {
  try {
    return element.matches(":focus-visible");
  } catch {
    return false;
  }
}

function isKeyboardNavigationKey(event: KeyboardEvent): boolean {
  if (event.metaKey || event.ctrlKey || event.altKey) return false;
  return (
    event.key === "Tab" ||
    event.key === "Enter" ||
    event.key === " " ||
    event.key === "Escape" ||
    event.key.startsWith("Arrow") ||
    event.key === "Home" ||
    event.key === "End"
  );
}

/**
 * Tracks return-focus targets for a window across workspace reader pages and
 * Settings overlays. Keeps keyboard focus on Back when activated from the
 * keyboard so a second Enter cannot reach a covered composer, and falls back
 * to the active workspace pane if the remembered control has vanished.
 */
export function useWindowReturnFocus(pageOpen: boolean) {
  const workspaceReturnFocus = useRef<HTMLElement | null>(null);
  const lastWorkspaceFocus = useRef<HTMLElement | null>(null);
  const settingsReturn = useRef<SettingsReturnSnapshot | undefined>(undefined);
  const lastLastingFocus = useRef<HTMLElement | null>(null);
  const lastPageFocus = useRef<HTMLElement | null>(null);
  const lastInputModality = useRef<"keyboard" | "pointer">("pointer");
  const wasPageOpen = useRef(pageOpen);

  // When any covering reader page opens over an uncovered workspace, capture
  // the last focused workspace control once so nested page switches keep it.
  if (pageOpen && !wasPageOpen.current && workspaceReturnFocus.current === null) {
    workspaceReturnFocus.current = lastWorkspaceFocus.current;
  }
  if (!pageOpen && wasPageOpen.current) {
    workspaceReturnFocus.current = null;
  }
  wasPageOpen.current = pageOpen;

  useEffect(() => {
    const rememberFocus = (event: FocusEvent) => {
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;
      if (target.closest(PASSING_FOCUS) === null) lastLastingFocus.current = target;
      if (target.closest(".primary-workspace-layer") !== null) lastPageFocus.current = target;
      if (target.closest("main.workspace") !== null) lastWorkspaceFocus.current = target;
    };
    const markPointer = () => {
      lastInputModality.current = "pointer";
    };
    const markKeyboard = (event: KeyboardEvent) => {
      if (isKeyboardNavigationKey(event)) lastInputModality.current = "keyboard";
    };
    document.addEventListener("focusin", rememberFocus);
    document.addEventListener("pointerdown", markPointer, { capture: true });
    document.addEventListener("mousedown", markPointer, { capture: true });
    document.addEventListener("keydown", markKeyboard, { capture: true });
    return () => {
      document.removeEventListener("focusin", rememberFocus);
      document.removeEventListener("pointerdown", markPointer, { capture: true });
      document.removeEventListener("mousedown", markPointer, { capture: true });
      document.removeEventListener("keydown", markKeyboard, { capture: true });
    };
  }, []);

  const giveFocusBack = useCallback((returning: ReadonlyArray<HTMLElement | null>) => {
    const focused = document.activeElement;
    if (
      focused instanceof HTMLElement &&
      focused !== document.body &&
      focused !== document.documentElement &&
      isFocusableCandidate(focused) &&
      (matchesFocusVisible(focused) || lastInputModality.current === "keyboard")
    ) {
      return;
    }
    const target =
      returning.find(isFocusableCandidate) ??
      document.querySelector<HTMLElement>('main.workspace .workspace-pane[data-active="true"]');
    target?.focus({ preventScroll: true });
  }, []);

  const rememberWorkspaceReturn = useCallback((alreadyCovered: boolean) => {
    // Asked again while already covered, the first workspace target stands.
    if (!alreadyCovered) workspaceReturnFocus.current = lastWorkspaceFocus.current;
  }, []);

  const returnToWorkspace = useCallback(
    (closeReader: () => void) => {
      const returning = workspaceReturnFocus.current;
      workspaceReturnFocus.current = null;
      flushSync(closeReader);
      giveFocusBack([returning]);
    },
    [giveFocusBack],
  );

  const rememberSettingsReturn = useCallback(
    (alreadyOpen: boolean, over: SettingsReturnOverlay) => {
      if (alreadyOpen) return;
      settingsReturn.current = {
        focus: [lastLastingFocus.current, lastPageFocus.current],
        over,
      };
    },
    [],
  );

  const returnFromSettings = useCallback(
    (options: {
      readonly closeSettings: () => void;
      readonly zenEnabled: boolean;
      readonly onReturnToZen: () => void;
      readonly onReturnToUsage: () => void;
    }) => {
      const returning = settingsReturn.current;
      settingsReturn.current = undefined;
      flushSync(options.closeSettings);
      // Zen switched off on its own page has nothing to go back to.
      if (returning?.over === "zen" && options.zenEnabled) options.onReturnToZen();
      else if (returning?.over === "usage") options.onReturnToUsage();
      else giveFocusBack(returning?.focus ?? []);
    },
    [giveFocusBack],
  );

  const clearSettingsReturn = useCallback(() => {
    settingsReturn.current = undefined;
  }, []);

  return {
    rememberWorkspaceReturn,
    returnToWorkspace,
    rememberSettingsReturn,
    clearSettingsReturn,
    returnFromSettings,
    giveFocusBack,
  };
}
