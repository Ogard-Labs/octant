import { connect as connectTcp, type Socket } from "node:net";
import { Effect } from "effect";
import { expect, vi } from "vitest";
import {
  createInMemoryDeviceKeyStore,
  createRemoteSessionBridge,
  openAppPairingCode,
  openPairingTicket,
} from "@octant/client-runtime";
import { testOnlyListenerTls } from "@octant/client-runtime/remote-listener-tls-node";
import type { DeviceAccessLevel } from "@octant/contracts/remote-access";
import { buildPairingCode } from "@octant/domain";
import { nodeServe } from "../nodeServe";
import { Persistence } from "../persistence/persistenceService";
import { startOctantServer, type ServeOptions } from "../server";
import { resolvePrivateListenerHostIdentity } from "./privateListenerHostIdentity";
import { createSelfMadeListenerCertificateStore } from "./selfMadeListenerCertificate";
import { openTestWindow } from "../localWindow.test-support";

const address = "100.101.102.103";
const localOrigin = "http://127.0.0.1:13773";
const build = "0.1.0";
const desktopBridgeSecret = "disposable-history-host";

// Each start binds a fresh gateway to the same on-disk host. A saved pairing
// is just the device key store and approval, never the old session or server.
export function startPairedTestHost(directory: string, useTls = false) {
  return Effect.gen(function* () {
    const persistence = yield* Persistence;
    const certificate = createSelfMadeListenerCertificateStore({
      dataDirectory: directory,
    }).ensure(address);
    if (certificate.status !== "ready") throw new Error(certificate.code);

    let localFetch: ServeOptions["fetch"] | undefined;
    let remoteFetch: ServeOptions["fetch"] | undefined;
    let peer = 0;
    const remoteFacts = () =>
      ({
        listenerTrust: "remote",
        sourceClass: "tailscale",
        sourceKey: `paired-history-fixture-${peer}`,
      }) as const;
    const listener = useTls
      ? yield* Effect.acquireRelease(
          Effect.promise(() =>
            nodeServe({
              hostname: "127.0.0.1",
              port: 0,
              tls: certificate.tls,
              tailnetTls: { ...certificate.tls, serverName: address },
              listenerTrust: "remote",
              fetch(request) {
                if (remoteFetch === undefined) throw new Error("Host did not bind");
                return remoteFetch(request, remoteFacts());
              },
            }),
          ),
          (binding) =>
            Effect.promise(async () => {
              await binding.stop(true);
            }),
        )
      : undefined;
    const port = listener === undefined ? 8443 : Number(listener.url.port);
    const origin = `https://${address}:${port}`;
    const server = yield* startOctantServer({
      hostname: "127.0.0.1",
      port: 0,
      version: build,
      desktopBridgeSecret,
      serve(options) {
        localFetch = options.fetch;
        return { url: new URL(localOrigin), stop() {} };
      },
      remoteServe(options) {
        remoteFetch = options.fetch;
        return { url: new URL(origin), stop() {} };
      },
      remoteListener: {
        config: { hostname: address, port, origin, tls: certificate.tls },
        services: {
          ...resolvePrivateListenerHostIdentity({
            dataDirectory: directory,
            connection: persistence.connection,
          }),
          connection: persistence.connection,
          journal: persistence.journal,
          serverBuildVersion: build,
          webAssets: async () => new Response(null, { status: 404 }),
        },
      },
    });
    expect(server.remoteListenerError).toBeUndefined();

    return yield* Effect.promise(async () => {
      if (localFetch === undefined || remoteFetch === undefined)
        throw new Error("Host did not bind");
      const dispatchRemote = remoteFetch;
      const { json, admin } = await openTestWindow(localFetch, desktopBridgeSecret);
      const dispatchFetch: typeof fetch = Object.assign(
        async (...args: Parameters<typeof fetch>) => {
          const request = new Request(...args);
          request.headers.set("host", new URL(origin).host);
          return await dispatchRemote(request, remoteFacts());
        },
        { preconnect() {} },
      );
      const pinned = (
        trust: Parameters<typeof testOnlyListenerTls.createListenerFetchOver>[0]["trust"],
      ) =>
        testOnlyListenerTls.createListenerFetchOver(
          { origin, trust },
          {
            resolve: async () => [address],
            dial: () =>
              new Promise<Socket>((resolve, reject) => {
                const socket = connectTcp({ host: "127.0.0.1", port });
                socket.once("error", reject);
                socket.once("connect", () => {
                  Object.defineProperty(socket, "remoteAddress", { value: address });
                  resolve(socket);
                });
              }),
            handshakeTimeoutMs: 5_000,
          },
        );

      async function pair(kind: "phone" | "browser", accessLevel?: DeviceAccessLevel) {
        const ticketResponse = await admin("pairing-tickets", { sourceClass: "tailscale" });
        expect(ticketResponse.status).toBe(201);
        const { ticket } = await ticketResponse.json();
        const built = buildPairingCode({
          origin,
          ticketId: ticket.ticketId,
          ticketProof: ticket.ticketProof,
          pin: certificate.tlsPin,
        });
        if (built.status !== "built") throw new Error(built.reason);
        const deviceKeyStore = createInMemoryDeviceKeyStore();
        const pairing = {
          transport: ({ trust }: { trust: Parameters<typeof pinned>[0] }) => ({
            status: "available" as const,
            fetch: listener === undefined ? dispatchFetch : pinned(trust),
          }),
          webBuildVersion: build,
          deviceKeyStore,
        };
        const opened =
          kind === "browser"
            ? await openPairingTicket({
                ...pairing,
                origin,
                ticket: { ticketId: ticket.ticketId, ticketProof: ticket.ticketProof },
                listenerTrust: { kind: "platform" },
              })
            : await openAppPairingCode({ ...pairing, code: built.code });
        if (opened.status !== "opened") throw new Error(opened.message);
        const claimed = await opened.claim("Paired " + kind);
        if (claimed.status !== "claimed") throw new Error(claimed.message);
        expect(
          (await admin("pairing-requests/approve", { ticketId: ticket.ticketId, accessLevel }))
            .status,
        ).toBe(201);
        const status = await opened.client.pollPairingStatus({
          ticket: opened.ticket,
          claim: claimed.claim,
        });
        if (status.kind !== "approved") throw new Error(`Pairing ${status.kind}`);

        return { approval: status.approval, deviceKeyStore };
      }
      function session({ approval, deviceKeyStore }: Awaited<ReturnType<typeof pair>>) {
        const bridge = createRemoteSessionBridge({
          fetch: listener === undefined ? dispatchFetch : pinned(approval.listenerTrust),
          deviceKeyStore,
        });
        const connect = async () => {
          bridge.connect(approval);
          await vi.waitFor(() => expect(bridge.getState().kind).toBe("ready"), { timeout: 10_000 });
        };

        return { bridge, connect };
      }
      return {
        pair,
        session,
        admin,
        json,
        nextPeer: () => {
          peer++;
        },
      };
    });
  });
}
