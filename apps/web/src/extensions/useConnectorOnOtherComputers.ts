import {
  askRemoteSessionStanding,
  type RemoteConnection,
  type RemoteSessionBridge,
} from "@octant/client-runtime";
import {
  ExtensionClientFailure,
  type ExtensionClient,
} from "@octant/client-runtime/extension-client";
import type { HostFederationTransports } from "@octant/client-runtime/host-federation-transports";
import type { ExtensionSnapshot, McpServerConnection } from "@octant/contracts/extension-rpc";
import type { ConnectorCatalogEntry } from "@octant/domain";
import { useCallback, useEffect, useRef, useState } from "react";
import { createRemoteExtensionClient } from "../remote/remoteProductClients";
import { buildLibrary, type LibraryItem } from "./libraryModel";

/** What one linked computer says about one connector, read from that computer. */
export type OtherComputerReading =
  | { readonly kind: "reading" }
  /** The session is not ready, or the computer did not answer. */
  | { readonly kind: "unreachable" }
  /** The computer lacks a route this needs, or speaks another version. */
  | { readonly kind: "update" }
  /** The computer answered with a refusal of its own. */
  | { readonly kind: "refused"; readonly message: string }
  | {
      readonly kind: "ready";
      readonly client: ExtensionClient;
      /** True when this window is not that computer's own person: it may read the snapshot, nothing more. */
      readonly viewOnly: boolean;
      /** The connector as that computer holds it; `packageRef` is absent when it is not added there. */
      readonly item: LibraryItem;
    };

export interface OtherComputer {
  readonly hostId: string;
  readonly name: string;
  readonly reading: OtherComputerReading;
  /** Reads this one computer again, after its connector changed. */
  readonly refresh: () => void;
}

/** The client built for one computer, and what it was built for. */
interface HeldClient {
  readonly bridge: RemoteSessionBridge;
  readonly connection: number;
  readonly actsAsHostPerson: boolean;
  readonly client: ExtensionClient;
}

/** A number per connection object, so a reconnect that replaces the session reads again. */
function identityOf(
  connection: RemoteConnection | undefined,
  tokens: { readonly known: WeakMap<object, number>; next: number },
) {
  if (connection === undefined) return 0;
  let token = tokens.known.get(connection);
  if (token === undefined) {
    token = tokens.next;
    tokens.next += 1;
    tokens.known.set(connection, token);
  }
  return token;
}

function failureReading(error: unknown): OtherComputerReading {
  if (error instanceof ExtensionClientFailure) {
    // Only the status decides this: the computer's refusal text is its own
    // and is never matched.
    if (error.httpStatus === 404) return { kind: "update" };
    if (error.category === "invalid" || error.category === "blocked")
      return { kind: "refused", message: error.message };
  }
  return { kind: "unreachable" };
}

/**
 * Reads one connector from each computer this window holds a session to. Each
 * computer is read only through its own session: the snapshot always, and the
 * connection listing only when this window acts as that computer's person,
 * because a view-only session is not allowed the listing. Standing is asked on
 * every read, so a device raised or lowered on that computer shows on the next
 * read; the client built for a computer stays the same while its session and
 * standing do, so a sign-in beside it keeps its place. A change to one
 * computer reads that computer alone again. Nothing is polled; a row asks to
 * be read again when it changed.
 */
