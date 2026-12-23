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
const SECOND_JOIN = "33333333-3333-4333-8333-333333333333";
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
const minutesAgo = (minutes: number) =>
  new Date(Date.now() - minutes * 60_000 - 5_000).toISOString();
const phoneAsks = {
  ...signedIn,
  asking: [
    {
      joinId: JOIN,
      entryId: REQUEST,
      name: "Ada's phone",
      platform: "ios",
      computer: false,
      askedAt: minutesAgo(2),
    },
  ],
} as unknown as ConnectHostStatus;
const twoAsk = {
  ...signedIn,
  asking: [
    ...phoneAsks.asking,
    {
      joinId: SECOND_JOIN,
      entryId: REQUEST,
      name: "Studio",
      platform: "macos",
      computer: true,
      askedAt: minutesAgo(0),
    },
  ],
} as unknown as ConnectHostStatus;
const standing = (as: unknown) => ({ ...signedIn, standing: as }) as ConnectHostStatus;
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
  const asked: string[] = [];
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
    ask:
      typed === "no-terminal"
        ? undefined
        : async (question) => {
            asked.push(question);
            return lines.shift();
          },
    pause: async () => undefined,
    stdout: { write: (chunk) => (stdout += chunk) },
    stderr: { write: (chunk) => (stderr += chunk) },
  });
  return { asked, code, sent, stdout, stderr };
}

