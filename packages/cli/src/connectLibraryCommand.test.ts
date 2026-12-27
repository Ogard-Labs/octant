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
    stdout: { write: (chunk) => (stdout += chunk) },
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
    expect(shown.stdout).toContain("Recovery code     yes. Made on this computer, on 22 December");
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

  it("keeps a name from another computer on its own line, without control characters", async () => {
    const named = {
      ...on,
      computers: [{ member: OTHER, name: "Studio\n\u001b[2JDone", standing: "in-step" }],
    } as unknown as ConnectLibraryHostStatus;
    const { stdout } = await run({ do: "status", json: false }, [named]);
    expect(stdout).not.toContain("\u001b");
    expect(stdout).toContain("Computer          Studio  [2JDone: in step");
  });

  it("tells what is here and asks what to send before anything goes", async () => {
    const empty = { ...on, code: { kind: "none" }, space: { bytes: 0, mostBytes: 1024 * MIB } };
    const count = ok(off, { count: { versions: 1204, bytes: 3 * MIB } });
    const all = await run(
      { do: "on" },
      [count, ok(empty as ConnectLibraryHostStatus)],
      [" Everything "],
    );
    expect(all.sent).toEqual([{ kind: "count" }, { kind: "turn-on", send: "everything" }]);
    expect(all.stdout).toContain("Already here: 1,204 versions, 3.0 MB.");
    expect(all.stdout).toContain("Make a recovery code with `octant connect library code`.");

    const stopped = await run({ do: "on" }, [count], ["yes"]);
    expect(stopped).toMatchObject({ code: 1, sent: [{ kind: "count" }] });
    expect(stopped.stderr).toContain("Nothing changed.");

    const script = await run({ do: "on" }, [], "no-terminal");
    expect(script).toMatchObject({ code: 1, sent: [] });
    const chosen = await run({ do: "on", send: "new" }, [ok(on)], "no-terminal");
    expect(chosen).toMatchObject({ code: 0, sent: [{ kind: "turn-on", send: "new" }] });
    const other = await run({ do: "on", send: "new" }, [refused("other-store", off)]);
    expect(other.code).toBe(1);
    expect(other.stderr).toContain("syncs through a folder or a bucket");
  });

  it("shows a new code once, and uses it only when its end is typed back", async () => {
    const made = ok(on, { code: "AAAA-BBBB-CCCC-DDDD" });
    const kept = await run(
      { do: "code" },
      [made, refused("code-mistyped", on), ok(on)],
      ["CCCC DDDX", "CCCC DDDD"],
    );
    expect(kept.code).toBe(0);
    expect(kept.sent).toEqual([
      { kind: "make-code" },
      { kind: "keep-code", typed: "CCCC DDDX" },
      { kind: "keep-code", typed: "CCCC DDDD" },
    ]);
    expect(kept.stdout.split("AAAA-BBBB-CCCC-DDDD")).toHaveLength(2);
    expect(kept.stdout).toContain("The code is in use.");

    const left = await run({ do: "code" }, [made], [""]);
    expect(left).toMatchObject({ code: 1, sent: [{ kind: "make-code" }] });
    expect(left.stderr).toContain("The code is not in use.");
    const late = await run({ do: "code" }, [made, refused("not-found", on)], ["CCCC DDDD"]);
    expect(late.stderr).toContain("That took too long");
    expect(await run({ do: "code" }, [], "no-terminal")).toMatchObject({ code: 1, sent: [] });
  });

  it("asks about each computer that was taken off before a code opens anything", async () => {
    const asks = ok(on, {
      asks: [
        { member: OWN, name: "Laptop", offBy: "Studio", offAt: "2026-12-22T10:00:00.000Z" },
        { member: OTHER, name: "Old Mac" },
      ],
    });
    const opened = await run({ do: "use-code" }, [asks, ok(on)], ["AAAA BBBB", "yes", "no"]);
    expect(opened.code).toBe(0);
    expect(opened.asked[1]).toContain("Did you still have Laptop after it was taken off on Studio");
    expect(opened.sent).toEqual([
      { kind: "use-code", code: "AAAA BBBB" },
      { kind: "use-code", code: "AAAA BBBB", had: [OWN] },
    ]);
    expect(opened.stdout).not.toContain("AAAA BBBB");
    expect(opened.stdout).toContain("That code is spent.");

    const stopped = await run({ do: "use-code" }, [asks], ["AAAA BBBB", "yes"]);
    expect(stopped).toMatchObject({ code: 1, sent: [{ kind: "use-code", code: "AAAA BBBB" }] });
    const unknown = await run({ do: "use-code" }, [refused("code-unknown", on)], ["AAAA"]);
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
  });

  it("goes on without a missing change only after a yes, and stops a deletion at once", async () => {
    const waits = { ...on, standing: "needs-list" } as ConnectLibraryHostStatus;
    const shown = await run({ do: "status", json: false }, [waits]);
    expect(shown.stdout).toContain("octant connect library go-on");
    expect(await run({ do: "go-on" }, [], ["no"])).toMatchObject({ code: 1, sent: [] });
    expect((await run({ do: "go-on" }, [ok(on)], ["y"])).sent).toEqual([{ kind: "go-on" }]);
    expect((await run({ do: "stop-deletion" }, [ok(on)])).sent).toEqual([
      { kind: "stop-deletion" },
    ]);
    expect((await run({ do: "off" }, [ok(off)])).sent).toEqual([{ kind: "turn-off" }]);
  });
});
