// A paired device's tunnel to one of the person's computers through their own
// Octant Connect service. Connect joins the device to a WebSocket the computer
// opened, and the computer then asks the device to prove the key it paired
// with; only after that do bytes flow, and those are the device's own TLS to
// the computer's listener. Desktop main runs it under Node, the phone under
// React Native. Rules: docs/design/octant-connect.md.

import {
  CONNECT_CARRY_MESSAGE_BYTES,
  CONNECT_ROUTES,
  decodeConnectCarryMessage,
  decodeConnectDeviceChallenge,
  decodeConnectJoined,
  type ConnectDeviceAnswer,
} from "@octant/contracts/octant-connect";
import {
  ConnectReceiveWindow,
  ConnectSendWindow,
  connectDevicePayload,
} from "@octant/domain/octant-connect-policy";
import type {
  RelayAdmissionSignature,
  RelayTunnel,
  RelayTunnelEvents,
  RelayWebSocketConstructor,
} from "./relayTunnel";

/** One paired computer, through the Connect service this device is signed in to. */
export interface ConnectRelayRoute {
  /** The computer this device paired with; a question in any other computer's name is not answered. */
  readonly hostId: string;
  /** Asked anew for each connection; undefined while this device is not signed in. */
  readonly open: () => Promise<ConnectOpening | undefined>;
  /** Signs the computer's question with the key this device paired with it. */
  readonly admit: (payload: string) => Promise<RelayAdmissionSignature>;
  readonly timeoutMs?: number;
}

/** What starts one connection. */
export interface ConnectOpening {
  /** From this device's own sign-in, never from the computer. */
  readonly address: string;
  /** The first message, signed with this device's Connect key; good for one connection. */
  readonly hello: string;
}

const DEFAULT_TIMEOUT_MS = 10_000;

/**
 * Opens a connection through Connect and resolves once the computer accepted
 * this device's key; undefined when any of the three would not have it or did
 * not answer in time. Nothing the caller sends crosses before that.
 */
export async function openConnectTunnel(
  route: ConnectRelayRoute,
  events: RelayTunnelEvents,
  WebSocketImpl: RelayWebSocketConstructor = globalThis.WebSocket,
): Promise<RelayTunnel | undefined> {
  const opening = await route.open().catch(() => undefined);
  if (opening === undefined) return undefined;
  const { address, hello } = opening;
  const socket = new WebSocketImpl(`${address.replace(/^http/, "ws")}${CONNECT_ROUTES.open}`);
  socket.binaryType = "arraybuffer";
  const sending = new ConnectSendWindow();
  const receiving = new ConnectReceiveWindow();
  /** What the caller wrote and the computer has no room for yet. */
  const queued: Uint8Array<ArrayBuffer>[] = [];
  let closing = false;
  let stage: "joining" | "joined" | "answered" | "carrying" | "ended" = "joining";
  let connectionId = "";

  return await new Promise<RelayTunnel | undefined>((resolve) => {
    const finish = (): void => {
      if (stage === "ended") return;
      const carried = stage === "carrying";
      stage = "ended";
      clearTimeout(timer);
      queued.length = 0;
      if (carried) events.end();
      else resolve(undefined);
    };
    const close = (code?: number): void => {
      if (stage === "ended") return;
      // Ended first: closing a socket that is still connecting can say "error"
      // before it returns, and that comes back here.
      finish();
      if (socket.readyState === socket.OPEN || socket.readyState === socket.CONNECTING) {
        socket.close(code);
      }
    };
    const fail = (): void => close();
    const flush = (): void => {
      for (let next = queued[0]; next !== undefined && sending.room > 0; next = queued[0]) {
        const size = Math.min(next.byteLength, sending.room, CONNECT_CARRY_MESSAGE_BYTES);
        sending.spend(size);
        socket.send(next.slice(0, size));
        if (size === next.byteLength) queued.shift();
        else queued[0] = next.subarray(size);
      }
      if (closing && queued.length === 0) close(1000);
    };
    const tunnel: RelayTunnel = {
      send: (bytes) => {
        if (stage !== "carrying" || closing || bytes.byteLength === 0) return;
        queued.push(bytes);
        flush();
      },
      close: () => {
        // What was written before still goes, as on a socket.
        closing = true;
        if (stage === "carrying") flush();
        else close(1000);
      },
    };
    const carry = (data: unknown): void => {
      if (typeof data === "string") {
        const message = decodeConnectCarryMessage(data);
        if (message.kind !== "took" || !sending.returned(message.bytes)) return fail();
        return flush();
      }
      if (!(data instanceof ArrayBuffer) || !receiving.arrived(data.byteLength)) return fail();
      const owed = receiving.consumed(data.byteLength);
      if (owed > 0) socket.send(JSON.stringify({ kind: "took", bytes: owed }));
      events.data(new Uint8Array(data));
    };
    const answer = async (data: string): Promise<void> => {
      const asked = decodeConnectDeviceChallenge(data);
      if (
        String(asked.hostId) !== route.hostId ||
        asked.connectAddress !== address ||
        String(asked.connectionId) !== connectionId
      ) {
        return fail();
      }
      const admitted = await route.admit(connectDevicePayload(asked));
      if (stage !== "answered") return;
      socket.send(
        JSON.stringify({ kind: "answer", ...admitted } satisfies Record<
          keyof ConnectDeviceAnswer,
          string
        >),
      );
    };
    const timer = setTimeout(fail, route.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    socket.addEventListener("open", () => socket.send(hello));
    socket.addEventListener("error", fail);
    socket.addEventListener("close", finish);
    socket.addEventListener("message", (event: MessageEvent) => {
      const data: unknown = event.data;
      try {
        if (stage === "ended") return;
        if (stage === "carrying") return carry(data);
        if (typeof data !== "string") return fail();
        if (stage === "joining") {
          connectionId = String(decodeConnectJoined(data).connectionId);
          stage = "joined";
        } else if (stage === "joined") {
          stage = "answered";
          void answer(data).catch(fail);
        } else {
          if (decodeConnectCarryMessage(data).kind !== "open") return fail();
          stage = "carrying";
          clearTimeout(timer);
          resolve(tunnel);
        }
      } catch {
        fail();
      }
    });
  });
}