const looked = {
  status: "ok",
  about: { service: "octant-connect", wireVersion: 1, address: ADDRESS, email: true },
};
const ok = (connect: ConnectHostStatus) => ({ status: "ok", connect });
const refused = (kind: string, connect: ConnectHostStatus) => ({
  status: "refused",
  kind,
  connect,
});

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
    for (const action of ["decline", "put-back", "start-over"] as const) {
      expect(resolveConnectCliCommand([action], {})).toEqual({ action });
    }
    for (const [positional, flags] of [
      [[], {}],
      [["sign-in"], {}],
      [["sign-in", ADDRESS], { email: EMAIL, provider: true }],
      [["reach"], {}],
      [["accept", "12345"], {}],
      [["decline", "123456"], {}],
      [["put-back", "now"], {}],
      [["status", "extra"], {}],
      [["sign-out"], { yes: true }],
    ] as const) {
      expect(resolveConnectCliCommand(positional, flags)).toBeUndefined();
    }
  });

  it("signs in with a code typed here, then waits to be accepted and asks about the code", async () => {
    const { asked, code, sent, stdout, stderr } = await run(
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
    expect(stdout).toContain("an eight-digit code is on its way to it.");
    expect(stdout).toContain(`That code did not work. It must be the newest one for ${EMAIL}.`);
    expect(asked.at(-1)).toBe(
      "Did you just type the code 123 456 on one of your other computers? (yes/no) ",
    );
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

  it("accepts whoever shows the code, and says first who asks and since when", async () => {
    const accept: ConnectCliCommand = { action: "accept" };
    const { asked, code, sent, stdout } = await run(
      accept,
      [
        twoAsk,
        refused("wrong-code", twoAsk),
        { ...ok(phoneAsks), accepted: { name: "Studio", computer: true } },
      ],
      ["12345678", "123", "654321", "123-456"],
    );
    expect(code).toBe(0);
    const typed = { path: CONNECT_HOST_ROUTES.command };
    expect(sent).toEqual([
      { path: CONNECT_HOST_ROUTES.status },
      { ...typed, body: { kind: "accept", code: "654 321" } },
      { ...typed, body: { kind: "accept", code: "123 456" } },
    ]);
    expect(stdout.split("\n")).toEqual([
      "Ada's phone (iPhone or iPad), asked 2 minutes ago, asks to be accepted.",
      "Studio (macOS), asked just now, asks to be accepted.",
      "Only the Octant app on that device shows the code. If it came in a mail or a message, use `octant connect decline`.",
      "That is the code from the mail. Type the six digits on the new device's screen.",
      "Type the six digits.",
      "That is not the code on its screen.",
      // The code says which of them it was, not this list.
      "Studio is accepted. It can now use all your computers.",
      "Go back to it and answer yes.",
      "",
    ]);
    expect(new Set(asked)).toEqual(
      new Set(["Type the six digits on its screen, or nothing to stop: "]),
    );
    expect(await run(accept, [phoneAsks], [""])).toMatchObject({
      code: 1,
      stderr: "Nothing was accepted.\n",
    });
    expect(await run(accept, [phoneAsks], "no-terminal")).toMatchObject({ code: 1 });
  });

  it("asks for no more codes once there were too many", async () => {
    const { code, stderr } = await run(
      { action: "accept" },
      [phoneAsks, refused("too-many", phoneAsks)],
      ["654321", "123456"],
    );
    expect(code).toBe(1);
    expect(stderr).toBe("Too many tries. Wait a while and try again.\n");
  });

  it("tries a code it was given once, without a terminal", async () => {
    const accept: ConnectCliCommand = { action: "accept", code: "123 456" };
    const phone = { name: "Ada's phone", computer: false };
    const done = await run(
      accept,
      [phoneAsks, { ...ok(signedIn), accepted: phone }],
      "no-terminal",
    );
    expect(done).toMatchObject({
      code: 0,
      stdout: "Ada's phone is accepted. It can now use all your computers.\n",
    });
    const wrong = await run(accept, [phoneAsks, refused("wrong-code", phoneAsks)], ["123456"]);
    expect(wrong).toMatchObject({ code: 1, asked: [], stdout: "" });
    expect(wrong.sent).toHaveLength(2);
  });

  it("signs out one that is not the person's, by who it is and never by a code", async () => {
    const paused = { ...phoneAsks, remoteAccess: "paused" };
    const { stdout } = await run({ action: "status", json: false }, [paused]);
    expect(stdout).toContain(
      "Ada's phone (iPhone or iPad), asked 2 minutes ago, asks to be accepted.",
    );
    expect(stdout).toContain("remote access is paused");
    const decline: ConnectCliCommand = { action: "decline" };
    const one = await run(decline, [phoneAsks, ok(signedIn)], ["yes"]);
    expect(one.asked).toEqual([
      "Sign out Ada's phone (iPhone or iPad), which asked 2 minutes ago? (yes/no) ",
    ]);
    expect(one.sent.at(-1)?.body).toEqual({ kind: "decline", joinId: JOIN });
    expect(one.code).toBe(0);
    const second = await run(decline, [twoAsk, ok(phoneAsks)], ["2"]);
    expect(second.asked).toEqual(["Which one is not yours? "]);
    expect(second.stdout).toContain("1. Ada's phone (iPhone or iPad), asked 2 minutes ago\n");
    expect(second.sent.at(-1)?.body).toEqual({ kind: "decline", joinId: SECOND_JOIN });
    for (const [state, typed] of [
      [phoneAsks, "no"],
      [twoAsk, ""],
      [twoAsk, "3"],
      [twoAsk, "Studio"],
    ] as const) {
      const kept = await run(decline, [state], [typed]);
      expect(kept).toMatchObject({ code: 1, stderr: "Nothing changed.\n" });
      expect(kept.sent).toHaveLength(1);
    }
    expect(await run(decline, [], "no-terminal")).toMatchObject({ code: 1, sent: [] });
  });

  it("stops showing codes until told to go on", async () => {
    const answers = [
      standing({ kind: "stopped" }),
      ok(standing({ kind: "waiting" })),
      standing({ kind: "waiting", code: "123 456" }),
      signedIn,
    ];
    const { asked, code, sent } = await run({ action: "accept" }, answers, ["yes"]);
    expect(asked).toEqual([
      "The code kept changing, so Octant stopped showing new ones. Try again? (yes/no) ",
    ]);
    expect(sent[1]?.body).toEqual({ kind: "ask-again" });
    expect(code).toBe(0);
    const left = await run({ action: "accept" }, answers, ["no"]);
    expect(left).toMatchObject({ code: 1, sent: [{ path: CONNECT_HOST_ROUTES.status }] });
  });

  it("asks whether it was the person who started the list over", async () => {
    const at = new Date(2026, 11, 22, 14, 5).toISOString();
    const replaced = standing({ kind: "replaced", at, kept: false });
    const kept = standing({ kind: "replaced", at, kept: true });
    const no = await run({ action: "accept" }, [replaced, ok(kept)], ["no"]);
    expect(no.asked).toEqual([
      "Another computer started your list over on 22 December at 14:05. Was it you? (yes/no) ",
    ]);
    expect(no.sent.at(-1)?.body).toEqual({ kind: "answer-replaced", mine: false });
    expect(no.stderr).toBe(
      "Nothing changed on this computer. Someone else can sign in as you. Check who can open your mail, then run `octant connect put-back`.\n",
    );
    const yes = await run(
      { action: "accept" },
      [replaced, ok(standing({ kind: "waiting", code: "123 456" })), signedIn],
      ["yes"],
    );
    expect(yes.sent[1]?.body).toEqual({ kind: "answer-replaced", mine: true });
    expect(yes.stdout).toContain("Code  123 456");
    const status = await run({ action: "status", json: false }, [kept]);
    expect(status.stdout).toContain("Accepted          no");
    expect(status.stdout).toContain("octant connect put-back");
  });

  it("puts the person's list back, and says what proves that it is theirs", async () => {
    const putBack: ConnectCliCommand = { action: "put-back" };
    const { code, sent, stdout } = await run(putBack, [ok(signedIn)]);
    expect(sent).toEqual([{ path: CONNECT_HOST_ROUTES.command, body: { kind: "put-list-back" } }]);
    expect(stdout).toContain("Accepted          yes");
    expect(code).toBe(0);
    for (const [action, typed] of [
      ["put-back", []],
      ["start-over", ["yes"]],
    ] as const) {
      const proof = await run({ action }, [refused("needs-proof", signedIn)], typed);
      expect(proof).toMatchObject({
        code: 1,
        stderr: `Another of your computers may still be signed in. Run \`connect code ${EMAIL}\` where Octant Connect runs, sign in here again with that code, then try again.\n`,
      });
    }
    expect((await run(putBack, [refused("not-found", signedIn)])).stderr).toContain(
      "there is none to put back",
    );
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
    const kept = await run({ action: "sign-out" }, [refused("still-accepted", signedOut)]);
    expect(kept).toMatchObject({
      code: 0,
      stderr: "Your other computers may still accept this one. Take it off on one of them.\n",
    });
  });

  it("names an older host that has no such routes", async () => {
    const { code, stderr } = await run({ action: "status", json: false }, []);
    expect(code).toBe(1);
    expect(stderr).toContain("Update it");
  });

  it("says so when the running Octant is another version than the command", async () => {
    // One from before the code was the person's alone to read.
    const [asks] = phoneAsks.asking;
    const { askedAt: _askedAt, ...older } = { ...asks, code: "123 456" };
    for (const action of ["accept", "decline"] as const) {
      const { code, stderr, stdout } = await run({ action }, [{ ...signedIn, asking: [older] }]);
      expect(code).toBe(1);
      expect(stderr).toBe(
        "This command and the running Octant are different versions. Restart Octant.\n",
      );
      expect(stdout).toBe("");
    }
  });
});
