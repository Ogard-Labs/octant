import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import {
  decodeProviderInstanceId,
  decodeProviderSessionId,
  type ProviderModelId,
} from "@octant/contracts";
import { Effect, Exit } from "effect";
import { describe, expect, it, vi } from "vitest";
import {
  forkPiSession,
  makePiNativeSessions,
  ohMyPiPersonSessionDirectory,
  piSessionFolderName,
  piSessionLastEntryId,
  readPiSessionHeader,
} from "./piNativeSessions";

// The copy's write is the only write to an open descriptor in this suite; a
// test makes the next one fail as a full disk would.
const failNextDescriptorWrite = { armed: false };
vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  const failing = () => {
    if (!failNextDescriptorWrite.armed) return false;
    failNextDescriptorWrite.armed = false;
    return true;
  };
  return {
    ...actual,
    writeSync: (...args: Parameters<typeof actual.writeSync>) => {
      if (failing()) throw Object.assign(new Error("ENOSPC"), { code: "ENOSPC" });
      return actual.writeSync(...args);
    },
    writeFileSync: (...args: Parameters<typeof actual.writeFileSync>) => {
      if (typeof args[0] === "number" && failing())
        throw Object.assign(new Error("ENOSPC"), { code: "ENOSPC" });
      return actual.writeFileSync(...args);
    },
  };
});

const instanceId = decodeProviderInstanceId("80000000-0000-4000-8000-000000000901");
const sessionId = decodeProviderSessionId("80000000-0000-4000-8000-000000000902");
const otherSessionId = decodeProviderSessionId("80000000-0000-4000-8000-000000000903");
const modelId = "anthropic/claude-sonnet" as ProviderModelId;
const projectRoot = "/work/project";

function piSessions() {
  const base = mkdtempSync(join(tmpdir(), "octant-pi-native-"));
  const person = join(base, "person");
  const octant = join(base, "octant");
  mkdirSync(octant);
  const write = (root: string, id: string, name: string | undefined, modified: string) => {
    const folder = join(person, piSessionFolderName(root));
    mkdirSync(folder, { recursive: true });
    const lines = [
      JSON.stringify({ type: "session", version: 3, id, timestamp: modified, cwd: root }),
      JSON.stringify({ type: "message", id: "a1", parentId: null, message: { role: "user" } }),
      ...(name === undefined
        ? []
        : [JSON.stringify({ type: "session_info", id: "a2", parentId: "a1", name })]),
    ];
    const path = join(folder, `${modified.replace(/[:.]/g, "-")}_${id}.jsonl`);
    writeFileSync(path, `${lines.join("\n")}\n`);
    return path;
  };
  return {
    person,
    octant,
    write,
    sessions: makePiNativeSessions({
      instanceId,
      octantSessionDirectory: octant,
      personSessionDirectory: person,
    }),
  };
}

