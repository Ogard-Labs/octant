import { createContext, useContext, useMemo, useSyncExternalStore } from "react";
import type { HelpersOfStartedThreads, ThreadHelperModel } from "@octant/contracts";

/**
 * What Settings says about the model a thread's agents run on, as a model
 * picker needs it to offer its Agents row.
 */
export interface AgentsModelSettings {
  /** Choose agent models per thread is on, so a picker offers the row. */
  readonly perThread: boolean;
  /** Agents in threads you start, which Use Settings names. */
  readonly settings: HelpersOfStartedThreads;
  /** A model role is set up, so a thread may choose model roles. */
  readonly rolesSetUp: boolean;
}

/**
 * Held once for the window, so every model picker reads the same answer
 * without each composer threading the client down to it. Absent where the
 * window cannot read model roles and until it has read them, which leaves
 * the row out. `agentsModelSettingsReading` reads it, after the first paint.
 */
export const AgentsModelSettingsContext = createContext<AgentsModelSettings | undefined>(undefined);

export function useAgentsModelSettings(): AgentsModelSettings | undefined {
  return useContext(AgentsModelSettingsContext);
}

/**
 * The choice a start screen holds for the thread it is about to start. It is
 * kept per start screen for as long as the window lives, so it survives the
 * screen being covered by Settings, and is cleared once a thread started
 * with it: a new thread starts at Use Settings.
 */
export type DraftAgentsModelKey = "chat" | "chat-welcome" | "work" | "code";

const drafts = new Map<DraftAgentsModelKey, ThreadHelperModel>();
const draftListeners = new Set<() => void>();

function subscribeDrafts(listener: () => void): () => void {
  draftListeners.add(listener);
  return () => draftListeners.delete(listener);
}

export function readDraftAgentsModel(key: DraftAgentsModelKey): ThreadHelperModel | undefined {
  return drafts.get(key);
}

export function setDraftAgentsModel(
  key: DraftAgentsModelKey,
  choice: ThreadHelperModel | undefined,
): void {
  if (choice === undefined) drafts.delete(key);
  else drafts.set(key, choice);
  for (const listener of draftListeners) listener();
}

export function useDraftAgentsModel(key: DraftAgentsModelKey): ThreadHelperModel | undefined {
  return useSyncExternalStore(subscribeDrafts, () => drafts.get(key));
}

/**
 * A start screen's choice as its model picker reads and changes it, or
 * nothing where the screen offers none.
 */
export function useDraftAgentsChoice(key: DraftAgentsModelKey | undefined):
  | {
      readonly choice: ThreadHelperModel | undefined;
      readonly onChange: (choice: ThreadHelperModel | undefined) => void;
    }
  | undefined {
  const choice = useSyncExternalStore(subscribeDrafts, () =>
    key === undefined ? undefined : drafts.get(key),
  );
  return useMemo(
    () =>
      key === undefined
        ? undefined
        : {
            choice,
            onChange: (next: ThreadHelperModel | undefined) => setDraftAgentsModel(key, next),
          },
    [key, choice],
  );
}

/**
 * The choice a creation command carries, or nothing while the switch is off:
 * a choice made before the switch was turned off is not sent.
 */
export function draftAgentsModelToSend(
  key: DraftAgentsModelKey,
  settings: AgentsModelSettings | undefined,
): ThreadHelperModel | undefined {
  return settings?.perThread === true ? drafts.get(key) : undefined;
}
