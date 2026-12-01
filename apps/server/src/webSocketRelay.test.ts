import { createServer, connect, type Socket } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocketEndpoint } from "./webSocketRelay";

const cleanups: Array<() => void> = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

/** A connected socket whose other end never reads. */
async function stalledPeer(): Promise<Socket> {
  const server = createServer((socket) => socket.pause());
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  const socket = connect(port, "127.0.0.1");
  await new Promise<void>((resolve) => socket.once("connect", resolve));
  cleanups.push(() => {
    socket.destroy();
    server.close();
  });
  return socket;
}

describe("WebSocketEndpoint", () => {
  it("never queues more than twice the message cap for a peer that stops reading", async () => {
    const maxMessageBytes = 1024;
    const socket = await stalledPeer();
    const closes: number[] = [];
    const endpoint = new WebSocketEndpoint(socket, "server", maxMessageBytes);
    endpoint.start(
      { message: () => undefined, closed: (code) => closes.push(code) },
      new Uint8Array(),
    );
    let queuedMost = 0;
    for (let sent = 0; sent < 100_000 && closes.length === 0; sent += 1) {
      endpoint.send({ text: false, data: new Uint8Array(1000) });
      queuedMost = Math.max(queuedMost, socket.writableLength);
    }
    expect(closes).toEqual([1008]);
    // The close frame itself may follow the last message that fit.
    expect(queuedMost).toBeLessThanOrEqual(2 * maxMessageBytes + 128);
  });

  it("raises the maximum message size after admission", async () => {
    const server = createServer();
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as { port: number };
    const accepted = new Promise<Socket>((resolve) => server.once("connection", resolve));
    const clientSocket = connect(port, "127.0.0.1");
    await new Promise<void>((resolve) => clientSocket.once("connect", resolve));
    const serverSocket = await accepted;
    cleanups.push(() => {
      clientSocket.destroy();
      serverSocket.destroy();
      server.close();
    });

    const received: number[] = [];
    const serverEnd = new WebSocketEndpoint(serverSocket, "server", 64);
    const clientEnd = new WebSocketEndpoint(clientSocket, "client", 1024);
    const gotSecond = Promise.withResolvers<void>();
    serverEnd.start(
      {
        message: (message) => {
          received.push(message.data.byteLength);
          if (received.length === 1) serverEnd.setMaxMessageBytes(1024);
          if (received.length === 2) gotSecond.resolve();
        },
        closed: () => undefined,
      },
      new Uint8Array(),
    );
    clientEnd.start({ message: () => undefined, closed: () => undefined }, new Uint8Array());
    clientEnd.send({ text: true, data: new Uint8Array(32).fill(65) });
    await new Promise((resolve) => setTimeout(resolve, 20));
    clientEnd.send({ text: false, data: new Uint8Array(512).fill(66) });
    await gotSecond.promise;
    expect(received).toEqual([32, 512]);
  });

  it("enables TCP keepalive and closes a silent peer when a liveness ping gets no pong", async () => {
    const socket = await stalledPeer();
    let keepAliveEnabled = false;
    const origSetKeepAlive = socket.setKeepAlive.bind(socket);
    socket.setKeepAlive = ((enable?: boolean, initialDelay?: number) => {
      keepAliveEnabled = enable === true;
      return origSetKeepAlive(enable, initialDelay);
    }) as typeof socket.setKeepAlive;

    const closed = Promise.withResolvers<{ readonly code: number; readonly reason: string }>();
    const endpoint = new WebSocketEndpoint(socket, "server", 1024);
    endpoint.start(
      {
        message: () => undefined,
        closed: (code, reason) => closed.resolve({ code, reason }),
      },
      new Uint8Array(),
    );
    endpoint.enableLiveness({ pingIntervalMs: 15, pongTimeoutMs: 20 });
    expect(keepAliveEnabled).toBe(true);
    const result = await Promise.race([
      closed.promise,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 1_000)),
    ]);
    expect(result).toEqual({ code: 1001, reason: "ping timeout" });
  });
});
