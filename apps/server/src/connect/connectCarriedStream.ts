// The bytes of one device's connection, over a WebSocket through Connect. The
// two ends hold each other to one window, so a phone on a slow network never
// makes this computer, or Connect, keep more than that in memory.

import { Duplex } from "node:stream";
import {
  CONNECT_CARRY_MESSAGE_BYTES,
  decodeConnectCarryMessage,
  type ConnectCarryMessage,
} from "@octant/contracts/octant-connect";
import { ConnectReceiveWindow, ConnectSendWindow } from "@octant/domain";

export interface ConnectCarriedStream {
  readonly stream: Duplex;
  /** One message from the other end: text returns room, binary is bytes read. */
  readonly message: (data: unknown) => void;
  /** The WebSocket ended. */
  readonly closed: () => void;
}

export function connectCarriedStream(
  socket: Pick<WebSocket, "send" | "close">,
): ConnectCarriedStream {
  const sending = new ConnectSendWindow();
  const receiving = new ConnectReceiveWindow();
  const arrived: Buffer[] = [];
  let waiting: { readonly chunk: Buffer; readonly done: () => void } | undefined;
  let wanted = false;
  let ended = false;

  const say = (message: ConnectCarryMessage) => {
    if (!ended) socket.send(JSON.stringify(message));
  };
  const end = () => {
    if (ended) return;
    ended = true;
    socket.close(1000);
  };
  const flush = () => {
    while (waiting !== undefined && sending.room > 0 && !ended) {
      const { chunk, done } = waiting;
      const size = Math.min(chunk.byteLength, sending.room, CONNECT_CARRY_MESSAGE_BYTES);
      sending.spend(size);
      socket.send(Uint8Array.from(chunk.subarray(0, size)));
      waiting = size === chunk.byteLength ? undefined : { chunk: chunk.subarray(size), done };
      if (waiting === undefined) done();
    }
  };
  /** Hands one chunk to the reader, and returns its room once enough has been taken. */
  const take = (chunk: Buffer) => {
    const owed = receiving.consumed(chunk.byteLength);
    if (owed > 0) say({ kind: "took", bytes: owed });
    stream.push(chunk);
  };

  const stream = new Duplex({
    read() {
      const next = arrived.shift();
      wanted = next === undefined;
      if (next !== undefined) take(next);
    },
    write(chunk: Buffer, _encoding, callback) {
      if (ended) return callback();
      if (chunk.byteLength === 0) return callback();
      waiting = { chunk, done: callback };
      flush();
    },
    final(callback) {
      end();
      callback();
    },
    destroy(error, callback) {
      end();
      callback(error);
    },
  });

  return {
    stream,
    message: (data) => {
      if (ended) return;
      if (typeof data === "string") {
        try {
          const message = decodeConnectCarryMessage(data);
          if (message.kind !== "took" || !sending.returned(message.bytes)) throw new Error();
        } catch {
          stream.destroy();
          return;
        }
        flush();
        return;
      }
      if (!(data instanceof ArrayBuffer) || !receiving.arrived(data.byteLength)) {
        stream.destroy();
        return;
      }
      const chunk = Buffer.from(data);
      if (!wanted) {
        arrived.push(chunk);
        return;
      }
      wanted = false;
      take(chunk);
    },
    closed: () => {
      ended = true;
      stream.destroy();
    },
  };
}
