import {
  CONNECT_LIBRARY_HOST_ROUTES,
  type ConnectLibraryHostStatus,
} from "@octant/contracts/connect-library-host";
import { describe, expect, it } from "vitest";
import {
  resolveConnectCliCommand,
  runConnectCliCommand,
  type ConnectCliCommand,
} from "./connectCommand";
import type { ConnectLibraryCliCommand } from "./connectLibraryCommand";

const MIB = 1024 ** 2;
const OWN = "a".repeat(64);
const OTHER = "b".repeat(64);

const off = {
  standing: "off",
  offered: true,
  address: "https://octant.example.com",
  waiting: 0,
  space: { bytes: 0, mostBytes: 1024 * MIB },
  computers: [],
  code: { kind: "none" },
  earlier: 0,
} as unknown as ConnectLibraryHostStatus;
const on = {
  ...off,
  standing: "in-step",
  space: { bytes: 3 * MIB, mostBytes: 1024 * MIB },
  computers: [
    { member: OWN, own: true, name: "Build box", standing: "in-step" },
    { member: OTHER, name: "Studio", standing: "in-step" },
  ],
  code: { kind: "stands", here: true, reaches: true, at: "2026-12-22T10:00:00.000Z" },
} as unknown as ConnectLibraryHostStatus;

const LOOK = { kind: "look" };
const ok = (library: ConnectLibraryHostStatus, more: object = {}) => ({
  status: "ok",
  library,
  ...more,
});
const refused = (kind: string, library: ConnectLibraryHostStatus) => ({
  status: "refused",
  kind,
  library,
});

async function run(
  library: ConnectLibraryCliCommand,
  answers: ReadonlyArray<unknown>,
  typed: ReadonlyArray<string> | "no-terminal" = [],
  isTTY = true,
) {
  const command: ConnectCliCommand = { action: "library", library };
  const sent: unknown[] = [];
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
        expect(path).toBe(
          body === undefined
            ? CONNECT_LIBRARY_HOST_ROUTES.status
            : CONNECT_LIBRARY_HOST_ROUTES.command,
        );
        sent.push(body ?? "status");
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
    stdout: { write: (chunk) => (stdout += chunk), isTTY },
    stderr: { write: (chunk) => (stderr += chunk) },
  });
  return { asked, code, sent, stdout, stderr };
}

