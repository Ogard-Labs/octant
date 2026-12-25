// A headless host's end of a relayed connection: Bun serves each TCP
// connection as the byte stream a relay hands it, with TLS inside.

import { createServer } from "node:net";
import {
  PRIVATE_LISTENER_TEST_CERT,
  PRIVATE_LISTENER_TEST_KEY,
} from "./privateListener.test-certs";
import { serveRelayedConnection, webSocketByteStream } from "./relayedConnection";
import { acceptWebSocketUpgrade } from "./webSocketRelay";

const server = createServer((carrier) => {
  const { events, stream } = webSocketByteStream({
    send: ({ data }) => void carrier.write(data),
    close: () => void carrier.end(),
  });
  carrier.on("data", (data: Buffer) => events.message({ text: false, data }));
  carrier.on("error", () => undefined);
  carrier.once("close", () => events.closed(1006, ""));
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
      return new Response(`${request.method} ${await request.text()}`);
    },
    facts: {
      listenerTrust: "remote",
      sourceClass: "tailscale",
      sourceKey: "test-relay-source",
      relayed: true,
    },
    maxBodyBytes: 64 * 1024,
  });
});

server.listen(0, "127.0.0.1", () => {
  const address = server.address();
  console.log(typeof address === "object" && address !== null ? String(address.port) : "");
});
process.once("SIGTERM", () => process.exit(0));