export function useConnectorOnOtherComputers(
  transports: HostFederationTransports | undefined,
  entry: ConnectorCatalogEntry,
): ReadonlyArray<OtherComputer> {
  const [readings, setReadings] = useState<Readonly<Record<string, OtherComputerReading>>>({});
  const tokens = useRef({ known: new WeakMap<object, number>(), next: 1 });
  const clients = useRef(new Map<string, HeldClient>());
  // Each computer's own count: a read begun before that computer changed again is dropped.
  const generations = useRef(new Map<string, number>());
  // What each computer was last read as, so only the ones that changed are read again.
  const seen = useRef(new Map<string, string>());

  const partsOf = useCallback(
    () =>
      new Map(
        (transports?.list() ?? []).flatMap((slot) =>
          slot.kind === "remote"
            ? [
                [
                  String(slot.hostId),
                  `${entry.id}\u0000${slot.displayName}\u0000${slot.state.kind}\u0000${identityOf(slot.bridge?.connection(), tokens.current)}`,
                ] as const,
              ]
            : [],
        ),
      ),
    [transports, entry.id],
  );
  const signatureOf = useCallback(
    () => [...partsOf()].map(([id, part]) => `${id}\u0000${part}`).join("\u0001"),
    [partsOf],
  );
  const [signature, setSignature] = useState(signatureOf);

  useEffect(() => {
    const sync = () => setSignature(signatureOf());
    sync();
    return transports?.subscribe(sync);
  }, [transports, signatureOf]);

  const begin = useCallback((hostId: string) => {
    const next = (generations.current.get(hostId) ?? 0) + 1;
    generations.current.set(hostId, next);
    return next;
  }, []);

  const settle = useCallback(
    (hostId: string, generation: number, reading: OtherComputerReading) => {
      if (generations.current.get(hostId) !== generation) return;
      setReadings((previous) => ({ ...previous, [hostId]: reading }));
    },
    [],
  );

  // A route missing on Connect, sign-in or the relay means the same as one
  // missing on a read: that computer's Octant is older than this window's.
  const missingRoute = useCallback(
    (hostId: string) => settle(hostId, begin(hostId), { kind: "update" }),
    [begin, settle],
  );

  const read = useCallback(
    async (hostId: string): Promise<OtherComputerReading> => {
      const slot = transports?.list().find((candidate) => String(candidate.hostId) === hostId);
      if (slot === undefined || slot.kind !== "remote") return { kind: "unreachable" };
      if (slot.state.kind === "incompatible") return { kind: "update" };
      const bridge = slot.bridge;
      const connection = bridge?.connection();
      if (slot.state.kind !== "ready" || bridge === undefined || connection === undefined)
        return { kind: "unreachable" };
      try {
        const asked = await askRemoteSessionStanding(connection);
        // A computer that did not answer has said nothing about this window's
        // standing. Reading that as view only would offer no Connect there
        // until the window reloaded.
        if (!asked.answered) return { kind: "unreachable" };
        const identity = identityOf(connection, tokens.current);
        const actsAsHostPerson = asked.standing.actsAsHostPerson;
        let held = clients.current.get(hostId);
        if (
          held === undefined ||
          held.bridge !== bridge ||
          held.connection !== identity ||
          held.actsAsHostPerson !== actsAsHostPerson
        ) {
          held = {
            bridge,
            connection: identity,
            actsAsHostPerson,
            client: createRemoteExtensionClient(bridge, asked.standing, {
              onMissingRoute: () => missingRoute(hostId),
            }),
          };
          clients.current.set(hostId, held);
        }
        const { client } = held;
        const viewOnly = !actsAsHostPerson;
        const snapshot: ExtensionSnapshot = await client.snapshot();
        const connections: ReadonlyArray<McpServerConnection> | undefined = viewOnly
          ? undefined
          : (await client.mcpServerConnections()).servers;
        const item = buildLibrary({
          snapshot,
          connectors: [entry],
          ...(connections === undefined ? {} : { connections }),
        }).find((candidate) => candidate.connectorId === entry.id);
        if (item === undefined) return { kind: "unreachable" };
        return { kind: "ready", client, viewOnly, item };
      } catch (error) {
        return failureReading(error);
      }
    },
    [transports, entry, missingRoute],
  );

  useEffect(() => {
    const parts = partsOf();
    const gone = [...seen.current.keys()].filter((id) => !parts.has(id));
    for (const id of gone) {
      seen.current.delete(id);
      clients.current.delete(id);
      begin(id);
    }
    const changed = [...parts].filter(([id, part]) => seen.current.get(id) !== part);
    for (const [id, part] of changed) seen.current.set(id, part);
    if (changed.length === 0 && gone.length === 0) return;
    setReadings((previous) => {
      const next = { ...previous };
      for (const id of gone) delete next[id];
      for (const [id] of changed) delete next[id];
      return next;
    });
    for (const [id] of changed) {
      const generation = begin(id);
      void read(id).then((reading) => settle(id, generation, reading));
    }
    // The signature changes when a computer links, drops or reconnects.
  }, [signature, partsOf, read, begin, settle]);

  const refresh = useCallback(
    (hostId: string) => {
      const generation = begin(hostId);
      void read(hostId).then((reading) => settle(hostId, generation, reading));
    },
    [read, begin, settle],
  );

  return (transports?.list() ?? []).flatMap((slot) =>
    slot.kind !== "remote"
      ? []
      : [
          {
            hostId: String(slot.hostId),
            name: slot.displayName,
            reading: readings[String(slot.hostId)] ?? { kind: "reading" as const },
            refresh: () => refresh(String(slot.hostId)),
          },
        ],
  );
}