describe("octant connect library", () => {
  it("reads its commands, and never takes a recovery code as an argument", () => {
    const library = (positional: readonly string[], flags = {}) =>
      resolveConnectCliCommand(["library", ...positional], flags);
    expect(library([])).toEqual({ action: "library", library: { do: "status", json: false } });
    expect(library([], { json: true })).toMatchObject({ library: { json: true } });
    expect(library(["on"])).toEqual({ action: "library", library: { do: "on" } });
    expect(library(["on"], { send: "new" })).toMatchObject({ library: { send: "new" } });
    for (const target of ["off", "code", "use-code", "go-on", "delete", "stop-deletion"]) {
      expect(library([target])).toEqual({ action: "library", library: { do: target } });
      expect(library([target], { yes: true })).toBeUndefined();
    }
    expect(library(["on"], { send: "all" })).toBeUndefined();
    expect(library(["on"], { send: true })).toBeUndefined();
    expect(library(["on"], { send: "new", json: true })).toBeUndefined();
    expect(library(["use-code", "ABCD-EFGH"])).toBeUndefined();
    expect(library(["share"])).toBeUndefined();
  });

  it("says how it stands, with every computer that takes part", async () => {
    const shown = await run({ do: "status", json: false }, [on]);
    expect(shown.code).toBe(0);
    expect(shown.sent).toEqual(["status"]);
    expect(shown.stdout).toContain("Artifact sync     up to date");
    expect(shown.stdout).toContain(
      "Recovery code     in use. Made on this computer, on 22 December",
    );
    expect(shown.stdout).toContain("Space used        3.0 MB of 1.0 GB");
    expect(shown.stdout).toContain("Computer          Studio: in step");
    const json = await run({ do: "status", json: true }, [on]);
    expect(JSON.parse(json.stdout)).toEqual(on);
  });

  it("asks the service first when it never did, and says where to sign in", async () => {
    const { offered: _, ...unasked } = off;
    const looked = await run({ do: "status", json: false }, [unasked, ok(off)]);
    expect(looked.sent).toEqual(["status", { kind: "look" }]);
    expect(looked.stdout).toContain("Turn it on with `octant connect library on`.");
    const none = await run({ do: "status", json: false }, [
      unasked,
      ok({ ...off, offered: false }),
    ]);
    expect(none.stdout).toContain("This Octant Connect does not keep artifacts.");
    const { address: __, ...signedOut } = unasked;
    const out = await run({ do: "status", json: false }, [signedOut]);
    expect(out.sent).toEqual(["status"]);
    expect(out.stdout).toContain("octant connect sign-in <address>");
  });

  it("says why it cannot tell what is there, and does nothing on a guess", async () => {
    const { offered: _, space: __, ...unasked } = on;
    const kept = { ...unasked, standing: "off" } as ConnectLibraryHostStatus;
    const answers = [kept, refused("unreachable", kept)];
    const shown = await run({ do: "status", json: false }, answers);
    expect(shown.code).toBe(0);
    expect(shown.stdout).toContain("Octant Connect did not answer.");
    for (const command of [{ do: "delete" }, { do: "on" }] as const) {
      const stopped = await run(command, answers, ["yes", "yes"]);
      expect(stopped).toMatchObject({ asked: [], code: 1, sent: ["status", { kind: "look" }] });
      expect(stopped.stderr).toContain("Octant Connect did not answer.");
    }
  });

  it("does not say that there is no recovery code before that was read", async () => {
    const status = { ...on, code: { kind: "unread" } } as ConnectLibraryHostStatus;
    const { stdout } = await run({ do: "status", json: false }, [status]);
    expect(stdout).not.toContain("Recovery code");
  });

  it("keeps a name from another computer on its own line, without control characters", async () => {
    const named = {
      ...on,
      computers: [{ member: OTHER, name: "Studio\n\u001b[2JDone", standing: "in-step" }],
    } as unknown as ConnectLibraryHostStatus;
    const { stdout } = await run({ do: "status", json: false }, [named]);
    expect(stdout).not.toContain("\u001b");
    expect(stdout).toContain("Computer          Studio  [2JDone: in step");
  });

  it("writes them as escapes in JSON, which reads back as it was", async () => {
    const named = {
      ...on,
      computers: [{ member: OTHER, name: "A\u001b\u009b2J\u202eB\u2028", standing: "in-step" }],
    } as unknown as ConnectLibraryHostStatus;
    const { stdout } = await run({ do: "status", json: true }, [named]);
    expect(stdout).not.toMatch(/[\u001b\u009b\u202e\u2028]/u);
    expect(JSON.parse(stdout)).toEqual(named);
  });

  it("tells what is here and asks what to send before anything goes", async () => {
    // It has not read anything a moment after it was turned on.
    const empty = { ...on, standing: "reading", code: { kind: "unread" } };
    const count = ok(off, { count: { versions: 1204, bytes: 3 * MIB } });
    const all = await run(
      { do: "on" },
      [off, ok(off), count, ok(empty as ConnectLibraryHostStatus)],
      [" Everything "],
    );
    expect(all.sent).toEqual([
      "status",
      LOOK,
      { kind: "count" },
      { kind: "turn-on", send: "everything" },
    ]);
    expect(all.stdout).not.toContain("folder or a bucket");
    expect(all.stdout).toContain("Already here and not sent: 1,204 versions, 3.0 MB.");
    expect(all.stdout).toContain("Make a recovery code with `octant connect library code`.");

    const stopped = await run({ do: "on" }, [off, ok(off), count], ["yes"]);
    expect(stopped).toMatchObject({ code: 1, sent: ["status", LOOK, { kind: "count" }] });
    expect(stopped.stderr).toContain("Nothing changed.");

    const script = await run({ do: "on" }, [], "no-terminal");
    expect(script).toMatchObject({ code: 1, sent: [] });
    const chosen = await run({ do: "on", send: "new" }, [off, ok(off), ok(on)], "no-terminal");
    expect(chosen.code).toBe(0);
    expect(chosen.sent).toEqual(["status", LOOK, { kind: "turn-on", send: "new" }]);
    const nothing = ok(off, { count: { versions: 0, bytes: 0 } });
    const none = await run({ do: "on" }, [off, ok(off), nothing], []);
    expect(none.stdout).toContain("Nothing here is left to send.");
  });

  it("asks and takes nothing for what could not be done anyway", async () => {
    const { address: _, ...signedOut } = off;
    const joined = { ...off, otherStore: "joined" };
    const none = { ...off, offered: false };
    const cases = [
      [[signedOut], "Sign in to Octant Connect first."],
      // The sign-in ended since the service was asked last.
      [[off, refused("no-sign-in", off)], "Sign in to Octant Connect first."],
      [[joined, ok(joined as ConnectLibraryHostStatus)], "Leave that first."],
      [[none, ok(none)], "This Octant Connect does not keep artifacts."],
    ] as const;
    for (const command of [
      { do: "on" },
      { do: "on", send: "everything" },
      { do: "use-code" },
    ] as const) {
      for (const [answers, says] of cases) {
        const stopped = await run(command, answers, ["everything", "yes"]);
        const sent = ["status", LOOK].slice(0, answers.length);
        expect(stopped).toMatchObject({ asked: [], code: 1, sent, stdout: "" });
        expect(stopped.stderr).toContain(says);
      }
    }
    const codes = [
      [off, "is off on this computer."],
      [{ ...on, standing: "signed-out" }, "Sign in to Octant Connect, and accept"],
    ] as const;
    for (const [status, says] of codes) {
      const stopped = await run({ do: "code" }, [status], ["yes"]);
      expect(stopped).toMatchObject({ asked: [], code: 1, sent: ["status"], stdout: "" });
      expect(stopped.stderr).toContain(says);
    }
  });

  it("says what stops, and what does not fit, before it is turned on", async () => {
    const small = {
      ...off,
      otherStore: "in-use",
      space: { bytes: 9 * MIB, mostBytes: 10 * MIB },
    } as ConnectLibraryHostStatus;
    const count = ok(small, { count: { versions: 2, bytes: 3 * MIB } });
    const stopped = await run({ do: "on" }, [small, ok(small), count], ["everything", "no"]);
    expect(stopped).toMatchObject({ code: 1, sent: ["status", LOOK, { kind: "count" }] });
    expect(stopped.stdout).toContain("syncs through a folder or a bucket now. That stops");
    expect(stopped.stdout).toContain("There is room for 1.0 MB.");
    const went = await run({ do: "on" }, [small, ok(small), count, ok(on)], ["everything", "yes"]);
    expect(went.sent.at(-1)).toEqual({ kind: "turn-on", send: "everything" });
    // What comes from now on is not what does not fit.
    const isNew = await run({ do: "on" }, [small, ok(small), count, ok(on)], ["new"]);
    expect(isNew.sent.at(-1)).toEqual({ kind: "turn-on", send: "new" });
    expect(isNew.stdout).not.toContain("There is room");
    // A script chose beforehand, and what it stops is in its log.
    const script = await run(
      { do: "on", send: "everything" },
      [small, ok(small), count, ok(on)],
      "no-terminal",
    );
    expect(script.sent).toEqual([
      "status",
      LOOK,
      { kind: "count" },
      { kind: "turn-on", send: "everything" },
    ]);
    expect(script.stdout).toContain("syncs through a folder or a bucket now. That stops");
    expect(script.stdout).toContain("There is room for 1.0 MB.");
  });

  it("shows a new code once, and uses it only when its end is typed back", async () => {
    const none = { ...on, code: { kind: "none" } } as ConnectLibraryHostStatus;
    const made = ok(on, { code: "AAAA-BBBB-CCCC-DDDD" });
    const kept = await run(
      { do: "code" },
      [none, made, refused("code-mistyped", on), ok(on)],
      ["CCCC DDDX", "CCCC DDDD"],
    );
    expect(kept.code).toBe(0);
    expect(kept.sent).toEqual([
      "status",
      { kind: "make-code" },
      { kind: "keep-code", typed: "CCCC DDDX" },
      { kind: "keep-code", typed: "CCCC DDDD" },
    ]);
    expect(kept.stdout.split("AAAA-BBBB-CCCC-DDDD")).toHaveLength(2);
    expect(kept.stdout).toContain("The code is in use.");

    const left = await run({ do: "code" }, [none, made], [""]);
    expect(left).toMatchObject({ code: 1, sent: ["status", { kind: "make-code" }] });
    expect(left.stderr).toContain("The code is not in use.");
    const late = await run({ do: "code" }, [none, made, refused("not-found", on)], ["CCCC DDDD"]);
    expect(late.stderr).toContain("That took too long");
    expect(await run({ do: "code" }, [], "no-terminal")).toMatchObject({ code: 1, sent: [] });
    // Where the output goes into a file, so would the code.
    expect(await run({ do: "code" }, [], [], false)).toMatchObject({ code: 1, sent: [] });
  });

  it("asks before a new code takes the place of the one in use", async () => {
    const stays = await run({ do: "code" }, [on], ["no"]);
    expect(stays).toMatchObject({ code: 1, sent: ["status"] });
    expect(stays.stdout).toContain("The code you have now stops working");
    // Whether there is one is not known until the service has answered.
    const unread = { ...on, code: { kind: "unread" } } as ConnectLibraryHostStatus;
    const unsure = await run({ do: "code" }, [unread], ["no"]);
    expect(unsure).toMatchObject({ code: 1, sent: ["status"] });
    expect(unsure.stdout).toContain(
      "has not read yet whether you have a code. If you do, it stops",
    );
    const made = ok(on, { code: "AAAA-BBBB-CCCC-DDDD" });
    const kept = await run({ do: "code" }, [on, made, ok(on)], ["yes", "CCCC DDDD"]);
    expect(kept).toMatchObject({ code: 0 });
    expect(kept.sent.at(-1)).toEqual({ kind: "keep-code", typed: "CCCC DDDD" });
  });

  it("asks about each computer that was taken off before a code opens anything", async () => {
    const asks = ok(on, {
      asks: [
        { member: OWN, name: "Laptop", offBy: "Studio", offAt: "2026-12-22T10:00:00.000Z" },
        { member: OTHER, name: "Old Mac" },
      ],
    });
    const other = { ...off, otherStore: "in-use" } as ConnectLibraryHostStatus;
    const opened = await run(
      { do: "use-code" },
      [other, ok(other), asks, ok(on)],
      ["AAAA BBBB", "yes", "no"],
    );
    expect(opened.stdout).toContain("syncs through a folder or a bucket now. That stops");
    expect(opened.code).toBe(0);
    expect(opened.asked[1]).toContain("Did you still have Laptop after it was taken off on Studio");
    expect(opened.sent).toEqual([
      "status",
      LOOK,
      { kind: "use-code", code: "AAAA BBBB" },
      { kind: "use-code", code: "AAAA BBBB", had: [OWN] },
    ]);
    expect(opened.stdout).not.toContain("AAAA BBBB");
    expect(opened.stdout).toContain("That code is spent.");

    const stopped = await run({ do: "use-code" }, [off, ok(off), asks], ["AAAA BBBB", "yes"]);
    expect(stopped).toMatchObject({
      code: 1,
      sent: ["status", LOOK, { kind: "use-code", code: "AAAA BBBB" }],
    });
    const unknown = await run(
      { do: "use-code" },
      [off, ok(off), refused("code-unknown", on)],
      ["AAAA"],
    );
    expect(unknown.stderr).toContain("Nothing on Octant Connect opens with that code.");
  });

  it("deletes at once what is its own, and orders the rest for later", async () => {
    const own = await run({ do: "delete" }, [on, ok(off)], ["yes"]);
    expect(own.sent).toEqual(["status", { kind: "delete-everything" }]);
    expect(own.stdout).toContain("The artifacts on your computers stay as they are.");

    const older = { ...off, earlier: 2, space: { bytes: MIB, mostBytes: 1024 * MIB } };
    const goes = {
      ...older,
      goesAt: "2026-12-29T10:00:00.000Z",
    } as unknown as ConnectLibraryHostStatus;
    const ordered = await run({ do: "delete" }, [older, ok(goes)], ["yes"]);
    expect(ordered.sent).toEqual(["status", { kind: "order-deletion" }]);
    expect(ordered.stdout).toContain("deleted in seven days");
    expect(ordered.stdout).toContain("octant connect library stop-deletion");

    const kept = await run({ do: "delete" }, [on], ["no"]);
    expect(kept).toMatchObject({ code: 1, sent: ["status"] });
    const nothing = await run({ do: "delete" }, [off], ["yes"]);
    expect(nothing).toMatchObject({ asked: [], code: 1, sent: ["status"] });
    expect(await run({ do: "delete" }, [on], "no-terminal")).toMatchObject({ code: 1, sent: [] });
    // What is there is not known, so it does not say that there is nothing.
    const { space: _, ...unread } = { ...on, standing: "trouble", problem: "unreachable" };
    const unsure = await run({ do: "delete" }, [unread], ["yes"]);
    expect(unsure).toMatchObject({ asked: [], code: 1, sent: ["status"] });
    expect(unsure.stderr).toContain("Octant Connect did not answer.");
    expect(unsure.stderr).not.toContain("nothing");
  });

  it("goes on without a missing change only after a yes, and stops a deletion at once", async () => {
    const waits = { ...on, standing: "needs-list" } as ConnectLibraryHostStatus;
    const shown = await run({ do: "status", json: false }, [waits]);
    expect(shown.stdout).toContain("octant connect library go-on");
    expect(await run({ do: "go-on" }, [waits], ["no"])).toMatchObject({
      code: 1,
      sent: ["status"],
    });
    const went = await run({ do: "go-on" }, [waits, ok(on)], ["y"]);
    expect(went.sent).toEqual(["status", { kind: "go-on" }]);
    // Going on would set aside a change that nothing here waits for.
    const nothing = await run({ do: "go-on" }, [on], ["y"]);
    expect(nothing).toMatchObject({ asked: [], code: 1, sent: ["status"] });
    expect(nothing.stderr).toContain("No change to your list of computers is missing here.");
    // There may be one, behind what stands in the way first.
    const first = {
      ...on,
      standing: "needs-digits",
      computers: [{ member: OTHER, name: "Studio", standing: "needs-digits" }],
    } as unknown as ConnectLibraryHostStatus;
    const behind = await run({ do: "go-on" }, [first], ["y"]);
    expect(behind).toMatchObject({ asked: [], code: 1, sent: ["status"] });
    expect(behind.stderr).toContain("This computer and Studio never matched eight digits");
    expect(behind.stderr).not.toContain("is missing");
    expect((await run({ do: "stop-deletion" }, [ok(on)])).sent).toEqual([
      { kind: "stop-deletion" },
    ]);
    expect((await run({ do: "off" }, [ok(off)])).sent).toEqual([{ kind: "turn-off" }]);
  });

  const LAUNCH = "1a2b3c4d-0000-4000-8000-000000000001";
  const NOTES = "9f8e7d6c-0000-4000-8000-000000000002";
  const low = {
    ...on,
    space: { bytes: 82 * MIB, mostBytes: 100 * MIB, level: "low" },
  } as unknown as ConnectLibraryHostStatus;
  const room = {
    artifacts: [
      { canvasId: LAUNCH, title: "Launch review", versions: 3, bytes: Math.round(14.2 * MIB) },
      { canvasId: NOTES, title: "Notes\n\u001b[2J", versions: 1, bytes: 4096 },
    ].map((each) => ({ ...each, mark: `of ${each.title}` })),
    ownBytes: 24 * 1024,
    goingBytes: 0,
    shutBytes: 0,
  };

  it("lists what takes room, and says from when on little is left", async () => {
    const shown = await run({ do: "status", json: false }, [low]);
    expect(shown.stdout).toContain("Space used        82.0 MB of 100.0 MB, nearly full");
    expect(shown.stdout).toContain("18.0 MB is left for your artifacts.");
    expect(shown.stdout).toContain("See what takes it with `octant connect library room`.");

    const listed = await run({ do: "room", json: false }, [ok(low, { room })]);
    expect(listed).toMatchObject({ code: 0, sent: [{ kind: "list-room" }] });
    expect(listed.stdout.split("\n").slice(3, 8)).toEqual([
      "14.2 MB  3 versions  1a2b3c4d  Launch review",
      "   4 KB   1 version  9f8e7d6c  Notes  [2J",
      "  24 KB              Keys, and notes about what was deleted",
      "",
      "Delete one there with `octant connect library delete-artifact <id>`.",
    ]);
    const json = await run({ do: "room", json: true }, [ok(low, { room })]);
    expect(json.stdout).not.toContain("\u001b");
    const artifacts = room.artifacts.map(({ mark: _, ...artifact }) => artifact);
    expect(JSON.parse(json.stdout)).toEqual({ space: low.space, ...room, artifacts });
  });

  it("shows as much of each id as tells them apart", async () => {
    const [launch, notes] = room.artifacts;
    const alike = { ...notes, canvasId: `1a2b3c4d-1${NOTES.slice(10)}` };
    const answer = ok(low, { room: { ...room, artifacts: [launch, alike] } });
    const { stdout } = await run({ do: "room", json: false }, [answer]);
    expect(stdout).toContain("  1a2b3c4d-0  Launch review");
    expect(stdout).toContain("  1a2b3c4d-1  Notes");
    const both = await run({ do: "delete-artifact", id: "1a2b3c4d" }, [answer], ["yes"]);
    expect(both).toMatchObject({ asked: [], code: 1, sent: [{ kind: "list-room" }] });
    expect(both.stderr).toContain("More than one artifact");
  });

  it("deletes one artifact after a yes, and never all of them for want of one", async () => {
    const library = (positional: readonly string[], flags = {}) =>
      resolveConnectCliCommand(["library", ...positional], flags);
    expect(library(["delete-artifact", "1A2B3C4D"])).toEqual({
      action: "library",
      library: { do: "delete-artifact", id: "1a2b3c4d" },
    });
    for (const given of [[], [""], ["1a2b"], ["Launch"], [LAUNCH, NOTES], ["--all"]]) {
      expect(library(["delete-artifact", ...given])).toBeUndefined();
    }
    expect(library(["delete-artifact", LAUNCH], { yes: true })).toBeUndefined();
    expect(library(["delete", LAUNCH])).toBeUndefined();
    expect(library(["room"], { json: true })).toMatchObject({
      library: { do: "room", json: true },
    });
    expect(library(["room", LAUNCH])).toBeUndefined();

    const command = { do: "delete-artifact", id: "1a2b3c4d" } as const;
    const listed = ok(low, { room });
    const gone = await run(command, [listed, ok(on, { deletion: "done" })], ["yes"]);
    expect(gone.sent).toEqual([
      { kind: "list-room" },
      { kind: "delete-artifact", canvasId: LAUNCH, mark: "of Launch review" },
    ]);
    expect(gone.asked).toEqual(["Delete “Launch review” from Octant Connect? (yes/no) "]);
    expect(gone.stdout).toContain("All 3 versions there go");
    expect(gone.stdout).toContain("“Launch review” is deleted from Octant Connect.");
    const waits = await run(command, [listed, ok(on, { deletion: "waits" })], ["yes"]);
    expect(waits.stdout).toContain("as soon as Octant Connect answers");

    expect(await run(command, [listed], ["no"])).toMatchObject({
      code: 1,
      sent: [{ kind: "list-room" }],
    });
    expect(await run(command, [listed], "no-terminal")).toMatchObject({ code: 1, sent: [] });
    const unknown = await run({ ...command, id: "ffffffff" }, [listed], ["yes"]);
    expect(unknown).toMatchObject({ asked: [], code: 1, sent: [{ kind: "list-room" }] });
    expect(unknown.stderr).toContain("octant connect library room");
    const kept = await run(command, [listed, refused("library-needs-keys", low)], ["yes"]);
    expect(kept.stderr).toContain("cannot read all that the others sent yet");
    const other = await run(command, [listed, refused("library-artifact-changed", low)], ["yes"]);
    expect(other.stderr).toContain("It changed on Octant Connect after the list was read.");
    const isOff = await run(command, [refused("library-off", off)], ["yes"]);
    expect(isOff).toMatchObject({ asked: [], code: 1 });
  });
});
