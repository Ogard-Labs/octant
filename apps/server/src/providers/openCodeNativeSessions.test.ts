import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  decodeProviderInstanceId,
  decodeProviderSessionId,
  type ProviderModelId,
  type ProviderResumeCursor,
} from "@octant/contracts";
import { Effect } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import { openSqlite } from "../persistence/sqlitePort";
import {
  makeOpenCodeDriver,
  type OpenCodeClientPort,
  type OpenCodeListedSession,
} from "./openCodeDriver";
import {
  adaptOpenCodeSessionMessage,
  openCodeSessionMessages,
  readOpenCodeLocalSessionHistory,
} from "./openCodeNativeSessions";
import { makeOpenCodeProcessLive, type OpenCodeProcessStartInput } from "./openCodeProcess";
import { ProviderRuntimeRegistry } from "./providerRuntimeRegistry";

const tempDirs: string[] = [];
const fakeCliPath = fileURLToPath(new URL("./fixtures/fakeOpenCodeCli.ts", import.meta.url));

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function tempDir(prefix: string): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  tempDirs.push(dir);
  return dir;
}

const instanceId = decodeProviderInstanceId("80000000-0000-4000-8000-000000000b01");
const sessionId = decodeProviderSessionId("80000000-0000-4000-8000-000000000b02");
const otherSessionId = decodeProviderSessionId("80000000-0000-4000-8000-000000000b03");
const forkedSessionId = decodeProviderSessionId("80000000-0000-4000-8000-000000000b04");
const modelId = "anthropic/claude-sonnet" as ProviderModelId;
const projectRoot = "/work/project";

function listed(
  id: string,
  updated: number,
  extra: Partial<OpenCodeListedSession> = {},
): OpenCodeListedSession {
  return { id, directory: projectRoot, updated, ...extra };
}

/**
 * A driver over a stand-in OpenCode server: the sessions its store lists for
 * the folder, the messages each holds, and a record of each fork it made.
 */
function fixture(
  options: {
    readonly sessions?: ReadonlyArray<OpenCodeListedSession>;
    readonly messages?: Readonly<Record<string, ReadonlyArray<string>>>;
    readonly held?: Set<string>;
    readonly forks?: false;
    /** OpenCode's list went on past the pages the client read. */
    readonly incomplete?: true;
    /** A message the source's own thread adds while the fork is being made. */
    readonly appendedDuringFork?: string;
    readonly sessionMessages?: OpenCodeClientPort["sessionMessages"];
    readonly dataDirectory?: string;
  } = {},
) {
  const sessions = options.sessions ?? [];
  const messages: Record<string, ReadonlyArray<string>> = { ...options.messages };
  const deleted: string[] = [];
  const held = options.held ?? new Set<string>();
  const forks: Array<{ readonly from: string; readonly before: string | undefined }> = [];
  const starts: OpenCodeProcessStartInput[] = [];
  const roots: string[] = [];
  const client: Partial<OpenCodeClientPort> = {
    getSession: async (id) => {
      const session = sessions.find((candidate) => candidate.id === id);
      if (session === undefined) throw new Error("session not found");
      return { id: session.id, directory: session.directory };
    },
    listSessions: async () => ({ sessions, complete: options.incomplete !== true }),
    ...(options.sessionMessages === undefined ? {} : { sessionMessages: options.sessionMessages }),
    ...(options.forks === false
      ? {}
      : {
          messageAfter: async (id: string, messageId: string) => {
            const held = messages[id] ?? [];
            const index = held.indexOf(messageId);
            if (index < 0) return { status: "missing" as const };
            const next = held[index + 1];
            return next === undefined
              ? { status: "found" as const }
              : { status: "found" as const, next };
          },
          forkSession: async (id: string, before: string | undefined) => {
            forks.push({ from: id, before });
            if (options.appendedDuringFork !== undefined)
              messages[id] = [...(messages[id] ?? []), options.appendedDuringFork];
            return { id: `${id}-fork`, directory: projectRoot };
          },
          deleteSession: async (id: string) => {
            deleted.push(id);
          },
        }),
  };
  const driver = makeOpenCodeDriver({
    instanceId,
    binaryPath: "/opt/homebrew/bin/opencode",
    process: {
      start: (input) =>
        Effect.sync(() => {
          starts.push(input);
          return {
            authorization: "Basic redacted",
            pid: process.pid,
            url: new URL("http://127.0.0.1:1/"),
          };
        }),
    },
    runtimeRegistry: new ProviderRuntimeRegistry(),
    clientFactory: (_runtime, root) => {
      roots.push(root);
      return client as OpenCodeClientPort;
    },
    sessionOwnership: { held: (kind) => (kind === "opencode" ? held : new Set()) },
    ...(options.dataDirectory === undefined ? {} : { dataDirectory: options.dataDirectory }),
    idleLeaseMs: 0,
  });
  return { driver, forks, starts, roots, held, deleted };
}

