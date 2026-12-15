import { createContext, useContext, useEffect, useMemo, useRef, type ReactNode } from "react";
import type { MobileKeyboardShortcutId } from "../ui/octantNativeUi";
import type { MobilePlaceId } from "./places";

export interface MobileKeyboardShortcutDescriptor {
  readonly id: Exclude<MobileKeyboardShortcutId, "return">;
  readonly key: string;
  readonly title: string;
}

/**
 * Hardware keyboard shortcuts exposed in the iOS/iPadOS system shortcut list
 * (holding Command) and handled on Android tablets with hardware keyboards.
 */
export const MOBILE_KEYBOARD_SHORTCUTS: ReadonlyArray<MobileKeyboardShortcutDescriptor> = [
  { id: "new-thread", key: "⌘N", title: "New thread" },
  { id: "search", key: "⌘F", title: "Search threads" },
  { id: "quick-open", key: "⌘K", title: "Go to anything" },
  { id: "tab-home", key: "⌘1", title: "Home" },
  { id: "tab-threads", key: "⌘2", title: "Threads" },
  { id: "tab-prs", key: "⌘3", title: "Pull requests" },
  { id: "tab-inbox", key: "⌘4", title: "Inbox" },
  { id: "stop-turn", key: "⌘.", title: "Stop turn" },
  { id: "toggle-inspector", key: "⌘I", title: "Toggle inspector" },
  { id: "next-waiting-thread", key: "⇧⌘J", title: "Next thread that needs you" },
  { id: "send", key: "⌘↩", title: "Send message" },
];

export function placeForShortcut(id: MobileKeyboardShortcutId): MobilePlaceId | undefined {
  // The workbench's overview. A phone has no such place: its bar opens on the
  // thread list (`phonePlace`).
  if (id === "tab-home") return "home";
  if (id === "tab-threads") return "threads";
  if (id === "tab-prs") return "prs";
  if (id === "tab-inbox") return "inbox";
  return undefined;
}

/**
 * The place a shortcut opens on a phone, whose bar has no overview: the first
 * key opens the thread list, as it opened the phone's first place before.
 */
export function phonePlace(place: MobilePlaceId): MobilePlaceId {
  return place === "home" ? "threads" : place;
}

export interface ThreadShortcutActions {
  readonly toggleInspector?: (() => void) | undefined;
  /** Opens the next thread that waits on the person; absent when nothing else waits. */
  readonly nextWaitingThread?: (() => void) | undefined;
  readonly stopTurn?: (() => void) | undefined;
  readonly send?: (() => void) | undefined;
}

interface KeyboardShortcutsBus {
  readonly registerThread: (actions: ThreadShortcutActions) => () => void;
  readonly dispatch: (id: MobileKeyboardShortcutId) => void;
}

const KeyboardShortcutsContext = createContext<KeyboardShortcutsBus | undefined>(undefined);

export function KeyboardShortcutsProvider(props: {
  readonly onNewThread: () => void;
  readonly onSelectPlace: (place: MobilePlaceId) => void;
  readonly onSearch: () => void;
  /** Opens Go to anything; absent where the layout has none (the phone). */
  readonly onQuickOpen?: (() => void) | undefined;
  readonly children: ReactNode;
}) {
  const threadActionsRef = useRef<ThreadShortcutActions>({});
  const callbacksRef = useRef({
    onNewThread: props.onNewThread,
    onSelectPlace: props.onSelectPlace,
    onSearch: props.onSearch,
    onQuickOpen: props.onQuickOpen,
  });
  callbacksRef.current = {
    onNewThread: props.onNewThread,
    onSelectPlace: props.onSelectPlace,
    onSearch: props.onSearch,
    onQuickOpen: props.onQuickOpen,
  };

  const bus = useMemo<KeyboardShortcutsBus>(
    () => ({
      registerThread: (actions) => {
        threadActionsRef.current = actions;
        return () => {
          if (threadActionsRef.current === actions) {
            threadActionsRef.current = {};
          }
        };
      },
      dispatch: (id) => {
        if (id === "new-thread") {
          callbacksRef.current.onNewThread();
          return;
        }
        if (id === "search") {
          callbacksRef.current.onSearch();
          return;
        }
        if (id === "quick-open") {
          callbacksRef.current.onQuickOpen?.();
          return;
        }
        const place = placeForShortcut(id);
        if (place !== undefined) {
          callbacksRef.current.onSelectPlace(place);
          return;
        }
        if (id === "toggle-inspector") threadActionsRef.current.toggleInspector?.();
        else if (id === "next-waiting-thread") threadActionsRef.current.nextWaitingThread?.();
        else if (id === "stop-turn") threadActionsRef.current.stopTurn?.();
        else if (id === "send") threadActionsRef.current.send?.();
      },
    }),
    [],
  );

  return (
    <KeyboardShortcutsContext.Provider value={bus}>
      {props.children}
    </KeyboardShortcutsContext.Provider>
  );
}

export function useKeyboardShortcutDispatch(): (id: MobileKeyboardShortcutId) => void {
  const bus = useContext(KeyboardShortcutsContext);
  return bus?.dispatch ?? (() => undefined);
}

/**
 * Registers the active thread screen's keyboard shortcut handlers while
 * mounted and `enabled`: one thread at a time answers the keys.
 */
export function useThreadKeyboardShortcuts(actions: ThreadShortcutActions, enabled = true): void {
  const bus = useContext(KeyboardShortcutsContext);
  const latest = useRef(actions);
  latest.current = actions;
  useEffect(() => {
    if (bus === undefined || !enabled) return;
    return bus.registerThread({
      toggleInspector: () => latest.current.toggleInspector?.(),
      nextWaitingThread: () => latest.current.nextWaitingThread?.(),
      stopTurn: () => latest.current.stopTurn?.(),
      send: () => latest.current.send?.(),
    });
  }, [bus, enabled]);
}
