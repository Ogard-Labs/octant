import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import type { NativeHarnessSessionView } from "@octant/contracts";
import type { NativeHarnessClient } from "@octant/client-runtime/native-harness-client";
import { scheduleVisibleInterval } from "../polling/documentVisibility";

export interface ThreadHarnessSessionRead {
  /**
   * The session as last read for this thread: `undefined` until the host has
   * answered, `null` for a thread whose lead is not the Octant harness.
   */
  readonly view: NativeHarnessSessionView | null | undefined;
  /** Reads the session again now; a read already out answers for this one. */
  readonly reload: () => Promise<NativeHarnessSessionView | null | undefined>;
}

/**
 * One reader of a thread's harness session for everything that shows it in
 * its pane: the cards in the stack above the composer and the notes inside it.
 * Each card used to read the session on its own, so an open folder thread asked
 * the host the same question three times on open and kept a refresh timer per
 * card while it waited on the person.
 */
export function useThreadHarnessSession(input: {
  readonly client: Pick<NativeHarnessClient, "session">;
  readonly threadId: string;
  /** A change reads the session again at once, such as a turn starting or parking. */
  readonly readAgainOn: string;
  /** How long to wait before reading again, given what was last read; `undefined` stops. */
  readonly refreshEvery: (view: NativeHarnessSessionView | null | undefined) => number | undefined;
  /**
   * False while nothing that shows the session is on screen, such as a thread
   * still loading or one a move holds: then nothing is read.
   */
  readonly shown: boolean;
}): ThreadHarnessSessionRead {
  const { client, threadId, readAgainOn, shown } = input;
  const [read, setRead] = useState<{
    readonly threadId: string;
    readonly view: NativeHarnessSessionView | null;
  }>();
  const generation = useRef(0);
  // The thread whose read is out. The pane keeps this reader when it switches
  // threads, so a read still out for the last thread must not stand in for the
  // first read of the next one, which would then never be asked.
  const inFlight = useRef<string | undefined>(undefined);
  // Something changed while a read was out, which may have been taken before
  // it: the read is kept, and one more follows. Dropping it instead would show
  // nothing for as long as changes come faster than the host answers.
  const stale = useRef(false);
  const [overtaken, readOnceMore] = useReducer((count: number) => count + 1, 0);

  const reload = useCallback(async () => {
    if (inFlight.current === threadId) return undefined;
    inFlight.current = threadId;
    stale.current = false;
    const mine = ++generation.current;
    try {
      const view = await client.session(threadId);
      // A response for a thread the pane has left must not paint over the one
      // it shows now.
      if (generation.current === mine) setRead({ threadId, view });
      return view;
    } catch {
      // Keep what was last read while the host reconnects.
      return undefined;
    } finally {
      if (generation.current === mine) {
        inFlight.current = undefined;
        if (stale.current) readOnceMore();
      }
    }
  }, [client, threadId]);

  useEffect(
    () => () => {
      generation.current += 1;
      inFlight.current = undefined;
    },
    [],
  );

  // What was read before nothing showed the session is let go: once a move's
  // hold lifted, the lead's approval came back from the read taken before the
  // hold, with Allow live, although it may have been settled meanwhile. A
  // card that reappears waits for a fresh read, as it did when it lived in
  // the composer and unmounted with it.
  useEffect(() => {
    if (shown) return;
    generation.current += 1;
    inFlight.current = undefined;
    setRead(undefined);
  }, [shown]);

  const view = read?.threadId === threadId ? read.view : undefined;
  useEffect(() => {
    if (!shown) return;
    if (inFlight.current === threadId) stale.current = true;
    else void reload();
  }, [overtaken, reload, readAgainOn, shown, threadId]);
  const every = input.refreshEvery(view);
  useEffect(() => {
    if (every === undefined || !shown) return;
    return scheduleVisibleInterval(() => void reload(), every);
  }, [reload, every, shown]);

  return { view, reload };
}
