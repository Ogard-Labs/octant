import { decodeWindowId } from "@octant/contracts";
import { CONNECT_LIBRARY_HOST_ROUTES } from "@octant/contracts/connect-library-host";
import { CONNECT_HOST_ROUTES } from "@octant/contracts/octant-connect";
import { describe, expect, it } from "vitest";
import { WindowAuthorityStore } from "../windowAuthorityStore";
import { createConnectHostRouteHandler } from "./connectHostRoutes";

const capability = "A".repeat(43);
const secret = "desktop-secret";
const status = { reachable: false } as never;
const library = { standing: "off" } as never;

function routes(change: { readonly withoutBridge?: boolean } = {}) {
  const asked: unknown[] = [];
  const authority = new WindowAuthorityStore();
  authority.register({
    windowId: decodeWindowId("33333333-3333-4333-8333-333333333333"),
    capability,
    now: Date.now(),
  });
  const handle = createConnectHostRouteHandler({
    desktopBridgeSecret: change.withoutBridge === true ? undefined : secret,
    windowAuthorityStore: authority,
    connect: {
      status: () => status,
      command: async (command) => {
        asked.push(command);
        return { status: "ok", connect: status };
      },
      lookAt: async (address) => {
        asked.push(address);
        return { status: "refused", kind: "unreachable" };
      },
      account: async () => ({ status: "refused", kind: "not-allowed" }),
      open: async (request) => {
        asked.push(request);
        return { status: "refused", kind: "no-sign-in" };
      },
      addComputer: async (request) => {
        asked.push(request);
        return { status: "refused", kind: "offline" };
      },
    },
    library: {
      status: () => library,
      command: async (command) => {
        asked.push(command);
        return { status: "ok", library };
      },
    },
  });
  const ask = async (
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
    origin = "http://127.0.0.1:4100",
  ) =>
    await handle(
      new Request(`${origin}${path}`, {
        method: body === undefined ? "GET" : "POST",
        headers: {
          "x-octant-desktop-secret": secret,
          "x-octant-window-capability": capability,
          ...headers,
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
    );
  return { ask, asked };
}

describe("Octant Connect routes on this computer", () => {
  it("answers a window's reads and passes on what its person asked for", async () => {
    const { ask, asked } = routes();
    expect(await (await ask(CONNECT_HOST_ROUTES.status))?.json()).toEqual(status);
    expect(await (await ask(CONNECT_HOST_ROUTES.account))?.json()).toMatchObject({
      kind: "not-allowed",
    });
    const command = { kind: "reach", reachable: true };
    expect((await ask(CONNECT_HOST_ROUTES.command, command))?.status).toBe(200);
    const address = "https://connect.example.com";
    await ask(CONNECT_HOST_ROUTES.look, { address });
    const wanted = {
      hostId: "11111111-1111-4111-8111-111111111111",
      identityFingerprint: "a".repeat(64),
      pairingKeyFingerprint: "b".repeat(64),
    };
    await ask(CONNECT_HOST_ROUTES.open, wanted);
    const add = { hostId: wanted.hostId, devicePublicKey: "A".repeat(124) };
    await ask(CONNECT_HOST_ROUTES.addComputer, add);
    const turnOn = { kind: "turn-on", send: "new" };
    expect(await (await ask(CONNECT_LIBRARY_HOST_ROUTES.status))?.json()).toEqual(library);
    expect((await ask(CONNECT_LIBRARY_HOST_ROUTES.command, turnOn))?.status).toBe(200);
    expect(asked).toEqual([command, address, wanted, add, turnOn]);
    expect(await ask("/api/desktop/other")).toBeUndefined();
  });

  it("runs nothing for a page, another address, or anyone without the window's own keys", async () => {
    const { ask, asked } = routes();
    const command = { kind: "reach", reachable: true };
    const path = CONNECT_HOST_ROUTES.command;
    for (const answer of [
      await ask(path, command, { origin: "http://127.0.0.1:4100" }),
      await ask(path, command, { "x-octant-desktop-secret": "other" }),
      await ask(path, command, { "x-octant-window-capability": "B".repeat(43) }),
      await ask(path, command, {}, "http://100.101.102.103:4100"),
    ]) {
      expect(answer?.status).toBe(401);
    }
    expect((await routes({ withoutBridge: true }).ask(path, command))?.status).toBe(503);
    expect((await ask(path, { kind: "reach", reachable: "yes" }))?.status).toBe(400);
    expect((await ask(path, { ...command, extra: 1 }))?.status).toBe(400);
    const { command: library } = CONNECT_LIBRARY_HOST_ROUTES;
    const off = { kind: "turn-off" };
    expect((await ask(library, off, { origin: "http://127.0.0.1:4100" }))?.status).toBe(401);
    expect((await ask(library, off, {}, "http://100.101.102.103:4100"))?.status).toBe(401);
    expect((await ask(library, { kind: "turn-on" }))?.status).toBe(400);
    expect((await ask(`${CONNECT_HOST_ROUTES.status}?x=1`))?.status).toBe(400);
    expect((await ask(path, { kind: "x".repeat(70_000) }))?.status).toBe(413);
    expect(asked).toEqual([]);
  });
});
