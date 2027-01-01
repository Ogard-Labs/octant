import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { GroupThread, ThreadGroupsController, ThreadGroupStore } from "./threadGroupStore";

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

/**
 * Makes a group of the threads, or an empty one, whether or not groups are on.
 * While they are off it turns them on first, as choosing the Groups view does,
 * and the group is made once the host's groups have been read.
 */
export function useNewThreadGroup(input: {
  readonly groups: ThreadGroupsController | undefined;
  /** Resolves to false when the host refused, and then no group is made. */
  readonly turnOn: () => Promise<boolean>;
}): (threads: ReadonlyArray<GroupThread>) => void {
  const { groups } = input;
  const latest = useRef(input);
  latest.current = input;
  const asked = useRef<ReadonlyArray<GroupThread>>(undefined);
  useEffect(() => {
    const threads = asked.current;
    if (groups === undefined || threads === undefined) return;
    asked.current = undefined;
    void groups.groupThreads(threads);
  }, [groups]);
  return useCallback((threads) => {
    const now = latest.current;
    if (now.groups !== undefined) return void now.groups.groupThreads(threads);
    asked.current = threads;
    void now.turnOn().then((on) => {
      if (!on) asked.current = undefined;
    });
  }, []);
}
