import { useEffect, useState, useSyncExternalStore } from "react";
import type { ThreadGroupsController, ThreadGroupStore } from "./threadGroupStore";

export interface UseThreadGroupsInput {
  readonly enabled: boolean;
  readonly baseUrl: string | undefined;
  readonly windowCapability: string | undefined;
  readonly fetchPort: typeof globalThis.fetch;
  /** Incremented whenever the server publishes approval/folder changes. */
  readonly refreshToken?: number;
}

const neverChanges = () => () => undefined;
const nothing = () => undefined;

/**
 * The person's thread groups on this computer, or nothing while they are off
 * or not read yet. Off makes no request and loads none of the code.
 */
export function useThreadGroups(input: UseThreadGroupsInput): ThreadGroupsController | undefined {
  const { baseUrl, enabled, fetchPort, windowCapability } = input;
  const [store, setStore] = useState<ThreadGroupStore>();
  useEffect(() => {
    if (!enabled || baseUrl === undefined || windowCapability === undefined) return;
    let opened: ThreadGroupStore | undefined;
    let left = false;
    void import("./threadGroupStore").then((module) => {
      if (left) return;
      opened = new module.ThreadGroupStore({ baseUrl, fetch: fetchPort, windowCapability });
      setStore(opened);
    });
    return () => {
      left = true;
      opened?.close();
      setStore(undefined);
    };
  }, [baseUrl, enabled, fetchPort, windowCapability]);
  useEffect(() => void store?.refresh(), [store, input.refreshToken]);
  return useSyncExternalStore(store?.subscribe ?? neverChanges, store?.controller ?? nothing);
}
