import { useEffect, useState } from "react";
import { DEFAULT_HELPERS_OF_STARTED_THREADS } from "@octant/contracts";
import type { NativeHarnessClient } from "@octant/client-runtime/native-harness-client";
import { helperModelRolesSetUp } from "@octant/domain/helper-model-roles";
import type { AgentsModelSettings } from "./agentsModelSettings";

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
 * Reads the record for the window and reports each reading to it. The window
 * loads this after its first paint: a model picker's Agents row is the first
 * thing that needs the answer, and an unread record only leaves the row out.
 */
export default function AgentsModelSettingsReader(props: {
  readonly client: Pick<NativeHarnessClient, "routing"> | undefined;
  readonly onRead: (reading: AgentsModelSettings | undefined) => void;
}): null {
  const reading = useAgentsModelSettingsReading(props.client);
  const { onRead } = props;
  useEffect(() => onRead(reading), [onRead, reading]);
  return null;
}
