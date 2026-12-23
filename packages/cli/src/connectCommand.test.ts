import { CONNECT_HOST_ROUTES, type ConnectHostStatus } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import {
  resolveConnectCliCommand,
  runConnectCliCommand,
  type ConnectCliCommand,
} from "./connectCommand";

const ADDRESS = "https://octant.example.com";
const EMAIL = "me@example.com";
const JOIN = "11111111-1111-4111-8111-111111111111";
const REQUEST = "22222222-2222-4222-8222-222222222222";

const signedOut: ConnectHostStatus = {
  standing: { kind: "unknown" },
  asking: [],
  reachable: false,
  remoteAccess: "on",
  profile: { kind: "off" },
};
const signedIn = {
  ...signedOut,
  standing: { kind: "in" },
  reachable: true,
  signedIn: {
    address: ADDRESS,
    email: EMAIL,
    entryId: REQUEST,
    name: "Build box",
    role: "computer",
    contact: "connected",
  },
} as unknown as ConnectHostStatus;
const phoneAsks = {
  ...signedIn,
  asking: [
    {
      joinId: JOIN,
      entryId: REQUEST,
      name: "Ada's phone",
      platform: "ios",
      computer: false,
      code: "123 456",
    },
  ],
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
    pause: async () => undefined,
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
    for (const typed of ["123456", "123 456"]) {
      expect(resolveConnectCliCommand(["accept", typed], {})).toEqual({
        action: "accept",
        code: "123 456",
      });
    }
    for (const [positional, flags] of [
      [[], {}],
      [["sign-in"], {}],
      [["sign-in", ADDRESS], { email: EMAIL, provider: true }],
      [["reach"], {}],
      [["accept", "12345"], {}],
      [["decline"], {}],
      [["status", "extra"], {}],
      [["sign-out"], { yes: true }],
    ] as const) {
      expect(resolveConnectCliCommand(positional, flags)).toBeUndefined();
    }
  });

  it("defaults to Settle and archive, and only resolves the groups in conflict", async () => {
    const groups = ["settle", "archive"] as const;
    const mine = [{ group: "archive", completedThreadArchiveAfterDays: 7 }] as const;
    const theirs = [{ group: "archive", completedThreadArchiveAfterDays: null }] as const;
    const conflict: ConnectHostStatus = {
      ...signedIn,
      threadSettings: { kind: "choose", groups, mine, theirs, revision: 5 },
    };
    const off: ConnectHostStatus = { ...signedIn, threadSettings: { kind: "off" } };
    expect(resolveConnectCliCommand(["thread-settings", "on"], {})).toEqual({
      action: "thread-settings",
      choice: "on",
    });
    expect(resolveConnectCliCommand(["thread-settings", "auto"], {})).toBeUndefined();
    const start = await run({ action: "thread-settings", choice: "on" }, [off, ok(conflict)]);
    expect(start.sent.at(-1)?.body).toEqual({
      kind: "sync-thread-settings",
      enabled: true,
      groups,
    });
    expect(start.code).toBe(1);
    expect(start.stdout).toContain("Selected groups   settle,archive");
    expect(start.stdout).toContain("Conflicts         archive");
    expect(start.stdout).toContain("connect thread-settings use-here");
    for (const choice of ["use-connect", "use-here"] as const) {
      const choose = await run({ action: "thread-settings", choice }, [
        conflict,
        ok({ ...signedIn, threadSettings: { kind: "in-step", groups } }),
      ]);
      expect(choose.code).toBe(0);
      expect(choose.sent.at(-1)?.body).toEqual({
        kind: "choose-thread-settings",
        keep: choice === "use-here" ? "this-computer" : "connect",
        revision: 5,
        mine,
      });
      expect(await run({ action: "thread-settings", choice }, [off])).toMatchObject({
        code: 1,
        sent: [{ path: CONNECT_HOST_ROUTES.status }],
      });
    }
    const stop = await run({ action: "thread-settings", choice: "off" }, [conflict, ok(off)]);
    expect(stop.sent.at(-1)?.body).toEqual({ kind: "sync-thread-settings", enabled: false });
    expect(stop.stdout).toContain("Thread settings   off");
    expect(stop.stdout).not.toContain("Selected groups");
  });

  it("sends only the selected groups and shows them while syncing or paused", async () => {
    const off: ConnectHostStatus = { ...signedIn, threadSettings: { kind: "off" } };
    for (const groups of [
      ["archive"],
      ["compaction", "limits"],
      ["settle", "archive", "limits", "compaction"],
    ] as const) {
      const command = resolveConnectCliCommand(["thread-settings", "on"], {
        groups: groups.join(","),
      });
      if (command === undefined) throw new Error("Expected a valid selection.");
      const start = await run(command, [
        off,
        ok({ ...signedIn, threadSettings: { kind: "in-step", groups } }),
      ]);
      expect(start.code).toBe(0);
      expect(start.sent.at(-1)?.body).toEqual({
        kind: "sync-thread-settings",
        enabled: true,
        groups,
      });
      expect(start.stdout).toContain(`Selected groups   ${groups.join(",")}`);
    }
    const paused = await run({ action: "status", json: false }, [
      {
        ...signedIn,
        threadSettings: { kind: "paused", groups: ["settle"], problem: "unreachable" },
      },
    ]);
    expect(paused.stdout).toContain("Selected groups   settle");
  });

  it("rejects missing, empty, repeated and unknown groups and flags on other actions", () => {
    for (const groups of [
      true,
      "",
      " ",
      ",",
      "settle,",
      "archive,,limits",
      "limits,limits",
      "all",
      "settle,theme",
    ]) {
      expect(resolveConnectCliCommand(["thread-settings", "on"], { groups })).toBeUndefined();
    }
    for (const target of ["off", "use-here", "use-connect"]) {
      expect(
        resolveConnectCliCommand(["thread-settings", target], { groups: "limits" }),
      ).toBeUndefined();
    }
    expect(
      resolveConnectCliCommand(["thread-settings", "on"], { group: "limits" }),
    ).toBeUndefined();
  });

  it("signs in with a code typed here, then waits to be accepted and asks about the code", async () => {
    const { code, sent, stdout, stderr } = await run(
      { action: "sign-in", address: "octant.example.com", provider: false },
      [
        looked,
        ok(waiting(5)),
        { status: "refused", kind: "code-refused", connect: waiting(4) },
        ok({ ...signedIn, standing: { kind: "unknown" } }),
        { ...signedIn, standing: { kind: "waiting" } },
        { ...signedIn, standing: { kind: "waiting", code: "123 456" } },
        { ...signedIn, standing: { kind: "confirm", code: "123 456" } },
        ok(signedIn),
      ],
      [EMAIL, "0000 0000", "1234 5678", "yes"],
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
      { path: CONNECT_HOST_ROUTES.status },
      { path: CONNECT_HOST_ROUTES.status },
      { path: CONNECT_HOST_ROUTES.status },
      {
        path: CONNECT_HOST_ROUTES.command,
        body: { kind: "confirm", code: "123 456", matches: true },
      },
    ]);
    expect(stdout).toContain("That code did not work");
    expect(stdout.split("Code  123 456")).toHaveLength(2);
    expect(stdout).toContain("octant connect accept");
    expect(stdout).toContain("Accepted          yes");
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

  it("accepts a device by the code its own screen shows, and by no other", async () => {
    const accept: ConnectCliCommand = { action: "accept" };
    const { code, sent, stdout } = await run(accept, [phoneAsks, ok(signedIn)], ["123456"]);
    expect(code).toBe(0);
    expect(sent.at(-1)?.body).toEqual({ kind: "accept", joinId: JOIN, code: "123 456" });
    // The person reads it off the other screen, so it is not printed here.
    expect(stdout).not.toContain("123 456");
    expect(stdout).toContain("Ada's phone is accepted");
    const other = await run({ ...accept, code: "654 321" }, [phoneAsks]);
    expect(other).toMatchObject({ code: 1, sent: [{ path: CONNECT_HOST_ROUTES.status }] });
    expect(await run(accept, [phoneAsks], "no-terminal")).toMatchObject({ code: 1 });
  });

  it("signs out a device that is not the person's, and says who asks", async () => {
    const paused = { ...phoneAsks, remoteAccess: "paused" };
    const { stdout } = await run({ action: "status", json: false }, [paused]);
    expect(stdout).toContain("Ada's phone (iPhone or iPad) asks to be accepted");
    expect(stdout).toContain("remote access is paused");
    const declined = await run({ action: "decline", code: "123 456" }, [phoneAsks, ok(signedIn)]);
    expect(declined.sent.at(-1)?.body).toEqual({ kind: "decline", joinId: JOIN });
    expect(declined.code).toBe(0);
  });

  it("is signed out when the other computer showed another code", async () => {
    const { code, sent, stderr } = await run(
      { action: "accept" },
      [{ ...signedIn, standing: { kind: "confirm", code: "123 456" } }, ok(signedOut)],
      ["no"],
    );
    expect(code).toBe(1);
    expect(sent.at(-1)?.body).toEqual({ kind: "confirm", code: "123 456", matches: false });
    expect(stderr).toContain("signed out");
  });

  it("starts over only when told so", async () => {
    const waits = { ...signedIn, standing: { kind: "waiting" } } as ConnectHostStatus;
    expect(await run({ action: "start-over" }, [], ["n"])).toMatchObject({ code: 1, sent: [] });
    const { sent } = await run({ action: "start-over" }, [ok(waits)], ["yes"]);
    expect(sent[0]?.body).toEqual({ kind: "start-over" });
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
