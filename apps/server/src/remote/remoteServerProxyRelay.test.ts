import { createServer as createHttpsServer } from "node:https";
import { describe, expect, it } from "vitest";
import {
  PRIVATE_LISTENER_TEST_CERT,
  PRIVATE_LISTENER_TEST_KEY,
} from "../privateListener.test-certs";
import {
  DEFAULT_REMOTE_SERVER_RELAY_LIMITS,
  nodeHeaders,
  relayToDevServer,
} from "./remoteServerProxyRelay";

describe("headers the relay writes to a dev server", () => {
  it("sends headers named like object internals as plain headers", () => {
    const headers = nodeHeaders([
      ["constructor", "a"],
      ["tostring", "b"],
      ["__proto__", "c"],
      ["accept", "text/html"],
      ["accept", "text/plain"],
    ]);
    expect(Object.entries(headers)).toEqual([
      ["constructor", "a"],
      ["tostring", "b"],
      ["__proto__", "c"],
      ["accept", ["text/html", "text/plain"]],
    ]);
  });
});

describe("relaying to a loopback HTTPS dev server", () => {
  it.each(["X25519MLKEM768", "X25519"] as const)(
    "connects to an HTTPS dev server accepting only %s",
    async (curve) => {
      const server = createHttpsServer(
        {
          cert: PRIVATE_LISTENER_TEST_CERT,
          key: PRIVATE_LISTENER_TEST_KEY,
          minVersion: "TLSv1.3",
          ecdhCurve: curve,
        },
        (_request, response) => {
          response.writeHead(200, { "content-type": "text/plain" });
          response.end(`hello-${curve}`);
        },
      );
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const address = server.address();
      if (address === null || typeof address === "string") throw new Error("no port");
      try {
        let settled = false;
        const attempt = await relayToDevServer({
          endpointUrl: `https://127.0.0.1:${address.port}`,
          request: {
            method: "GET",
            pathQuery: "/",
            headers: [
              ["host", `localhost:${address.port}`],
              ["connection", "close"],
            ],
            body: undefined,
          },
          acceptCertificate: () => true,
          signal: new AbortController().signal,
          onSettled: () => {
            settled = true;
          },
          limits: DEFAULT_REMOTE_SERVER_RELAY_LIMITS,
        });
        expect(attempt.kind).toBe("responded");
        if (attempt.kind === "responded") {
          expect(attempt.response.status).toBe(200);
          expect(await attempt.response.text()).toBe(`hello-${curve}`);
        }
        expect(settled).toBe(true);
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    },
  );
});
