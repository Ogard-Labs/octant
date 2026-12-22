import { CONNECT_HOST_ROUTES, type ConnectHostStatus } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import {
  resolveConnectCliCommand,
  runConnectCliCommand,
  type ConnectCliCommand,
} from "./connectCommand";

const ADDRESS = "https://octant.example.com";
const EMAIL = "me@example.com";
const DEVICE = "11111111-1111-4111-8111-111111111111";
const REQUEST = "22222222-2222-4222-8222-222222222222";

const signedOut: ConnectHostStatus = {
  listed: false,
  reachable: false,
  remoteAccess: "on",
  devices: [],
  profile: { kind: "off" },
};
const signedIn = {
  ...signedOut,
  signedIn: {
    address: ADDRESS,
    email: EMAIL,
    entryId: REQUEST,
    name: "Build box",
    role: "computer",
    contact: "idle",
  },
} as unknown as ConnectHostStatus;
const waiting = (
  triesLeft: number,
  via: unknown = { kind: "email", email: EMAIL, delivery: "mail" },
) =>
  ({
    ...signedOut,
    signIn: {
      address: ADDRESS,
      requestId: REQUEST,
      expiresAt: "2026-12-22T10:00:00.000Z",
      triesLeft,
      via,
    },
  }) as unknown as ConnectHostStatus;

async function run(
  command: ConnectCliCommand,
  answers: ReadonlyArray<unknown>,
  typed: ReadonlyArray<string> | "no-terminal" = [],
) {
  const sent: Array<{ readonly path: string; readonly body?: unknown }> = [];
  const left = [...answers];
  const lines = typed === "no-terminal" ? [] : [...typed];
  let stdout = "";
  let stderr = "";
  const code = await runConnectCliCommand({
    command,
    commandName: "octant",
    session: {
      kind: "opened",
      windowId: "window",
      close: async () => undefined,
      send: async ({ path, body }) => {
        sent.push(body === undefined ? { path } : { path, body });
        const next = left.shift();
        return next === undefined ? { status: 404, body: {} } : { status: 200, body: next };
      },
    },
    ask: typed === "no-terminal" ? undefined : async () => lines.shift(),
    stdout: { write: (chunk) => (stdout += chunk) },
    stderr: { write: (chunk) => (stderr += chunk) },
  });
  return { code, sent, stdout, stderr };
}

const looked = {
  status: "ok",
  about: { service: "octant-connect", wireVersion: 1, address: ADDRESS, email: true },
};
const ok = (connect: ConnectHostStatus) => ({ status: "ok", connect });

describe("octant connect", () => {
  it("reads its commands and refuses the rest", () => {
    expect(resolveConnectCliCommand(["sign-in", ADDRESS], { email: EMAIL })).toEqual({
      action: "sign-in",
      address: ADDRESS,
      email: EMAIL,
      provider: false,
    });
    expect(resolveConnectCliCommand(["reach", "on"], {})).toEqual({
      action: "reach",
      reachable: true,
    });
    expect(resolveConnectCliCommand(["allow", DEVICE], {})).toEqual({
      action: "allow",
      deviceId: DEVICE,
    });
    for (const [positional, flags] of [
      [[], {}],
      [["sign-in"], {}],
      [["sign-in", ADDRESS], { email: EMAIL, provider: true }],
      [["reach"], {}],
      [["status", "extra"], {}],
      [["sign-out"], { yes: true }],
    ] as const) {
      expect(resolveConnectCliCommand(positional, flags)).toBeUndefined();
    }
  });

  it("signs the computer in alone with a code typed here, and says what is still off", async () => {
    const { code, sent, stdout, stderr } = await run(
      { action: "sign-in", address: "octant.example.com", provider: false },
      [
        looked,
        ok(waiting(5)),
        { status: "refused", kind: "code-refused", connect: waiting(4) },
        ok(signedIn),
      ],
      [EMAIL, "0000 0000", "1234 5678"],
    );
    expect(stderr).toBe("");
    expect(code).toBe(0);
    expect(sent).toEqual([
      { path: CONNECT_HOST_ROUTES.look, body: { address: ADDRESS } },
      {
        path: CONNECT_HOST_ROUTES.command,
        body: { kind: "ask-email-code", address: ADDRESS, email: EMAIL, windowless: true },
      },
      { path: CONNECT_HOST_ROUTES.command, body: { kind: "enter-code", code: "0000 0000" } },
      { path: CONNECT_HOST_ROUTES.command, body: { kind: "enter-code", code: "1234 5678" } },
    ]);
    expect(stdout).toContain("That code did not work");
    expect(stdout).toContain("Reach when away   off");
    expect(stdout).toContain("octant connect reach on");
  });

  it("shows the page of the account provider, and stops the sign-in when no code comes", async () => {
    const openUrl = `${ADDRESS}/sign-in/start`;
    const { code, sent, stdout, stderr } = await run(
      { action: "sign-in", address: ADDRESS, provider: true },
      [looked, ok(waiting(5, { kind: "provider", name: "Google", openUrl })), ok(signedOut)],
      [""],
    );
    expect(code).toBe(1);
    expect(stdout).toContain(openUrl);
    expect(stderr).toBe("Not signed in.\n");
    expect(sent.at(-1)?.body).toEqual({ kind: "stop-sign-in" });
  });

  it("asks nothing of an address that is none, or without a terminal", async () => {
    const at = (address: string): ConnectCliCommand => ({
      action: "sign-in",
      address,
      provider: false,
    });
    expect(await run(at("http://octant.example.com"), [])).toMatchObject({ code: 1, sent: [] });
    expect(await run(at(ADDRESS), [], "no-terminal")).toMatchObject({ code: 1, sent: [] });
    expect(await run(at(ADDRESS), [{ status: "refused", kind: "not-connect" }])).toMatchObject({
      code: 1,
      stderr: "That address is not an Octant Connect.\n",
    });
  });

  it("lets one device through and shows which may come", async () => {
    const { code, sent, stdout } = await run({ action: "allow", deviceId: DEVICE }, [
      ok({
        ...signedIn,
        listed: true,
        reachable: true,
        remoteAccess: "paused",
        devices: [{ deviceId: DEVICE as never, label: "Phone" as never, allowed: true }],
      }),
    ]);
    expect(code).toBe(0);
    expect(sent[0]?.body).toEqual({ kind: "allow-device", deviceId: DEVICE, allowed: true });
    expect(stdout).toContain(`yes  ${DEVICE}  Phone`);
    expect(stdout).toContain("remote access is paused");
  });

  it("says so when Connect was not told of the sign-out", async () => {
    const { code, stdout, stderr } = await run({ action: "sign-out" }, [
      { status: "refused", kind: "unreachable", connect: signedOut },
    ]);
    expect(code).toBe(0);
    expect(stdout).toContain("Signed out");
    expect(stderr).toContain("may still be on its list");
  });

  it("names an older host that has no such routes", async () => {
    const { code, stderr } = await run({ action: "status", json: false }, []);
    expect(code).toBe(1);
    expect(stderr).toContain("Update it");
  });
});
