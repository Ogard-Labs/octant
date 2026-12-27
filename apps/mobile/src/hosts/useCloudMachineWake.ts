import { useCallback, useEffect, useRef, useState } from "react";
import {
  wakeMobileCloudMachineForProject,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import type { ServerProjectCloudMachine } from "@octant/contracts/server-projects";
import { t } from "../language/translate";

export type MobileCloudMachineWakeStatus =
  | { readonly kind: "idle" }
  | { readonly kind: "waking" }
  | { readonly kind: "failed"; readonly message: string };

export interface MobileCloudMachineWakeState {
  readonly status: MobileCloudMachineWakeStatus;
  readonly retry: () => void;
}

/**
 * Wakes a suspended cloud-machine Server Project once when the computer's own
 * person opens one of its threads or panes. Never auto-wakes for read-only or
 * non-host-person sessions, and retries at most once per `stateObservedAt`
 * unless the person explicitly taps Retry.
 */
export function useCloudMachineWake(input: {
  readonly transport: MobileRemoteTransport | undefined;
  readonly projectId: string | undefined;
  readonly cloudMachine: ServerProjectCloudMachine | undefined;
  readonly actsAsHostPerson: boolean;
  readonly watchingOnly: boolean;
  readonly onWoke?: (() => void) | undefined;
}): MobileCloudMachineWakeState {
  const { transport, projectId, cloudMachine, actsAsHostPerson, watchingOnly, onWoke } = input;
  const [status, setStatus] = useState<MobileCloudMachineWakeStatus>({ kind: "idle" });
  const inFlightRef = useRef(false);
  const attemptedKeyRef = useRef<string | undefined>(undefined);
  const onWokeRef = useRef(onWoke);
  onWokeRef.current = onWoke;

  const canWake =
    transport !== undefined &&
    projectId !== undefined &&
    actsAsHostPerson &&
    !watchingOnly &&
    cloudMachine !== undefined &&
    (cloudMachine.state === "suspended" || cloudMachine.state === "suspending");

  const runWake = useCallback(
    async (force: boolean) => {
      if (transport === undefined || projectId === undefined || !actsAsHostPerson || watchingOnly) {
        return;
      }
      const attemptKey =
        cloudMachine === undefined
          ? `${transport.hostId}:${projectId}`
          : `${transport.hostId}:${projectId}:${cloudMachine.stateObservedAt}`;
      if (inFlightRef.current) return;
      if (!force && attemptedKeyRef.current === attemptKey) return;
      attemptedKeyRef.current = attemptKey;
      inFlightRef.current = true;
      setStatus({ kind: "waking" });
      try {
        const result = await wakeMobileCloudMachineForProject(transport, projectId);
        if (result.kind === "cloud-machines-refused") {
          setStatus({ kind: "failed", message: result.message });
        } else {
          setStatus({ kind: "idle" });
          onWokeRef.current?.();
        }
      } catch {
        setStatus({ kind: "failed", message: t("This cloud computer could not be woken.") });
      } finally {
        inFlightRef.current = false;
      }
    },
    [actsAsHostPerson, cloudMachine, projectId, transport, watchingOnly],
  );

  useEffect(() => {
    if (cloudMachine?.state === "running") {
      attemptedKeyRef.current = undefined;
      setStatus({ kind: "idle" });
      return;
    }
    if (!canWake) {
      setStatus({ kind: "idle" });
      return;
    }
    void runWake(false);
  }, [canWake, cloudMachine?.state, runWake]);

  const retry = useCallback(() => {
    void runWake(true);
  }, [runWake]);

  return { status, retry };
}
