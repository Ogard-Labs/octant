// A headless host's end of a relayed connection: Bun serves each TCP
// connection as the byte stream a relay hands it, with TLS inside.

import { createServer } from "node:net";
import { Duplex } from "node:stream";
import {
  PRIVATE_LISTENER_TEST_CERT,
  PRIVATE_LISTENER_TEST_KEY,
} from "./privateListener.test-certs";
import {
  RelayedConnectionRoom,
  serveRelayedConnection,
  webSocketByteStream,
} from "./relayedConnection";
import { acceptWebSocketUpgrade } from "./webSocketRelay";

const idleMs = process.argv[2];
/** Bytes go out only as fast as a phone on a slow network takes them. */
const slow = process.argv[3] === "slow";
const SLOW_BYTES_PER_MS = 2_000;
/** Room for one connection, and only as long as another may need it. */
const room = process.argv[3] === "crowded" ? new RelayedConnectionRoom(1, 500) : undefined;

/** The carrier as Connect hands it over: a write is done once its bytes are taken. */
function slowly(carrier: Duplex): Duplex {
  const stream = new Duplex({
    read: () => undefined,
    write: (chunk: Buffer, _encoding, done) => {
      carrier.write(chunk);
      setTimeout(done, chunk.length / SLOW_BYTES_PER_MS);
    },
    destroy: (error, done) => {
      carrier.destroy();
      done(error);
    },
  });
  carrier.on("data", (data: Buffer) => stream.push(data));
  carrier.once("close", () => stream.destroy());
  return stream;
}

const server = createServer((carrier) => {
  const { events, stream } = slow
    ? { events: undefined, stream: slowly(carrier) }
    : webSocketByteStream({
        send: ({ data }) => void carrier.write(data),
        close: () => void carrier.end(),
      });
  carrier.on("data", (data: Buffer) => events?.message({ text: false, data }));
  carrier.on("error", () => undefined);
  carrier.once("close", () => events?.closed(1006, ""));
  room?.add(stream);
  serveRelayedConnection({
    socket: stream,
    tls: { cert: PRIVATE_LISTENER_TEST_CERT, key: PRIVATE_LISTENER_TEST_KEY },
    origin: "https://100.101.102.103:8443",
    fetch: async (request) => {
      const { pathname } = new URL(request.url);
      if (pathname === "/echo") {
        return acceptWebSocketUpgrade(
          {
            protocol: undefined,
            cancel: () => undefined,
            open: (page) => ({ message: (message) => page.send(message), closed: () => undefined }),
          },
          {},
        );
      }
      if (pathname === "/large") return new Response("x".repeat(2_000_000));
      if (pathname === "/listing") return Response.json(new Array(1_000).fill("a line"));
      return new Response(`${request.method} ${await request.text()}`);
    },
    facts: {
      listenerTrust: "remote",
      sourceClass: "tailscale",
      sourceKey: "test-relay-source",
      relayed: true,
    },
    maxBodyBytes: 64 * 1024,
    ...(idleMs === undefined ? {} : { idleMs: Number(idleMs) }),
  });
});

server.listen(0, "127.0.0.1", () => {
  const address = server.address();
  console.log(typeof address === "object" && address !== null ? String(address.port) : "");
});
process.once("SIGTERM", () => process.exit(0));