describe("Oh My Pi native sessions", () => {
  it("lists a titled session, imports only its active branch and rewinds a copy without editing the original", async () => {
    const { person, octant } = piSessions();
    const root = mkdtempSync(join(tmpdir(), "octant-omp-project-"));
    const folder = join(person, "-tmp-" + basename(root));
    mkdirSync(folder, { recursive: true });
    const session = makePiNativeSessions({
      driverKind: "oh-my-pi",
      instanceId,
      octantSessionDirectory: octant,
      personSessionDirectory: person,
    });
    const title = JSON.stringify({
      type: "title",
      v: 1,
      title: "Release plan",
      updatedAt: "2026-11-01T10:00:00.000Z",
      pad: "",
    });
    const lines = [
      title,
      JSON.stringify({
        type: "session",
        version: 3,
        id: "mine",
        cwd: root,
        additionalDirectories: ["/another/project"],
      }),
      JSON.stringify({
        type: "message",
        id: "a",
        parentId: null,
        message: { role: "user", content: "Plan" },
      }),
      JSON.stringify({
        type: "message",
        id: "b",
        parentId: "a",
        message: { role: "assistant", content: "Ready" },
      }),
      JSON.stringify({
        type: "message",
        id: "c",
        parentId: "a",
        activeLeafId: "b",
        message: { role: "assistant", content: "Other branch" },
      }),
    ];
    const file = join(folder, "2026-11-01T10-00-00-000Z_mine.jsonl");
    const original = lines.join("\n") + "\n";
    writeFileSync(file, original);
    const scope = { instanceId, projectRoot: root };
    expect((await Effect.runPromise(session.list(scope))).sessions).toMatchObject([
      { nativeSessionId: "mine", title: "Release plan" },
    ]);
    if (!session.history) throw new Error("Expected to read Oh My Pi history.");
    const request = { ...scope, nativeSessionId: "mine" };
    expect(await Effect.runPromise(session.history(request))).toEqual({
      status: "read",
      messages: [
        { role: "person", text: "Plan" },
        { role: "agent", text: "Ready" },
      ],
    });
    const cursor = await Effect.runPromise(
      session.adopt({ ...request, sessionId, mode: "code", modelId }),
    );
    expect(cursor).toMatchObject({ driverKind: "oh-my-pi", value: sessionId });
    expect((await Effect.runPromise(session.list(scope))).sessions).toEqual([]);
    expect(piSessionLastEntryId(octant, String(sessionId))).toBe("c");
    expect(
      forkPiSession({
        octantSessionDirectory: octant,
        sourceSessionId: sessionId,
        sessionId: otherSessionId,
        anchor: "a",
        projectRoot: root,
      }),
    ).toBe("forked");
    const copy = readFileSync(
      join(octant, "2026-11-01T10-00-00-000Z_" + otherSessionId + ".jsonl"),
      "utf8",
    );
    expect(copy.split("\n")[0]).toEqual(title);
    expect(readPiSessionHeader(copy)).toMatchObject({ cwd: root, id: otherSessionId });
    expect(readPiSessionHeader(copy)).not.toHaveProperty("additionalDirectories");
    expect(copy.split("\n").slice(2)).toEqual([lines[2], ""]);
    expect(readFileSync(file, "utf8")).toEqual(original);
  });

  it("checks the session header against the folder even in an explicit flat directory", async () => {
    const { person, octant } = piSessions();
    mkdirSync(person);
    const file = join(person, "2026-11-01T10-00-00-000Z_mine.jsonl");
    writeFileSync(file, JSON.stringify({ type: "session", id: "mine", cwd: projectRoot }) + "\n");
    vi.stubEnv("PI_CODING_AGENT_SESSION_DIR", person);
    try {
      const session = makePiNativeSessions({
        driverKind: "oh-my-pi",
        instanceId,
        octantSessionDirectory: octant,
      });
      expect(
        (await Effect.runPromise(session.list({ instanceId, projectRoot }))).sessions,
      ).toMatchObject([{ nativeSessionId: "mine" }]);
      expect(
        (await Effect.runPromise(session.list({ instanceId, projectRoot: "/other" }))).sessions,
      ).toEqual([]);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("looks for native sessions in the chosen Oh My Pi profile", () => {
    const home = mkdtempSync(join(tmpdir(), "octant-omp-home-"));
    expect(
      ohMyPiPersonSessionDirectory({
        HOME: home,
        OMP_PROFILE: "work",
        PI_CODING_AGENT_DIR: "other",
      }),
    ).toEqual(join(home, ".omp", "profiles", "work", "agent", "sessions"));
    expect(ohMyPiPersonSessionDirectory({ HOME: home })).toEqual(
      join(home, ".omp", "agent", "sessions"),
    );
  });
});

describe("Pi native sessions", () => {
  it("offers the person's own Pi sessions in this folder, newest first and named, and none from another folder", async () => {
    const fixture = piSessions();
    fixture.write(projectRoot, "older", undefined, "2026-11-01T10:00:00.000Z");
    fixture.write(projectRoot, "newer", "Refactor auth", "2026-11-02T10:00:00.000Z");
    fixture.write("/work/other", "elsewhere", undefined, "2026-11-03T10:00:00.000Z");
    const listed = await Effect.runPromise(fixture.sessions.list({ instanceId, projectRoot }));
    expect(listed.sessions.map((session) => session.nativeSessionId).sort()).toEqual([
      "newer",
      "older",
    ]);
    expect(listed.sessions.find((session) => session.nativeSessionId === "newer")?.title).toBe(
      "Refactor auth",
    );
  });

  it("offers the sessions older than the last one listed", async () => {
    const fixture = piSessions();
    // Sessions 49 and 50 share a time, so the first page ends between two tied sessions.
    // Pi reads a session's time from its file, so each file's time is set directly.
    const ids = Array.from({ length: 60 }, (_, index) => `s${String(index).padStart(2, "0")}`);
    ids.forEach((id, index) => {
      const path = fixture.write(projectRoot, id, undefined, "2026-11-01T10:00:00.000Z");
      const seconds = 1_800_000_000 - Math.floor((index + 1) / 2);
      utimesSync(path, seconds, seconds);
    });
    const first = await Effect.runPromise(fixture.sessions.list({ instanceId, projectRoot }));
    expect(first.more).toBe(true);
    expect(first.sessions.map((session) => session.nativeSessionId)).toEqual(ids.slice(0, 50));
    const last = first.sessions.at(-1)!;
    const second = await Effect.runPromise(
      fixture.sessions.list({
        instanceId,
        projectRoot,
        before: { lastModified: last.lastModified, nativeSessionId: last.nativeSessionId },
      }),
    );
    expect(second.more).toBe(false);
    expect(second.sessions.map((session) => session.nativeSessionId)).toEqual(ids.slice(50));
  });

  it("takes up a session as a copy under the Octant session and leaves the person's file unchanged", async () => {
    const fixture = piSessions();
    const source = fixture.write(projectRoot, "mine", undefined, "2026-11-01T10:00:00.000Z");
    const before = readFileSync(source, "utf8");
    const cursor = await Effect.runPromise(
      fixture.sessions.adopt({
        instanceId,
        projectRoot,
        mode: "code",
        sessionId,
        nativeSessionId: "mine",
        modelId,
      }),
    );
    expect(cursor).toMatchObject({ driverKind: "pi", value: String(sessionId) });
    expect(cursor.binding).toMatchObject({ projectRoot, mode: "code", sessionId });
    expect(readFileSync(source, "utf8")).toBe(before);
    const [copy] = readdirSync(fixture.octant);
    expect(copy?.endsWith(`_${String(sessionId)}.jsonl`)).toBe(true);
    const [header, ...entries] = readFileSync(join(fixture.octant, copy!), "utf8").split("\n");
    expect(JSON.parse(header!)).toMatchObject({
      id: String(sessionId),
      cwd: projectRoot,
      parentSession: source,
    });
    expect(entries.join("\n")).toBe(before.split("\n").slice(1).join("\n"));
    // Held by a thread: no longer offered, and a second thread is refused it.
    expect(await Effect.runPromise(fixture.sessions.list({ instanceId, projectRoot }))).toEqual({
      sessions: [],
      more: false,
    });
    const second = await Effect.runPromiseExit(
      fixture.sessions.adopt({
        instanceId,
        projectRoot,
        mode: "code",
        sessionId: otherSessionId,
        nativeSessionId: "mine",
        modelId,
      }),
    );
    expect(Exit.isFailure(second) && JSON.stringify(second.cause)).toContain(
      "already belongs to an Octant thread",
    );
  });

  it("refuses a session kept for another folder and offers a released one again", async () => {
    const fixture = piSessions();
    fixture.write("/work/other", "foreign", undefined, "2026-11-01T10:00:00.000Z");
    fixture.write(projectRoot, "mine", undefined, "2026-11-01T10:00:00.000Z");
    const foreign = await Effect.runPromiseExit(
      fixture.sessions.adopt({
        instanceId,
        projectRoot,
        mode: "work",
        sessionId,
        nativeSessionId: "foreign",
        modelId,
      }),
    );
    expect(Exit.isFailure(foreign) && JSON.stringify(foreign.cause)).toContain(
      "not one of this folder's",
    );
    await Effect.runPromise(
      fixture.sessions.adopt({
        instanceId,
        projectRoot,
        mode: "work",
        sessionId,
        nativeSessionId: "mine",
        modelId,
      }),
    );
    await Effect.runPromise(
      fixture.sessions.release!({ instanceId, nativeSessionId: "mine", sessionId }),
    );
    expect(readdirSync(fixture.octant)).toEqual([]);
    expect(
      (await Effect.runPromise(fixture.sessions.list({ instanceId, projectRoot }))).sessions.map(
        (session) => session.nativeSessionId,
      ),
    ).toEqual(["mine"]);
  });

  it("leaves no copy behind when writing it fails, so taking the session up again succeeds", async () => {
    const fixture = piSessions();
    fixture.write(projectRoot, "mine", undefined, "2026-11-01T10:00:00.000Z");
    const adopt = () =>
      fixture.sessions.adopt({
        instanceId,
        projectRoot,
        mode: "code",
        sessionId,
        nativeSessionId: "mine",
        modelId,
      });
    failNextDescriptorWrite.armed = true;
    const failed = await Effect.runPromiseExit(adopt());
    expect(Exit.isFailure(failed)).toBe(true);
    expect(fs.readdirSync(fixture.octant)).toEqual([]);
    expect(
      (await Effect.runPromise(fixture.sessions.list({ instanceId, projectRoot }))).sessions.map(
        (session) => session.nativeSessionId,
      ),
    ).toEqual(["mine"]);
    await Effect.runPromise(adopt());
    expect(readdirSync(fixture.octant)).toHaveLength(1);
  });
});

describe("Pi native session history", () => {
  it("reads the person's messages on the session's current branch, naming tool calls and leaving out tool results", async () => {
    const fixture = piSessions();
    const folder = join(fixture.person, piSessionFolderName(projectRoot));
    mkdirSync(folder, { recursive: true });
    const lines = [
      { type: "session", version: 3, id: "branched", timestamp: "t", cwd: projectRoot },
      {
        type: "message",
        id: "a",
        parentId: null,
        message: { role: "user", content: "Fix the build" },
      },
      {
        type: "message",
        id: "b",
        parentId: "a",
        message: { role: "assistant", content: [{ type: "text", text: "Abandoned branch" }] },
      },
      {
        type: "message",
        id: "c",
        parentId: "a",
        message: {
          role: "assistant",
          content: [
            { type: "thinking", thinking: "hm" },
            { type: "text", text: "Fixed it." },
            { type: "toolCall", id: "t1", name: "bash", arguments: {} },
          ],
        },
      },
      {
        type: "message",
        id: "d",
        parentId: "c",
        message: { role: "toolResult", content: [{ type: "text", text: "ok" }] },
      },
    ];
    writeFileSync(
      join(folder, "2026-11-01T10-00-00-000Z_branched.jsonl"),
      `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`,
    );
    const history = fixture.sessions.history;
    if (history === undefined) throw new Error("Pi reads its sessions' history");
    expect(
      await Effect.runPromise(history({ instanceId, projectRoot, nativeSessionId: "branched" })),
    ).toEqual({
      status: "read",
      messages: [
        { role: "person", text: "Fix the build" },
        { role: "agent", text: "Fixed it.", tools: ["bash"] },
      ],
    });
  });
});
