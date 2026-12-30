import { CONNECT_HOST_ROUTES, type ConnectHostStatus } from "@octant/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  resolveConnectCliCommand,
  runConnectCliCommand,
  type ConnectCliCommand,
} from "./connectCommand";

const octant = vi.hoisted(() => ({ address: undefined as string | undefined }));
vi.mock("@octant/domain/public-octant-connect", () => ({
  get PUBLIC_OCTANT_CONNECT() {
    return octant.address;
  },
  PUBLIC_OCTANT_CONNECT_PAGES: {
    terms: "https://octant.example.com/terms",
    privacy: "https://octant.example.com/privacy",
  },
}));
afterEach(() => {
  octant.address = undefined;
});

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
      name: "iPhone or iPad",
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
      name: "Mac",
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
    for (const typed of ["12345607", "1234 5607"]) {
      expect(resolveConnectCliCommand(["accept", typed], {})).toEqual({
        action: "accept",
        code: "1234 5607",
      });
    }
    for (const action of [
      "decline",
      "put-back",
      "start-over",
      "accept-terms",
      "keep-account",
    ] as const) {
      expect(resolveConnectCliCommand([action], {})).toEqual({ action });
      expect(resolveConnectCliCommand([action], { yes: true })).toBeUndefined();
    }
    for (const [positional, flags] of [
      [[], {}],
      [["sign-in"], {}],
      [["sign-in", ADDRESS], { email: EMAIL, provider: true }],
      [["reach"], {}],
      [["accept", "123456"], {}],
      [["decline", "123456"], {}],
      [["put-back", "now"], {}],
      [["status", "extra"], {}],
      [["sign-out"], { yes: true }],
    ] as const) {
      expect(resolveConnectCliCommand(positional, flags)).toBeUndefined();
    }
  });

  it("signs in at the service Octant comes with when no address is given", async () => {
    octant.address = ADDRESS;
    expect(resolveConnectCliCommand(["sign-in"], { email: EMAIL })).toEqual({
      action: "sign-in",
      address: ADDRESS,
      email: EMAIL,
      provider: false,
    });
    expect(resolveConnectCliCommand(["sign-in", "own.example.com"], {})).toMatchObject({
      address: "own.example.com",
    });
    expect(resolveConnectCliCommand(["sign-in"], { yes: true })).toBeUndefined();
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

  it("says what the account's public links may be, where that is limited", async () => {
    const links = { most: 100, mostDays: 30 };
    const status = async (connect: ConnectHostStatus) =>
      (await run({ action: "status", json: false }, [connect])).stdout;
    expect(
      await status({ ...signedIn, signedIn: { ...signedIn.signedIn, links } } as ConnectHostStatus),
    ).toContain("Public links      Your account may have 100 at once, each for 30 days at most.");
    expect(await status(signedIn)).not.toContain("Public links");
  });

  it("says what turning reach off leaves, and that nothing connects without remote access", async () => {
    const reach = async (remoteAccess: ConnectHostStatus["remoteAccess"]) =>
      (
        await run({ action: "status", json: false }, [
          { ...signedIn, reachable: false, remoteAccess },
        ])
      ).stdout;
    expect(await reach("on")).toContain("off, so Connect only lets your devices find it");
    expect(await reach("paused")).toContain("off, and remote access is paused, so nothing can");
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
    const { asked, code, sent, stdout, stderr } = await run(
      { action: "sign-in", address: "octant.example.com", provider: false },
      [
        looked,
        ok(waiting(5)),
        { status: "refused", kind: "code-refused", connect: waiting(4) },
        ok({ ...signedIn, standing: { kind: "unknown" } }),
        { ...signedIn, standing: { kind: "waiting" } },
        { ...signedIn, standing: { kind: "waiting", code: "1234 5607" } },
        { ...signedIn, standing: { kind: "confirm", code: "1234 5607" } },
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
        body: { kind: "confirm", code: "1234 5607", matches: true },
      },
    ]);
    expect(stdout).toContain("an eight-digit code is on its way to that address.");
    expect(stdout).toContain(`That code did not work. It must be the newest one for ${EMAIL}.`);
    expect(asked.at(-1)).toBe(
      "Did you just type the code 1234 5607 on one of your other computers? (yes/no) ",
    );
    expect(stdout.split("Code  1234 5607")).toHaveLength(2);
    expect(stdout).toContain("octant connect accept");
    expect(stdout).toContain("Accepted          yes");
  });

  const terms = {
    terms: "https://example.com/terms",
    privacy: "https://example.com/privacy",
    from: "2027-02-01",
  };
  const about = (change: object) =>
    ({
      ...signedIn,
      signedIn: { ...signedIn.signedIn, ...change },
    }) as unknown as ConnectHostStatus;

  it("names what signing in accepts before it asks who the person is", async () => {
    const signIn = async (address: string, look: object) => {
      const way = { action: "sign-in", address, provider: false } as const;
      return await run(way, [look], ["none"]);
    };
    const { asked, stderr, stdout } = await signIn(ADDRESS, { ...looked, terms });
    expect(stdout).toBe(
      "By signing in you accept the terms of octant.example.com. Its privacy notice says what it keeps about you.\n\n  Terms           https://example.com/terms\n  Privacy notice  https://example.com/privacy\n\n",
    );
    expect(asked).toEqual(["Email address: "]);
    expect(stderr).toBe("That is not an email address.\n");
    expect((await signIn(ADDRESS, looked)).stdout).toBe("");
    // The service Octant comes with is known by its own pages, whatever it answers.
    octant.address = ADDRESS;
    expect((await signIn(ADDRESS, looked)).stdout).toContain("https://octant.example.com/terms");
  });

  it("says which terms wait and when the account goes, and nothing of it otherwise", async () => {
    const status = async (change: object) =>
      (await run({ action: "status", json: false }, [about(change)])).stdout;
    const goesAt = "2027-01-05T09:00:00.000Z";
    const waits = await status({ terms, goesAt });
    expect(waits).toContain(
      "New terms hold from 1 February 2027. Read and accept them with `octant connect accept-terms`.",
    );
    expect(waits).toMatch(
      /Your account will be deleted on 5 January 2027 at \d\d:\d\d\. Stop it with `octant connect keep-account`\./,
    );
    const settled = await status({ terms: { ...terms, acceptedAt: goesAt } });
    expect(settled).not.toContain("terms");
    expect(settled).not.toContain("deleted");
  });

  it("shows the terms and accepts them only when told so", async () => {
    const command = { action: "accept-terms" } as const;
    const yes = await run(command, [about({ terms }), ok(signedIn)], ["yes"]);
    expect(yes.code).toBe(0);
    expect(yes.stdout).toContain("https://example.com/terms");
    expect(yes.asked).toEqual(["Accept the terms from 1 February 2027? (yes/no) "]);
    expect(yes.sent.at(-1)?.body).toEqual({ kind: "accept-terms", from: "2027-02-01" });
    for (const typed of [["no"], "no-terminal"] as const) {
      const not = await run(command, [about({ terms })], typed);
      expect(not.code).toBe(1);
      expect(not.sent).toEqual([{ path: CONNECT_HOST_ROUTES.status }]);
    }
    const other = refused("terms-changed", about({ terms }));
    expect((await run(command, [about({ terms }), other], ["yes"])).stderr).toBe(
      "The terms changed just now. Read them again before you accept.\n",
    );
    const accepted = about({ terms: { ...terms, acceptedAt: "2027-01-05T09:00:00.000Z" } });
    expect(await run(command, [accepted])).toMatchObject({ code: 0, asked: [] });
    expect((await run(command, [signedIn])).stdout).toBe("octant.example.com has no terms.\n");
    expect((await run(command, [signedOut])).stderr).toContain("Not signed in to Octant Connect.");
  });

  it("stops a deletion that waits", async () => {
    const command = { action: "keep-account" } as const;
    const kept = await run(command, [ok(signedIn)]);
    expect(kept).toMatchObject({ code: 0, stdout: "Your account stays.\n" });
    expect(kept.sent.at(-1)?.body).toEqual({ kind: "keep-account" });
    const older = await run(command, [refused("service-older", signedIn)]);
    expect(older).toMatchObject({ code: 1, stdout: "" });
    expect(older.stderr).toContain("is older than this app");
    const nobody = await run(command, [refused("not-signed-in", signedOut)]);
    expect(nobody.stderr).toContain("Not signed in to Octant Connect.");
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
        { ...ok(phoneAsks), accepted: { name: "Mac", computer: true } },
      ],
      ["123456", "123456789", "65432107", "1234-5607"],
    );
    expect(code).toBe(0);
    const typed = { path: CONNECT_HOST_ROUTES.command };
    expect(sent).toEqual([
      { path: CONNECT_HOST_ROUTES.status },
      { ...typed, body: { kind: "accept", code: "6543 2107" } },
      { ...typed, body: { kind: "accept", code: "1234 5607" } },
    ]);
    expect(stdout.split("\n")).toEqual([
      "A new iPhone or iPad asks to be accepted, asked 2 minutes ago.",
      "A new Mac asks to be accepted, asked just now.",
      "Only the Octant app on that device shows the code. If it came in a mail or a message, use `octant connect decline`.",
      "Type all eight digits. If the new device shows six, update Octant on it first.",
      "A code has eight digits.",
      "That is not the code on its screen. The code from the mail is typed on the new device.",
      // The code says which of them it was, not this list.
      "The new Mac is accepted. Go back to it and answer yes, and it can use all your computers.",
      "",
    ]);
    expect(new Set(asked)).toEqual(
      new Set(["Type the eight digits on its screen, or nothing to stop: "]),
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
      ["65432107", "12345607"],
    );
    expect(code).toBe(1);
    expect(stderr).toBe("Too many tries. Wait a while and try again.\n");
  });

  it("tries a code it was given once, without a terminal", async () => {
    const accept: ConnectCliCommand = { action: "accept", code: "1234 5607" };
    const phone = { name: "iPhone or iPad", computer: false };
    const done = await run(
      accept,
      [phoneAsks, { ...ok(signedIn), accepted: phone }],
      "no-terminal",
    );
    expect(done).toMatchObject({
      code: 0,
      stdout: "The new iPhone or iPad is accepted. It can now use all your computers.\n",
    });
    const wrong = await run(accept, [phoneAsks, refused("wrong-code", phoneAsks)], ["12345607"]);
    expect(wrong).toMatchObject({ code: 1, asked: [], stdout: "" });
    expect(wrong.sent).toHaveLength(2);
  });

  it("signs out one that is not the person's, by who it is and never by a code", async () => {
    const paused = { ...phoneAsks, remoteAccess: "paused" };
    const { stdout } = await run({ action: "status", json: false }, [paused]);
    expect(stdout).toContain("A new iPhone or iPad asks to be accepted, asked 2 minutes ago.");
    expect(stdout).toContain("remote access is paused");
    const decline: ConnectCliCommand = { action: "decline" };
    const one = await run(decline, [phoneAsks, ok(signedIn)], ["yes"]);
    expect(one.asked).toEqual([
      "Sign out the new iPhone or iPad, which asked 2 minutes ago? (yes/no) ",
    ]);
    expect(one.sent.at(-1)?.body).toEqual({ kind: "decline", joinId: JOIN });
    expect(one.stdout).toBe(
      "The new iPhone or iPad is signed out. If you never signed it in, someone else did. Check who can open your mail.\n",
    );
    expect(one.code).toBe(0);
    const second = await run(decline, [twoAsk, ok(phoneAsks)], ["2"]);
    expect(second.asked).toEqual(["Number of the one that is not yours: "]);
    expect(second.stdout).toContain(
      "1. A new iPhone or iPad, asked 2 minutes ago\n2. A new Mac, asked just now\n",
    );
    expect(second.sent.at(-1)?.body).toEqual({ kind: "decline", joinId: SECOND_JOIN });
    for (const [state, typed] of [
      [phoneAsks, "no"],
      [twoAsk, ""],
      [twoAsk, "3"],
      [twoAsk, "Mac"],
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
      standing({ kind: "waiting", code: "1234 5607" }),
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
      [replaced, ok(standing({ kind: "waiting", code: "1234 5607" })), signedIn],
      ["yes"],
    );
    expect(yes.sent[1]?.body).toEqual({ kind: "answer-replaced", mine: true });
    expect(yes.stdout).toContain("Code  1234 5607");
    const status = await run({ action: "status", json: false }, [kept]);
    expect(status.stdout).toContain("Accepted          no");
    expect(status.stdout).toContain("octant connect put-back");
  });

  it("does not ask that again once they said no, and names what is left to do", async () => {
    const at = new Date(2026, 11, 22, 14, 5).toISOString();
    const began = "Another computer started your list over on 22 December at 14:05.\n";
    const waits = standing({ kind: "waiting", code: "1234 5607", ownList: true });
    for (const [replaced, words] of [
      [
        standing({ kind: "replaced", at, kept: true }),
        "This computer kept yours. Put it back with `octant connect put-back`.\n",
      ],
      [
        standing({ kind: "replaced", at, kept: false, ownEnded: true }),
        "This computer was signed out of your own list, so it cannot be put back.\n",
      ],
    ] as const) {
      const no = await run({ action: "accept" }, [replaced], ["no"]);
      expect(no).toMatchObject({
        code: 1,
        asked: ["Use the other list instead? (yes/no) "],
        stdout: `${began}${words}`,
        stderr: "Nothing changed.\n",
      });
      expect(no.sent).toHaveLength(1);
      const yes = await run({ action: "accept" }, [replaced, ok(waits), signedIn], ["yes"]);
      expect(yes.sent[1]?.body).toEqual({ kind: "answer-replaced", mine: true });
      expect(yes).toMatchObject({ code: 0 });
      expect(yes.asked).toHaveLength(1);
    }
  });

  it("offers to put back no list that has ended, and says how to use the other one", async () => {
    const at = new Date(2026, 11, 22, 14, 5).toISOString();
    const ended = standing({ kind: "replaced", at, kept: true, ownEnded: true });
    const words =
      "This computer was signed out of your own list, so it cannot be put back. Use the other one with `octant connect accept`.\n";
    const { stdout } = await run({ action: "status", json: false }, [ended]);
    expect(stdout).toContain(words);
    expect(stdout).not.toContain("put-back");
    const back = await run({ action: "put-back" }, [refused("list-ended", ended)]);
    expect(back).toMatchObject({ code: 1, stderr: words });
    // Taken off it, this computer goes on as one that has none.
    const waits = standing({ kind: "waiting", code: "1234 5607" });
    expect(await run({ action: "put-back" }, [refused("list-ended", waits)])).toMatchObject({
      code: 1,
      stderr: "This computer was signed out of that list, so it cannot be put back.\n",
    });
  });

  it("names no time for an earlier list that was put back", async () => {
    const replaced = standing({ kind: "replaced", kept: false });
    const { asked } = await run({ action: "accept" }, [replaced, ok(replaced)], ["no"]);
    expect(asked).toEqual([
      "An earlier list of your computers was put back. Was it you? (yes/no) ",
    ]);
    const { stdout } = await run({ action: "status", json: false }, [replaced]);
    expect(stdout).toContain("\nAn earlier list of your computers was put back.\n");
  });

  it("says how to go on when no computer is left on the list, instead of waiting for one", async () => {
    const nobody = standing({ kind: "waiting", nobody: true });
    const words =
      "No computer is on your list any more. Sign out here and sign in again, and this one starts a new list.\n";
    const { stdout } = await run({ action: "status", json: false }, [nobody]);
    expect(stdout).toContain(words);
    expect(stdout).not.toContain("connect accept");
    const waits = await run({ action: "accept" }, [nobody]);
    expect(waits).toMatchObject({ code: 1, stderr: words });
    const over = await run({ action: "start-over" }, [refused("needs-proof", nobody)], ["yes"]);
    expect(over).toMatchObject({ code: 1, stderr: words });
  });

  it("names both ways on while this computer still has its own list", async () => {
    const own = standing({ kind: "waiting", code: "1234 5607", ownList: true });
    const both =
      "Put yours back with `octant connect put-back`, or start a new list with `octant connect start-over`.\n";
    const words = `This computer still has the list it was on. ${both}`;
    const status = await run({ action: "status", json: false }, [own]);
    expect(status.stdout).toContain(words);
    const waits = await run({ action: "accept" }, [own, signedIn]);
    expect(waits.stdout.split(words)).toHaveLength(2);
    // Signing out, as one with nothing to lose is told to, would throw that list away.
    const nobody = standing({ kind: "waiting", nobody: true, ownList: true });
    const left = `No computer is on the other list any more. ${both}`;
    const read = await run({ action: "status", json: false }, [nobody]);
    expect(read.stdout).toContain(left);
    expect(read.stdout).not.toMatch(/Sign out|connect accept/);
    expect(await run({ action: "accept" }, [nobody])).toMatchObject({ code: 1, stderr: left });
  });

  it("says why the list was not changed after somebody signed in for that", async () => {
    const status = async (notDone: string) =>
      (await run({ action: "status", json: false }, [{ ...signedIn, notDone }])).stdout;
    expect(await status("unreachable")).toMatch(
      /\nYou are signed in, but your list was not changed\. \S/,
    );
    const another = await status("another-account");
    expect(another).toContain(
      "\nThat is another account than the one this computer uses, so nothing was changed. To change account, sign out here first.\n",
    );
    expect(another).not.toContain("You are signed in, but");
  });

  it("puts the person's list back, and says what proves that it is theirs", async () => {
    const putBack: ConnectCliCommand = { action: "put-back" };
    const { code, sent, stdout } = await run(putBack, [ok(signedIn)]);
    expect(sent).toEqual([{ path: CONNECT_HOST_ROUTES.command, body: { kind: "put-list-back" } }]);
    const removed = "Passkeys and linked accounts added since your list was replaced are removed.";
    expect(stdout).toContain(`${removed}\n`);
    expect(stdout).toContain("Accepted          yes");
    expect(code).toBe(0);
    // Putting one back takes the person, also when nobody is left on the other list.
    const nobody = standing({ kind: "waiting", nobody: true, ownList: true });
    for (const [action, typed, connect, why] of [
      ["put-back", [], signedIn, "A mailed code is not enough to put a list back."],
      ["put-back", [], nobody, "A mailed code is not enough to put a list back."],
      ["start-over", ["yes"], signedIn, "Another of your computers may still be signed in."],
    ] as const) {
      const proof = await run({ action }, [refused("needs-proof", connect)], typed);
      expect(proof).toMatchObject({
        code: 1,
        stderr: `${why} Run \`connect code ${EMAIL}\` where Octant Connect runs. Sign in here again with \`octant connect sign-in ${ADDRESS}\` and type the code that was printed there, not a mailed one. Then run \`octant connect ${action}\` again.${action === "put-back" ? ` ${removed}` : ""}\n`,
      });
    }
    expect((await run(putBack, [refused("not-found", signedIn)])).stderr).toContain(
      "there is none to put back",
    );
  });

  it("is signed out when the other computer showed another code", async () => {
    const { code, sent, stderr } = await run(
      { action: "accept" },
      [{ ...signedIn, standing: { kind: "confirm", code: "1234 5607" } }, ok(signedOut)],
      ["no"],
    );
    expect(code).toBe(1);
    expect(sent.at(-1)?.body).toEqual({ kind: "confirm", code: "1234 5607", matches: false });
    expect(stderr).toContain("signed out");
  });

  it("starts over only when told so", async () => {
    const waits = { ...signedIn, standing: { kind: "waiting" } } as ConnectHostStatus;
    expect(await run({ action: "start-over" }, [], ["n"])).toMatchObject({ code: 1, sent: [] });
    const { sent } = await run({ action: "start-over" }, [ok(waits)], ["yes"]);
    expect(sent[0]?.body).toEqual({ kind: "start-over" });
  });

  it("says so when Connect was not told of the sign-out", async () => {
    const { code, sent, stdout, stderr } = await run({ action: "sign-out" }, [
      { status: "refused", kind: "unreachable", connect: signedOut },
    ]);
    expect(code).toBe(0);
    expect(sent[0]?.body).toEqual({ kind: "sign-out", confirmShares: false });
    expect(stdout).toContain("Signed out");
    expect(stderr).toContain("may still be on its list");
    const kept = await run({ action: "sign-out" }, [refused("still-accepted", signedOut)]);
    expect(kept).toMatchObject({
      code: 0,
      stderr: "Your other computers may still accept this one. Take it off on one of them.\n",
    });
  });

  it("requires explicit confirmation (or --force) before closing last-computer shares or overriding share failures on sign-out", async () => {
    expect(resolveConnectCliCommand(["sign-out"], { force: true })).toEqual({
      action: "sign-out",
      force: true,
    });

    // Non-interactive refusal on shares-last never auto-closes shares.
    const noTermLast = await run(
      { action: "sign-out" },
      [refused("shares-last", signedIn)],
      "no-terminal",
    );
    expect(noTermLast.code).toBe(1);
    expect(noTermLast.sent).toEqual([
      { path: CONNECT_HOST_ROUTES.command, body: { kind: "sign-out", confirmShares: false } },
    ]);
    expect(noTermLast.stderr).toContain("--force");

    // Interactive "no" on shares-last leaves sign-in untouched.
    const declinedLast = await run(
      { action: "sign-out" },
      [refused("shares-last", signedIn)],
      ["no"],
    );
    expect(declinedLast.code).toBe(1);
    expect(declinedLast.sent).toHaveLength(1);
    expect(declinedLast.stderr).toBe("Nothing changed.\n");

    // Interactive "yes" on shares-last retries without confirmShares: false and signs out.
    const confirmedLast = await run(
      { action: "sign-out" },
      [refused("shares-last", signedIn), ok(signedOut)],
      ["yes"],
    );
    expect(confirmedLast.code).toBe(0);
    expect(confirmedLast.sent.map((each) => each.body)).toEqual([
      { kind: "sign-out", confirmShares: false },
      { kind: "sign-out" },
    ]);

    // Never auto-retries sharesAnyway: true on shares-unchecked/shares-incomplete without user yes or --force.
    const noTermUnchecked = await run(
      { action: "sign-out" },
      [refused("shares-unchecked", signedIn)],
      "no-terminal",
    );
    expect(noTermUnchecked.code).toBe(1);
    expect(noTermUnchecked.sent).toHaveLength(1);

    const declinedUnchecked = await run(
      { action: "sign-out" },
      [refused("shares-unchecked", signedIn)],
      ["no"],
    );
    expect(declinedUnchecked.code).toBe(1);
    expect(declinedUnchecked.sent).toHaveLength(1);
    expect(declinedUnchecked.stderr).toContain("Nothing changed.");

    const declinedIncomplete = await run(
      { action: "sign-out" },
      [refused("shares-incomplete", signedIn)],
      ["no"],
    );
    expect(declinedIncomplete.code).toBe(1);
    expect(declinedIncomplete.sent).toHaveLength(1);
    expect(declinedIncomplete.stderr).toContain(
      "Still signed in. Earlier share closures or leaves already sent to Octant Connect remain in effect.",
    );
    expect(declinedIncomplete.stderr).not.toContain("Nothing changed.");

    const confirmedIncomplete = await run(
      { action: "sign-out" },
      [refused("shares-incomplete", signedIn), ok(signedOut)],
      ["yes"],
    );
    expect(confirmedIncomplete.code).toBe(0);
    expect(confirmedIncomplete.sent.map((each) => each.body)).toEqual([
      { kind: "sign-out", confirmShares: false },
      { kind: "sign-out", sharesAnyway: true },
    ]);
    expect(confirmedIncomplete.stderr).toContain("Other people may still have access");

    // --force proceeds non-interactively through both share confirmation and recovery.
    const forced = await run(
      { action: "sign-out", force: true },
      [refused("shares-incomplete", signedIn), ok(signedOut)],
      "no-terminal",
    );
    expect(forced.code).toBe(0);
    expect(forced.sent.map((each) => each.body)).toEqual([
      { kind: "sign-out" },
      { kind: "sign-out", sharesAnyway: true },
    ]);
  });

  it("names an older host that has no such routes", async () => {
    const { code, stderr } = await run({ action: "status", json: false }, []);
    expect(code).toBe(1);
    expect(stderr).toContain("Update it");
  });

  it("says so when the running Octant is another version than the command", async () => {
    // One from before the code was the person's alone to read.
    const [asks] = phoneAsks.asking;
    const { askedAt: _askedAt, ...older } = { ...asks, code: "1234 5607" };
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
