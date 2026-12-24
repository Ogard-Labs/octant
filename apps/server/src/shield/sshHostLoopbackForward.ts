import { spawn } from "node:child_process";
import { createServer, request as httpRequest, type IncomingMessage } from "node:http";
import type { Socket } from "node:net";
import type { Duplex } from "node:stream";
import type { ShieldServer } from "@octant/contracts/shield-servers";
import { serverSshEnvironment } from "../serverProjects/serverConnection";
import { serverStreamSshArguments, SshStdioDuplex } from "../serverProjects/serverPreviewTunnel";
import { openKeptKeyAgentForServer } from "./keptKeyServerConnection";
import { resolvePersonSshAgent } from "./sshHostDiscovery";

export interface SshLoopbackForward {
  readonly localPort: number;
  readonly localEndpoint: string;
  /** A cached address alone cannot prove this forward still owns the listener. */
  readonly ownsTargetOrigin?: () => boolean;
  readonly close: () => Promise<void>;
}

/** Forwards the local HTTP endpoint and WebSocket upgrades only to `127.0.0.1:<remotePort>` over `ssh -W`. */
export async function openSshHostLoopbackForward(input: {
  readonly server: ShieldServer;
  readonly remotePort: number;
  readonly avoidTargetOrigin?: boolean;
  readonly stillRegistered?: () => boolean;
  readonly servers: () => ReadonlyArray<ShieldServer>;
  readonly pinnedKnownHosts?: string;
  readonly keys?: Parameters<typeof openKeptKeyAgentForServer>[0]["keys"];
  readonly sshPath?: string;
  readonly signal: AbortSignal;
}): Promise<SshLoopbackForward> {
  input.signal.throwIfAborted();
  const target = `127.0.0.1:${input.remotePort}`;
  const sockets = new Set<Socket>();
  const streams = new Set<SshStdioDuplex>();
  const openStream = async (client: Duplex): Promise<SshStdioDuplex> => {
    let keptSocket: string | undefined;
    let releaseLease: (() => void) | undefined;
    if (input.stillRegistered?.() === false) throw new Error("SSH registration changed.");
    if (input.server.signIn === "octant-key") {
      const lease = await openKeptKeyAgentForServer({
        server: input.server,
        servers: input.servers,
        keys: input.keys,
        signal: AbortSignal.timeout(15_000),
      });
      if (lease.kind !== "kept-key") throw new Error("Missing SSH key.");
      keptSocket = lease.socket;
      releaseLease = () => {
        void lease.close().catch(() => undefined);
      };
    }
    try {
      if (!listener.listening || client.destroyed || input.stillRegistered?.() === false)
        throw new Error("SSH forward closed.");
      const child = spawn(
        input.sshPath ?? "ssh",
        serverStreamSshArguments(
          input.server,
          target,
          undefined,
          input.pinnedKnownHosts,
          keptSocket,
        ),
        {
          env: serverSshEnvironment(process.env, resolvePersonSshAgent().socket),
          stdio: ["pipe", "pipe", "pipe"],
        },
      );
      child.stderr.resume();
      const stream = new SshStdioDuplex(child, () => {});
      streams.add(stream);
      stream.on("error", () => client.destroy());
      stream.once("close", () => {
        streams.delete(stream);
        if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
        releaseLease?.();
      });
      child.once("error", (error) => stream.destroy(error));
      return stream;
    } catch (error) {
      releaseLease?.();
      throw error;
    }
  };

  // The client addresses this exact local port. Only that authority
  // may be translated to the fixed remote port. Leave Origin and all
  // authentication checks to the target host.
  const admitted = (request: IncomingMessage) => {
    const address = listener.address();
    return (
      address !== null &&
      typeof address === "object" &&
      request.headers.host === `127.0.0.1:${address.port}` &&
      request.headers["x-octant-desktop-secret"] === undefined &&
      request.url?.startsWith("/") &&
      !request.url.startsWith("//") &&
      !request.url.startsWith("/\\") &&
      request.rawHeaders.filter((name, i) => i % 2 === 0 && name.toLowerCase() === "host")
        .length === 1
    );
  };
  const listener = createServer((incoming, response) => {
    if (!admitted(incoming)) {
      response.writeHead(400).end();
      return;
    }
    incoming.on("error", () => response.destroy());
    void openStream(incoming.socket)
      .then((stream) => {
        if (response.destroyed) {
          stream.destroy();
          return;
        }
        response.once("close", () => stream.destroy());
        const outgoing = httpRequest(
          {
            method: incoming.method,
            path: incoming.url,
            headers: { ...incoming.headers, host: target, connection: "close" },
            createConnection: () => stream,
          },
          (reply) => {
            response.writeHead(reply.statusCode ?? 502, reply.headers);
            reply.on("error", () => response.destroy());
            reply.pipe(response);
          },
        );
        outgoing.on("error", () => response.destroy());
        incoming.pipe(outgoing);
      })
      .catch(() => response.destroy());
  });
  // Keep all headers within the HTTP parser’s byte limit visible to the Host check.
  listener.maxHeadersCount = 0;
  listener.on("connection", (socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  });
  listener.on("upgrade", (incoming, socket, head) => {
    socket.on("error", () => socket.destroy());
    if (
      !admitted(incoming) ||
      incoming.method !== "GET" ||
      incoming.headers.upgrade?.toLowerCase() !== "websocket"
    ) {
      socket.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
      return;
    }
    void openStream(socket)
      .then((stream) => {
        socket.once("close", () => stream.destroy());
        const headers = [`GET ${incoming.url} HTTP/1.1`, `Host: ${target}`];
        incoming.rawHeaders.forEach((name, i) => {
          if (i % 2 === 0 && name.toLowerCase() !== "host") {
            headers.push(`${name}: ${incoming.rawHeaders[i + 1]}`);
          }
        });
        stream.write(headers.join("\r\n") + "\r\n\r\n", "latin1");
        if (head.length > 0) stream.write(head);
        socket.pipe(stream).pipe(socket);
      })
      .catch(() => socket.destroy());
  });
  const bind = async (port: number) => {
    input.signal.throwIfAborted();
    await new Promise<void>((resolveListen, rejectListen) => {
      const failed = (error: Error) => {
        listener.removeListener("listening", ready);
        rejectListen(error);
      };
      const ready = () => {
        listener.removeListener("error", failed);
        resolveListen();
      };
      listener.once("error", failed);
      listener.once("listening", ready);
      listener.listen(port, "127.0.0.1");
    });
  };
  // A browser needs the target's own origin. A busy port must not take
  // away the independent, address-only tunnel used by other clients.
  if (input.avoidTargetOrigin || input.remotePort === 80) {
    await bind(0);
  } else {
    try {
      await bind(input.remotePort);
    } catch (error) {
      if (
        !(error instanceof Error) ||
        !("code" in error) ||
        (error.code !== "EADDRINUSE" && error.code !== "EACCES")
      )
        throw error;
      await bind(0);
    }
  }
  const addr = listener.address();
  if (addr === null || typeof addr !== "object" || input.signal.aborted) {
    listener.close();
    throw new Error("Could not bind local loopback forward port.");
  }
  const close = async () => {
    for (const stream of streams) stream.destroy();
    for (const socket of sockets) socket.destroy();
    sockets.clear();
    await new Promise<void>((done) => listener.close(() => done()));
  };
  return {
    localPort: addr.port,
    localEndpoint: `http://127.0.0.1:${addr.port}`,
    ownsTargetOrigin: () => {
      const bound = listener.address();
      return (
        listener.listening &&
        bound !== null &&
        typeof bound === "object" &&
        bound.address === "127.0.0.1" &&
        bound.port === input.remotePort &&
        !input.avoidTargetOrigin
      );
    },
    close,
  };
}
