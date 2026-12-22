import { connectRefusalWords } from "@octant/client-runtime/connect-words";
import {
  decodeConnectHostAccountAnswer,
  decodeConnectHostAnswer,
  decodeConnectHostLookAnswer,
  decodeConnectHostStatus,
  type ConnectAbout,
  type ConnectAccount,
  type ConnectHostCommand,
  type ConnectHostStatus,
} from "@octant/contracts/octant-connect";
import { useCallback, useEffect, useRef, useState } from "react";
import { scheduleVisibleInterval } from "../polling/documentVisibility";
import type { HubAdministrationBridge } from "../shell/hostBridge";

export interface ConnectOutcome {
  /** Why it was refused, in words. Absent once done. */
  readonly refused?: string;
  /** The state it left, unless the host did not answer. */
  readonly status?: ConnectHostStatus;
}

/**
 * Octant Connect as this window sees it: the state this computer's own host
 * holds, and the commands a person gives it here. The host signs in, keeps the
 * key and decides; the window only asks and shows what came of it.
 */
export interface ConnectHost {
  /** Undefined until the first answer. */
  readonly status: ConnectHostStatus | undefined;
  /** Why the state could not be read, until it can. */
  readonly unread: string | undefined;
  readonly busy: boolean;
  readonly run: (command: ConnectHostCommand) => Promise<ConnectOutcome>;
  /** What answers at an address, or why nothing usable does. */
  readonly look: (address: string) => Promise<ConnectAbout | string>;
  /** The person's computers and devices, or why they cannot be shown. */
  readonly readAccount: () => Promise<ConnectAccount | string>;
}

const UNREAD = "Octant could not read this computer's Octant Connect state.";
const NOT_DONE = "Octant could not do that right now. Try again.";
const REFRESH_MS = 5_000;

export function useConnectHost(hub: HubAdministrationBridge | undefined): ConnectHost {
  const [status, setStatus] = useState<ConnectHostStatus>();
  const [unread, setUnread] = useState<string>();
  const [running, setRunning] = useState(0);
  const bridge = useRef(hub);
  bridge.current = hub;
  // A read that began before a command ended describes the state before it.
  const change = useRef(0);

  const request = useCallback(
    async (
      operation: "connect-status" | "connect-look" | "connect-command" | "connect-account",
      body?: unknown,
    ): Promise<unknown> => {
      const send = bridge.current?.hubAdministrationRequest;
      if (send === undefined) throw new Error("No host to ask.");
      const reply = body === undefined ? await send(operation) : await send(operation, body);
      if (reply.status !== 200) throw new Error("The host refused.");
      return reply.body;
    },
    [],
  );

  const refresh = useCallback(async () => {
    const before = change.current;
    try {
      const next = decodeConnectHostStatus(await request("connect-status"));
      if (before !== change.current) return;
      setStatus(next);
      setUnread(undefined);
    } catch {
      if (before === change.current) setUnread(UNREAD);
    }
  }, [request]);

  const present = hub !== undefined;
  useEffect(() => {
    if (!present) return;
    return scheduleVisibleInterval(() => void refresh(), REFRESH_MS, { runImmediately: true });
  }, [present, refresh]);

  const run = useCallback(
    async (command: ConnectHostCommand): Promise<ConnectOutcome> => {
      change.current += 1;
      setRunning((count) => count + 1);
      try {
        const answer = decodeConnectHostAnswer(await request("connect-command", command));
        change.current += 1;
        setStatus(answer.connect);
        setUnread(undefined);
        return {
          status: answer.connect,
          ...(answer.status === "ok" ? {} : { refused: connectRefusalWords(answer.kind) }),
        };
      } catch {
        return { refused: NOT_DONE };
      } finally {
        setRunning((count) => count - 1);
      }
    },
    [request],
  );

  const look = useCallback(
    async (address: string) => {
      setRunning((count) => count + 1);
      try {
        const answer = decodeConnectHostLookAnswer(await request("connect-look", { address }));
        return answer.status === "ok" ? answer.about : connectRefusalWords(answer.kind);
      } catch {
        return NOT_DONE;
      } finally {
        setRunning((count) => count - 1);
      }
    },
    [request],
  );

  const readAccount = useCallback(async () => {
    try {
      const answer = decodeConnectHostAccountAnswer(await request("connect-account"));
      return answer.status === "ok" ? answer : connectRefusalWords(answer.kind);
    } catch {
      return "Octant could not read your computers and devices.";
    }
  }, [request]);

  return { status, unread, busy: running > 0, run, look, readAccount };
}

/** `https://octant.example.com` as a person says it. */
export function connectAddressName(address: string): string {
  return address.replace(/^https:\/\//, "");
}