function nativeSessions(driver: ReturnType<typeof fixture>["driver"]) {
  const native = driver.nativeSessions;
  if (native === undefined) throw new Error("OpenCode offers no sessions to start from");
  return native;
}

function nativeHistory(driver: ReturnType<typeof fixture>["driver"]) {
  const history = nativeSessions(driver).history;
  if (history === undefined) throw new Error("OpenCode offers no session history");
  return history;
}

const adoptInput = (nativeSessionId: string, octantSessionId = sessionId) => ({
  instanceId,
  projectRoot,
  mode: "code" as const,
  sessionId: octantSessionId,
  nativeSessionId,
  modelId,
});

const sourceCursor: ProviderResumeCursor = {
  driverKind: "opencode",
  value: "ses_source",
  binding: { instanceId, sessionId, projectRoot, mode: "code", modelId },
};

describe("OpenCode's own sessions", () => {
  it("offers the person's sessions in this folder, newest first, leaving out held ones, subagents' and another folder's", async () => {
    const { driver, roots, starts } = fixture({
      sessions: [
        listed("ses_old", 10, { title: "Older work" }),
        listed("ses_new", 30, { title: "Newest work" }),
        listed("ses_held", 40),
        listed("ses_child", 50, { parentId: "ses_new" }),
        listed("ses_elsewhere", 60, { directory: "/work/other" }),
      ],
      held: new Set(["ses_held"]),
    });
    const offered = await Effect.runPromise(
      nativeSessions(driver).list({ instanceId, projectRoot }),
    );
    expect(offered).toEqual({
      sessions: [
        { nativeSessionId: "ses_new", lastModified: 30, title: "Newest work" },
        { nativeSessionId: "ses_old", lastModified: 10, title: "Older work" },
      ],
      more: false,
    });
    // A server for the folder, outside any thread, reads the list.
    expect(roots).toEqual([projectRoot]);
    expect(starts.map((start) => start.cwd)).toEqual([projectRoot]);
  });

  it("says more sessions may follow when OpenCode's list went on past the pages read", async () => {
    const { driver } = fixture({ sessions: [listed("ses_only", 5)], incomplete: true });
    const page = await Effect.runPromise(nativeSessions(driver).list({ instanceId, projectRoot }));
    expect(page.sessions.map((session) => session.nativeSessionId)).toEqual(["ses_only"]);
    expect(page.more).toBe(true);
  });

  it("offers the sessions older than the last one listed", async () => {
    // Sessions 49 and 50 share a time, so the first page ends between two tied sessions.
    const ids = Array.from({ length: 60 }, (_, index) => `ses_${String(index).padStart(2, "0")}`);
    const { driver } = fixture({
      sessions: ids.map((id, index) => listed(id, 1000 - Math.floor((index + 1) / 2))),
    });
    const list = (before?: { lastModified: number; nativeSessionId: string }) =>
      Effect.runPromise(
        nativeSessions(driver).list({ instanceId, projectRoot, ...(before ? { before } : {}) }),
      );
    const first = await list();
    expect(first.more).toBe(true);
    expect(first.sessions.map((session) => session.nativeSessionId)).toEqual(ids.slice(0, 50));
    const last = first.sessions.at(-1)!;
    const second = await list({
      lastModified: last.lastModified,
      nativeSessionId: last.nativeSessionId,
    });
    expect(second.more).toBe(false);
    expect(second.sessions.map((session) => session.nativeSessionId)).toEqual(ids.slice(50));
  });

  it("takes up a session once: a second thread is refused until the claim is given back", async () => {
    const { driver } = fixture({ sessions: [listed("ses_person", 10)] });
    const native = nativeSessions(driver);
    const cursor = await Effect.runPromise(native.adopt(adoptInput("ses_person")));
    expect(cursor).toEqual({
      driverKind: "opencode",
      value: "ses_person",
      binding: { instanceId, sessionId, projectRoot, mode: "code", modelId },
    });
    expect(await Effect.runPromise(native.list({ instanceId, projectRoot }))).toEqual({
      sessions: [],
      more: false,
    });
    const second = await Effect.runPromise(
      Effect.result(native.adopt(adoptInput("ses_person", otherSessionId))),
    );
    expect(second).toMatchObject({
      _tag: "Failure",
      failure: { message: "That OpenCode session already belongs to an Octant thread." },
    });
    // A release naming another Octant session leaves this one's claim.
    await Effect.runPromise(
      native.release?.({ instanceId, nativeSessionId: "ses_person", sessionId: otherSessionId }) ??
        Effect.void,
    );
    expect(await Effect.runPromise(native.list({ instanceId, projectRoot }))).toEqual({
      sessions: [],
      more: false,
    });
    await Effect.runPromise(
      native.release?.({ instanceId, nativeSessionId: "ses_person", sessionId }) ?? Effect.void,
    );
    expect(
      (await Effect.runPromise(native.list({ instanceId, projectRoot }))).sessions.map(
        (session) => session.nativeSessionId,
      ),
    ).toEqual(["ses_person"]);
  });

  it("refuses a session the journal records another thread holding, one in another folder, and one OpenCode does not have", async () => {
    const { driver } = fixture({
      sessions: [listed("ses_held", 10), listed("ses_elsewhere", 20, { directory: "/work/other" })],
      held: new Set(["ses_held"]),
    });
    const native = nativeSessions(driver);
    for (const [id, message] of [
      ["ses_held", "That OpenCode session already belongs to an Octant thread."],
      ["ses_elsewhere", "That OpenCode session is not one of this folder's."],
      ["ses_missing", "That OpenCode session is not one of this folder's."],
    ] as const) {
      expect(await Effect.runPromise(Effect.result(native.adopt(adoptInput(id))))).toMatchObject({
        _tag: "Failure",
        failure: { message },
      });
    }
  });

  it("offers nothing to start from without the host's record of held sessions", () => {
    const driver = makeOpenCodeDriver({
      instanceId,
      binaryPath: "/opt/homebrew/bin/opencode",
      process: { start: () => Effect.die("not started") },
      runtimeRegistry: new ProviderRuntimeRegistry(),
    });
    expect(driver.nativeSessions).toBeUndefined();
  });

  it("forks with OpenCode's own fork through the turn's last message, or the whole session when it is the newest", async () => {
    const { driver, forks } = fixture({
      messages: { ses_source: ["msg_1", "msg_2", "msg_3", "msg_4"] },
    });
    const forkSession = driver.forkSession;
    if (forkSession === undefined) throw new Error("OpenCode offers no fork");
    const request = {
      instanceId,
      sessionId: forkedSessionId,
      source: sourceCursor,
      anchor: "msg_2",
      projectRoot,
      mode: "code" as const,
      modelId,
    };
    expect(await Effect.runPromise(forkSession(request))).toEqual({
      driverKind: "opencode",
      value: "ses_source-fork",
      binding: { instanceId, sessionId: forkedSessionId, projectRoot, mode: "code", modelId },
    });
    await Effect.runPromise(forkSession({ ...request, anchor: "msg_4" }));
    expect(forks).toEqual([
      { from: "ses_source", before: "msg_3" },
      { from: "ses_source", before: undefined },
    ]);
  });

  it("removes a whole-session fork and hands over as text when the source moved past the anchor while it was copied", async () => {
    const { driver, forks, deleted } = fixture({
      messages: { ses_source: ["msg_1", "msg_2"] },
      appendedDuringFork: "msg_3",
    });
    const forkSession = driver.forkSession;
    if (forkSession === undefined) throw new Error("OpenCode offers no fork");
    expect(
      await Effect.runPromise(
        forkSession({
          instanceId,
          sessionId: forkedSessionId,
          source: sourceCursor,
          anchor: "msg_2",
          projectRoot,
          mode: "code",
          modelId,
        }),
      ),
    ).toBeUndefined();
    expect(forks).toEqual([{ from: "ses_source", before: undefined }]);
    expect(deleted).toEqual(["ses_source-fork"]);
  });

  it("hands a fork over as text for another folder or mode, an anchor OpenCode no longer holds, or a runtime that cannot fork", async () => {
    const { driver, forks } = fixture({ messages: { ses_source: ["msg_1"] } });
    const forkSession = driver.forkSession;
    if (forkSession === undefined) throw new Error("OpenCode offers no fork");
    const request = {
      instanceId,
      sessionId: forkedSessionId,
      source: sourceCursor,
      anchor: "msg_1",
      projectRoot,
      mode: "code" as const,
      modelId,
    };
    for (const refused of [
      { ...request, projectRoot: "/work/other" },
      { ...request, mode: "work" as const },
      { ...request, anchor: "msg_gone" },
      { ...request, source: { ...sourceCursor, driverKind: "pi" as const } },
    ])
      expect(await Effect.runPromise(forkSession(refused))).toBeUndefined();
    expect(forks).toEqual([]);
    const cannotFork = fixture({ forks: false }).driver.forkSession;
    if (cannotFork === undefined) throw new Error("OpenCode offers no fork");
    expect(await Effect.runPromise(cannotFork(request))).toBeUndefined();
  });
});

