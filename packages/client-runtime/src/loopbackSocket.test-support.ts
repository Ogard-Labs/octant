import { createServer, type Socket } from "node:net";
import type { LoopbackListener, LoopbackListenerPort, LoopbackSocket } from "./mobileSiteForwarder";

/** The phone's loopback port kept in Node, with the same promises as the native module's. */
export function nodeLoopbackPort(): {
  readonly listen: LoopbackListenerPort;
  /** Closes the port under the forwarder, as the phone's system may. */
  readonly closePort: () => void;
  readonly openSockets: () => number;
} {
  const sockets = new Set<Socket>();
  let closePort = (): void => undefined;
  const listen: LoopbackListenerPort = async () => {
    const arrived: LoopbackSocket[] = [];
    const waiting: Array<(socket: LoopbackSocket | undefined) => void> = [];
    let closed = false;
    const server = createServer({ allowHalfOpen: true, pauseOnConnect: true }, (socket) => {
      sockets.add(socket);
      socket.on("close", () => sockets.delete(socket));
      const taken = nodeLoopbackSocket(socket);
      const next = waiting.shift();
      if (next === undefined) arrived.push(taken);
      else next(taken);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (address === null || typeof address === "string") throw new Error("No port.");
    const stop = (): void => {
      if (closed) return;
      closed = true;
      server.close();
      for (const socket of sockets) socket.destroy();
      for (const each of waiting.splice(0)) each(undefined);
    };
    closePort = stop;
    const listener: LoopbackListener = {
      port: address.port,
      accept: () => {
        const ready = arrived.shift();
        if (ready !== undefined) return Promise.resolve(ready);
        if (closed) return Promise.resolve(undefined);
        return new Promise((resolve) => waiting.push(resolve));
      },
      stop,
    };
    return listener;
  };
  return { listen, closePort: () => closePort(), openSockets: () => sockets.size };
}

function nodeLoopbackSocket(socket: Socket): LoopbackSocket {
  const chunks: Uint8Array[] = [];
  const waiting: Array<(bytes: Uint8Array | undefined) => void> = [];
  let over = false;
  const finish = (): void => {
    over = true;
    for (const each of waiting.splice(0)) each(undefined);
  };
  socket.on("data", (chunk: Buffer) => {
    const next = waiting.shift();
    if (next === undefined) {
      chunks.push(new Uint8Array(chunk));
      socket.pause();
    } else next(new Uint8Array(chunk));
  });
  socket.on("end", finish);
  socket.on("close", finish);
  socket.on("error", finish);
  return {
    read: () => {
      const ready = chunks.shift();
      if (chunks.length === 0) socket.resume();
      if (ready !== undefined) return Promise.resolve(ready);
      if (over) return Promise.resolve(undefined);
      return new Promise((resolve) => waiting.push(resolve));
    },
    write: (bytes) =>
      new Promise((resolve) => {
        if (socket.destroyed || socket.writableEnded) return resolve(false);
        socket.write(bytes, (error) => resolve(error === undefined || error === null));
      }),
    end: () => {
      socket.end();
      socket.resume();
      setTimeout(() => socket.destroy(), 1_000).unref();
    },
    close: () => socket.destroy(),
  };
}
