import { createHash, X509Certificate } from "node:crypto";
import { createServer as createHttpsServer } from "node:https";
import { connect as connectTcp, createServer, Socket } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  PRIVATE_LISTENER_TEST_CERT,
  PRIVATE_LISTENER_TEST_KEY,
} from "../privateListener.test-certs";
import { listenerPinFromDigest } from "./hubCrypto";
import {
  createPinnedHubTransport,
  openPinnedSocket,
  SYSTEM_NETWORK,
  type HubNetwork,
} from "./pinnedHubTransport";

const ORIGIN = "https://100.101.102.103:8443";
const PIN = listenerPinFromDigest("ab".repeat(32));

/** A network whose dial never connects, as to a host that drops packets silently; a late socket is recorded. */
function silentNetwork() {
  let connect: ((socket: Socket) => void) | undefined;
  let attempt: AbortSignal | undefined;
  const late = new Socket();
  const destroyed = vi.spyOn(late, "destroy");
  const network: HubNetwork = {
    resolve: async () => ["100.101.102.103"],
    dial: (_address, _port, signal) =>
      new Promise<Socket>((resolve) => {
        attempt = signal;
        connect = resolve;
      }),
  };
  return {
    network,
    destroyed,
    dialling: () => connect !== undefined,
    attemptAborted: () => attempt?.aborted === true,
    connectLate: () => connect?.(late),
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("a pinned request to a listener that never answers the dial", () => {
  it("ends when the request is aborted, and closes a connection that arrives later", async () => {
    const silent = silentNetwork();
    const controller = new AbortController();
    const fetch = createPinnedHubTransport(silent.network)({ origin: ORIGIN, pin: PIN });
    const answer = fetch(`${ORIGIN}/status`, { signal: controller.signal });
    await vi.waitFor(() => expect(silent.dialling()).toBe(true));
    controller.abort(new Error("deadline"));
    await expect(answer).rejects.toThrow("deadline");
    expect(silent.attemptAborted()).toBe(true);
    silent.connectLate();
    await vi.waitFor(() => expect(silent.destroyed).toHaveBeenCalled());
  });

  it("gives up on its own after the dial timeout, without a signal", async () => {
    vi.useFakeTimers();
    const silent = silentNetwork();
    const fetch = createPinnedHubTransport(silent.network)({ origin: ORIGIN, pin: PIN });
    const answer = fetch(`${ORIGIN}/status`);
    const settled = expect(answer).rejects.toThrow("dial timed out");
    await vi.advanceTimersByTimeAsync(10_000);
    await settled;
    expect(silent.attemptAborted()).toBe(true);
  });
});

describe("the system network's dial", () => {
  it("closes a connection still being made when its attempt is aborted", async () => {
    const accepted = new Set<Socket>();
    const server = createServer((socket) => {
      accepted.add(socket);
      socket.once("close", () => accepted.delete(socket));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const address = server.address();
      if (address === null || typeof address === "string") throw new Error("no port");
      const attempt = new AbortController();
      const dialled = SYSTEM_NETWORK.dial("127.0.0.1", address.port, attempt.signal);
      attempt.abort(new Error("gave up"));
      await expect(dialled).rejects.toThrow("gave up");
      await vi.waitFor(() => expect(accepted.size).toBe(0));
    } finally {
      // A dial that leaked its socket would otherwise hold close() open.
      for (const socket of accepted) socket.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

describe("the pinned hub transport's TLS key exchange", () => {
  const TEST_PIN = listenerPinFromDigest(
    createHash("sha256")
      .update(
        new X509Certificate(PRIVATE_LISTENER_TEST_CERT).publicKey.export({
          format: "der",
          type: "spki",
        }),
      )
      .digest("hex"),
  );

  function loopbackNetwork(port: number): HubNetwork {
    return {
      resolve: async () => ["100.101.102.103"],
      dial: () =>
        new Promise<Socket>((resolve, reject) => {
          const socket = connectTcp({ host: "127.0.0.1", port });
          socket.once("error", reject);
          socket.once("connect", () => {
            Object.defineProperty(socket, "remoteAddress", { value: "100.101.102.103" });
            resolve(socket);
          });
        }),
    };
  }

  it.each(["X25519MLKEM768", "X25519"] as const)(
    "connects to a peer listener accepting only %s and negotiates that group",
    async (curve) => {
      const server = createHttpsServer(
        {
          cert: PRIVATE_LISTENER_TEST_CERT,
          key: PRIVATE_LISTENER_TEST_KEY,
          minVersion: "TLSv1.3",
          ecdhCurve: curve,
        },
        (_request, response) => response.end("ok"),
      );
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const address = server.address();
      if (address === null || typeof address === "string") throw new Error("no port");
      try {
        const origin = `https://100.101.102.103:${address.port}`;
        const secure = await openPinnedSocket(
          { origin, pin: TEST_PIN },
          loopbackNetwork(address.port),
        );
        try {
          const ephemeral = secure.getEphemeralKeyInfo();
          expect(ephemeral !== null && "name" in ephemeral ? ephemeral.name : undefined).toBe(
            curve,
          );
        } finally {
          secure.destroy();
        }
        const reply = await createPinnedHubTransport(loopbackNetwork(address.port))({
          origin,
          pin: TEST_PIN,
        })(`${origin}/status`);
        expect(reply.status).toBe(200);
        expect(await reply.text()).toBe("ok");
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    },
  );
});