describe("OpenCode native session history", () => {
  it("imports text parts and names tool parts, leaving synthetic text and reasoning out", () => {
    expect(
      openCodeSessionMessages([
        {
          role: "user",
          parts: [
            { type: "text", text: "Tidy the README" },
            { type: "text", text: "injected", synthetic: true },
          ],
        },
        {
          role: "assistant",
          parts: [
            { type: "reasoning", text: "think" },
            { type: "tool", tool: "edit", callID: "c1", state: {} },
            { type: "text", text: "Tidied." },
          ],
        },
      ]),
    ).toEqual([
      { role: "person", text: "Tidy the README" },
      { role: "agent", text: "Tidied.", tools: ["edit"] },
    ]);
  });

  it("normalizes OpenCode 2 message shapes including type, info wrapper, inline text, and tool-invocation parts", () => {
    const adapted = [
      adaptOpenCodeSessionMessage({ type: "user", text: "Check logs" }),
      adaptOpenCodeSessionMessage({
        info: { role: "assistant" },
        parts: [
          { type: "tool-invocation", toolName: "bash" },
          { type: "text", text: "Looks clean." },
        ],
      }),
      adaptOpenCodeSessionMessage({ type: "compaction", text: "ignored summary" }),
    ].flatMap((entry) => (entry === undefined ? [] : [entry]));
    expect(openCodeSessionMessages(adapted)).toEqual([
      { role: "person", text: "Check logs" },
      { role: "agent", text: "Looks clean.", tools: ["bash"] },
    ]);
  });

  it("imports prior history via client.sessionMessages and preserves omission counts", async () => {
    const { driver } = fixture({
      dataDirectory: tempDir("octant-opencode-empty-"),
      sessionMessages: async () => ({
        messages: [
          { role: "user", parts: [{ type: "text", text: "First prompt" }] },
          {
            role: "assistant",
            parts: [
              { type: "tool", tool: "read" },
              { type: "text", text: "First answer" },
            ],
          },
        ],
        omitted: 5,
      }),
    });
    const history = await Effect.runPromise(
      nativeHistory(driver)({
        instanceId,
        projectRoot,
        nativeSessionId: "ses_live",
      }),
    );
    expect(history).toEqual({
      status: "read",
      messages: [
        { role: "person", text: "First prompt" },
        { role: "agent", text: "First answer", tools: ["read"] },
      ],
      omitted: 5,
    });
  });

  it("reads prior messages read-only from OpenCode 2 SQLite storage, enforces folder ownership, and falls back honestly when absent", async () => {
    const dataDirectory = tempDir("octant-opencode-sqlite-");
    const dbPath = join(dataDirectory, "opencode.db");
    const db = openSqlite(dbPath);
    try {
      db.exec(`
        PRAGMA journal_mode = DELETE;
        CREATE TABLE session (id TEXT PRIMARY KEY, directory TEXT NOT NULL);
        CREATE TABLE session_message (
          id TEXT PRIMARY KEY,
          session_id TEXT NOT NULL,
          type TEXT NOT NULL,
          time_created INTEGER NOT NULL,
          data TEXT NOT NULL
        );
        CREATE TABLE session_part (
          id TEXT PRIMARY KEY,
          message_id TEXT NOT NULL,
          session_id TEXT NOT NULL,
          time_created INTEGER NOT NULL,
          data TEXT NOT NULL
        );
      `);
      db.prepare("INSERT INTO session (id, directory) VALUES (?, ?)").run("ses_local", projectRoot);
      db.prepare("INSERT INTO session (id, directory) VALUES (?, ?)").run(
        "ses_other_folder",
        "/work/other",
      );
      db.prepare(
        "INSERT INTO session_message (id, session_id, type, time_created, data) VALUES (?, ?, ?, ?, ?)",
      ).run("m1", "ses_local", "user", 100, JSON.stringify({ role: "user" }));
      db.prepare(
        "INSERT INTO session_part (id, message_id, session_id, time_created, data) VALUES (?, ?, ?, ?, ?)",
      ).run("p1", "m1", "ses_local", 101, JSON.stringify({ type: "text", text: "Inspect bug" }));
      db.prepare(
        "INSERT INTO session_part (id, message_id, session_id, time_created, data) VALUES (?, ?, ?, ?, ?)",
      ).run(
        "p2",
        "m1",
        "ses_local",
        102,
        JSON.stringify({ type: "text", text: "synthetic", synthetic: true }),
      );
      db.prepare(
        "INSERT INTO session_message (id, session_id, type, time_created, data) VALUES (?, ?, ?, ?, ?)",
      ).run("m2", "ses_local", "assistant", 200, JSON.stringify({ role: "assistant" }));
      db.prepare(
        "INSERT INTO session_part (id, message_id, session_id, time_created, data) VALUES (?, ?, ?, ?, ?)",
      ).run("p3", "m2", "ses_local", 201, JSON.stringify({ type: "tool", tool: "grep" }));
      db.prepare(
        "INSERT INTO session_part (id, message_id, session_id, time_created, data) VALUES (?, ?, ?, ?, ?)",
      ).run("p4", "m2", "ses_local", 202, JSON.stringify({ type: "text", text: "Found it." }));
      db.prepare(
        "INSERT INTO session_message (id, session_id, type, time_created, data) VALUES (?, ?, ?, ?, ?)",
      ).run(
        "m3",
        "ses_other_folder",
        "user",
        300,
        JSON.stringify({ role: "user", text: "Secret other project" }),
      );
    } finally {
      db.close();
    }

    const beforeStat = statSync(dbPath);
    const { driver } = fixture({ dataDirectory });
    const imported = await Effect.runPromise(
      nativeHistory(driver)({
        instanceId,
        projectRoot,
        nativeSessionId: "ses_local",
      }),
    );
    expect(imported).toEqual({
      status: "read",
      messages: [
        { role: "person", text: "Inspect bug" },
        { role: "agent", text: "Found it.", tools: ["grep"] },
      ],
    });
    // Read-only open never mutates OpenCode's database or creates WAL/SHM sidecars.
    expect(statSync(dbPath).mtimeMs).toBe(beforeStat.mtimeMs);
    expect(statSync(dbPath).size).toBe(beforeStat.size);
    expect(existsSync(`${dbPath}-wal`)).toBe(false);
    expect(existsSync(`${dbPath}-shm`)).toBe(false);

    // Another folder's session is never imported.
    const foreign = await Effect.runPromise(
      nativeHistory(driver)({
        instanceId,
        projectRoot,
        nativeSessionId: "ses_other_folder",
      }),
    );
    expect(foreign).toEqual({ status: "unsupported" });

    // Missing/unreadable store falls back cleanly to unsupported.
    expect(
      await readOpenCodeLocalSessionHistory({
        dataDirectory: join(dataDirectory, "missing"),
        projectRoot,
        sessionId: "ses_local",
      }),
    ).toBeUndefined();
  });

  it("imports parts for the newest selected messages in a SQLite session with more than 4,000 parts", async () => {
    const dataDirectory = tempDir("octant-opencode-long-sqlite-");
    const dbPath = join(dataDirectory, "opencode.db");
    const db = openSqlite(dbPath);
    try {
      db.exec(`
        CREATE TABLE session (id TEXT PRIMARY KEY, directory TEXT);
        CREATE TABLE session_message (id TEXT PRIMARY KEY, session_id TEXT, type TEXT, time_created INTEGER, data TEXT);
        CREATE TABLE session_part (id TEXT PRIMARY KEY, message_id TEXT, session_id TEXT, time_created INTEGER, data TEXT);
      `);
      db.prepare("INSERT INTO session (id, directory) VALUES (?, ?)").run("ses_long", projectRoot);
      const insertMessage = db.prepare(
        "INSERT INTO session_message (id, session_id, type, time_created, data) VALUES (?, ?, ?, ?, ?)",
      );
      const insertPart = db.prepare(
        "INSERT INTO session_part (id, message_id, session_id, time_created, data) VALUES (?, ?, ?, ?, ?)",
      );
      db.exec("BEGIN");
      for (let i = 1; i <= 4_501; i += 1) {
        const msgId = `m_${String(i).padStart(5, "0")}`;
        const role = i % 2 === 1 ? "user" : "assistant";
        insertMessage.run(msgId, "ses_long", role, i * 10, JSON.stringify({ role }));
        insertPart.run(
          `p_${String(i).padStart(5, "0")}`,
          msgId,
          "ses_long",
          i * 10 + 1,
          JSON.stringify({ type: "text", text: `turn ${i}` }),
        );
      }
      db.exec("COMMIT");
    } finally {
      db.close();
    }

    const history = await readOpenCodeLocalSessionHistory({
      dataDirectory,
      projectRoot,
      sessionId: "ses_long",
    });
    expect(history?.status).toBe("read");
    if (history?.status !== "read") throw new Error("Expected imported history.");
    expect(history.messages).toHaveLength(500);
    expect(history.messages[0]).toEqual({ role: "agent", text: "turn 4002" });
    expect(history.messages.at(-1)).toEqual({ role: "person", text: "turn 4501" });
  });

  it("reads legacy JSON storage read-only and refuses symlinked session directories", async () => {
    const dataDirectory = tempDir("octant-opencode-json-");
    const msgDir = join(dataDirectory, "storage", "message", "ses_legacy");
    const partDir = join(dataDirectory, "storage", "part", "msg_1");
    mkdirSync(msgDir, { recursive: true });
    mkdirSync(partDir, { recursive: true });
    writeFileSync(
      join(msgDir, "msg_1.json"),
      JSON.stringify({ id: "msg_1", role: "user", time: { created: 10 } }),
    );
    writeFileSync(
      join(partDir, "part_1.json"),
      JSON.stringify({ type: "text", text: "Legacy question" }),
    );
    writeFileSync(
      join(msgDir, "msg_2.json"),
      JSON.stringify({
        id: "msg_2",
        role: "assistant",
        time: { created: 20 },
        parts: [{ type: "text", text: "Legacy reply" }],
      }),
    );
    const outsideDir = tempDir("octant-opencode-outside-");
    writeFileSync(
      join(outsideDir, "msg_9.json"),
      JSON.stringify({ id: "msg_9", role: "user", text: "escaped" }),
    );
    symlinkSync(outsideDir, join(dataDirectory, "storage", "message", "ses_link"));

    expect(
      await readOpenCodeLocalSessionHistory({
        dataDirectory,
        projectRoot,
        sessionId: "ses_legacy",
      }),
    ).toEqual({
      status: "read",
      messages: [
        { role: "person", text: "Legacy question" },
        { role: "agent", text: "Legacy reply" },
      ],
    });
    expect(
      await readOpenCodeLocalSessionHistory({
        dataDirectory,
        projectRoot,
        sessionId: "ses_link",
      }),
    ).toBeUndefined();
  });

  it("imports paginated prior messages over HTTP from a real spawned fakeOpenCodeCli server", async () => {
    const root = tempDir("octant-opencode-http-history-");
    const binaryPath = join(root, "opencode-fixture");
    writeFileSync(
      binaryPath,
      `#!/bin/sh\nOCTANT_FAKE_OPENCODE_MODE=session-server exec '${fakeCliPath}' "$@"\n`,
    );
    chmodSync(binaryPath, 0o755);
    const registry = new ProviderRuntimeRegistry();
    try {
      const liveProcess = makeOpenCodeProcessLive({
        platform: "win32",
        runtimeConfigResolver: async () => undefined,
        startupTimeoutMs: 10_000,
        windowsCatalogUnconfined: () => true,
      });
      const driver = makeOpenCodeDriver({
        instanceId,
        binaryPath,
        platform: "win32",
        process: { start: (input) => liveProcess.start({ ...input, binaryPath }) },
        runtimeRegistry: registry,
        sessionOwnership: { held: () => new Set() },
        dataDirectory: tempDir("octant-opencode-http-empty-data-"),
        idleLeaseMs: 0,
      });
      const history = await Effect.runPromise(
        nativeHistory(driver)({
          instanceId,
          projectRoot: root,
          nativeSessionId: "ses_seeded",
        }),
      );
      expect(history).toEqual({
        status: "read",
        messages: [
          { role: "person", text: "Review the retry loop." },
          { role: "agent", text: "The jitter bound can underflow.", tools: ["read"] },
          { role: "person", text: "Patch it and add a test." },
          { role: "agent", text: "Patched and verified." },
        ],
      });
    } finally {
      await registry.closeAll();
    }
  });
});
