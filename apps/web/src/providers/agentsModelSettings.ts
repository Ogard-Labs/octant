import type { TEXT_WELCOME_KEY } from "../composer/threadDraftScopes";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import {
  DEFAULT_HELPERS_OF_STARTED_THREADS,
  type HelpersOfStartedThreads,
  type ThreadHelperModel,
} from "@octant/contracts";
import type { NativeHarnessClient } from "@octant/client-runtime/native-harness-client";
import { builderRoleSetUp, helperModelRolesSetUp } from "@octant/domain/helper-model-roles";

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
  /** Builder holds a model, without which no automatic worker review starts. */
  readonly builderSetUp: boolean;
}

/**
 * Held once for the window, so every model picker reads the same answer
 * without each composer threading the client down to it. Absent where the
 * window cannot read model roles, which leaves the row out.
 */
export const AgentsModelSettingsContext = createContext<AgentsModelSettings | undefined>(undefined);

export function useAgentsModelSettings(): AgentsModelSettings | undefined {
  return useContext(AgentsModelSettingsContext);
}

const changed = new Set<() => void>();

/** Says the model roles' record was saved in this window, so its readers read it again. */
export function notifyAgentsModelSettingsChanged(): void {
  for (const listener of changed) listener();
}

/**
 * Reads the model roles' record for the pickers: once, again when this
 * window saves it, and again when the window regains focus, since another
 * window or a paired device may have changed it.
 */
export function useAgentsModelSettingsReading(
  client: Pick<NativeHarnessClient, "routing"> | undefined,
): AgentsModelSettings | undefined {
  const [reading, setReading] = useState<AgentsModelSettings>();
  useEffect(() => {
    if (client === undefined) {
      setReading(undefined);
      return;
    }
    let current = true;
    const read = () => {
      void client.routing().then(
        (record) => {
          if (!current) return;
          setReading({
            perThread: record.helperModelsPerThread === true,
            settings: record.helpersOfStartedThreads ?? DEFAULT_HELPERS_OF_STARTED_THREADS,
            rolesSetUp: helperModelRolesSetUp(record.configuration),
            builderSetUp: builderRoleSetUp(record.configuration),
          });
        },
        // An unread record offers no row; the next read may succeed.
        () => undefined,
      );
    };
    read();
    changed.add(read);
    window.addEventListener("focus", read);
    return () => {
      current = false;
      changed.delete(read);
      window.removeEventListener("focus", read);
    };
  }, [client]);
  return reading;
}

/**
 * The choice a start screen holds for the thread it is about to start. It is
 * kept per start screen for as long as the window lives, so it survives the
 * screen being covered by Settings, and is cleared once a thread started
 * with it: a new thread starts at Use Settings.
 */
export type DraftAgentsModelKey = ThreadRoute | typeof TEXT_WELCOME_KEY;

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
