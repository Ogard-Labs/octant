import { beforeEach, describe, expect, it, vi } from "vitest";
import { createAgentTerminal } from "../checkout/agentTerminal";
import {
  createWorkTerminalTools,
  watchWorkTerminalsLeftBehind,
  workTerminalCeilingHolds,
  type WorkTerminalCeiling,
  type WorkTerminalStart,
} from "./workAgentTerminal";

const start = (folder: string, overrides: Partial<WorkTerminalStart> = {}): WorkTerminalStart => ({
  folder,
  strict: false,
  executionPolicy: "auto-accept-edits",
  current: () => true,
  ...overrides,
});

const FOLDER_THREAD = "33333333-3333-4333-8333-333333333333";
const call = (body: unknown) => ({ name: "octant_terminal", inputJson: JSON.stringify(body) });

function terminals() {
  let running = false;
  let marker = "";
  // What the host keeps with the terminal: the shell it launched, and a run's command.
  let launchedShell: string | undefined;
  let pending: string | undefined;
  const snapshot = () => ({
    terminalId: "t",
    status: running ? ("running" as const) : ("interrupted" as const),
    canRerun: true,
    transcript: {
      // ConPTY can print the next prompt without a newline after the frame.
      chunks: [
        marker === ""
          ? ""
          : launchedShell?.toLowerCase().endsWith("powershell.exe") === true
            ? `okoctant=${marker};exit=0;end`
            : `ok\u001b]777;octant=${marker};exit=0\u0007octant=${marker};exit=0\r\n`,
      ],
      byteLength: 2,
      truncated: false,
      characters: 2,
    },
  });
  return {
    launch: vi.fn(async (request: Record<string, unknown>) => {
      running = true;
      launchedShell = typeof request["shell"] === "string" ? request["shell"] : undefined;
      pending = undefined;
      return snapshot();
    }),
    agentCommand: vi.fn(() => ({
      ...(launchedShell === undefined ? {} : { shell: launchedShell }),
      ...(pending === undefined ? {} : { pending }),
    })),
    noteAgentCommand: vi.fn((_id: string, next: string | undefined) => {
      pending = next;
    }),
    noteAgentInterrupt: vi.fn(),
    attach: vi.fn(() => {
      if (!running) throw new Error("No terminal.");
      return snapshot();
    }),
    write: vi.fn((_id: string, data: string) => {
      const encoded = /FromBase64String\('([A-Za-z0-9+/=]+)'\)/.exec(data)?.[1];
      const command =
        encoded === undefined ? data : Buffer.from(encoded, "base64").toString("utf8");
      marker = /octant=(oo\w+)/.exec(command)?.[1] ?? "";
    }),
    terminate: vi.fn(async () => {
      running = false;
      return snapshot();
    }),
  };
}

const folder = { current: "/work/folder" };
const started: { current: WorkTerminalStart | undefined } = { current: undefined };
const shell = { current: "/bin/zsh" };
const ceiling: { current: WorkTerminalCeiling } = {
  current: { strict: false, executionPolicy: "full-access" },
};

function tools(
  overrides: {
    readonly posture?: "plan" | "approval-gated" | "auto-accept-edits" | "full-access";
    readonly ask?: (command: string) => Promise<"approved" | "denied">;
    readonly service?: ReturnType<typeof terminals>;
    readonly end?: () => Promise<void>;
  } = {},
) {
  const service = overrides.service ?? terminals();
  let posture = overrides.posture ?? "approval-gated";
  const set = createWorkTerminalTools({
    threadId: FOLDER_THREAD,
    projectId: "77777777-7777-4777-8777-777777777777",
    terminals: service as never,
    posture: () => posture,
    ceiling: () => ceiling.current,
    current: () => true,
    ...(overrides.ask === undefined ? {} : { ask: overrides.ask }),
    protections: async () => ({ launch: {}, end: overrides.end ?? (async () => undefined) }),
    platform: "darwin",
    strict: () => true,
    shell: () => shell.current,
    recordExternalContentIngestion: () => ({ kind: "ignored", reason: "not-tainting" }) as never,
    uuid: () => crypto.randomUUID(),
    folder: async () => folder.current,
    startedIn: {
      get: () => started.current,
      set: (value: WorkTerminalStart | undefined) => {
        started.current = value;
      },
    },
  });
  return {
    set,
    service,
    setPosture: (next: typeof posture) => {
      posture = next;
    },
  };
}

describe("a folder thread's terminal", () => {
  beforeEach(() => {
    folder.current = "/work/folder";
    started.current = undefined;
    shell.current = "/bin/zsh";
    ceiling.current = { strict: false, executionPolicy: "full-access" };
  });

  it("asks before each command below Full access, and runs it in the thread's folder at its level", async () => {
    const ask = vi.fn(async (_command: string) => "approved" as const);
    const { set, service } = tools({ ask });
    const run = call({ operation: "run", command: "npm run dev" });
    expect((await set.execute(run)).isError).toBe(false);
    expect(ask.mock.calls[0]?.[0]).toBe("npm run dev");
    expect(service.launch.mock.calls[0]?.[0]).toMatchObject({
      cwd: "/work/folder",
      executionPolicy: "approval-gated",
      credentialReferences: [],
    });
    await set.execute(run);
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it("starts nothing the person declined, or where nobody can be asked", async () => {
    const declined = tools({ ask: async () => "denied" });
    expect(
      await declined.set.execute(call({ operation: "run", command: "rm -rf build" })),
    ).toMatchObject({ isError: true, result: { error: "terminal-approval-denied" } });
    expect(declined.service.launch).not.toHaveBeenCalled();
    const nobody = tools();
    expect(await nobody.set.execute(call({ operation: "run", command: "ls" }))).toMatchObject({
      isError: true,
      result: { error: "terminal-approval-required" },
    });
    expect(nobody.service.launch).not.toHaveBeenCalled();
  });

  it("is refused in Plan, and runs at Full access without asking", async () => {
    const ask = vi.fn(async () => "approved" as const);
    const planned = tools({ posture: "plan", ask });
    expect(await planned.set.execute(call({ operation: "run", command: "ls" }))).toMatchObject({
      isError: true,
      result: { error: "plan-mode-read-only" },
    });
    const full = tools({ posture: "full-access", ask });
    expect((await full.set.execute(call({ operation: "run", command: "ls" }))).isError).toBe(false);
    expect(ask).not.toHaveBeenCalled();
    expect(planned.service.launch).not.toHaveBeenCalled();
  });

  it("is one shell for the thread across its turns", async () => {
    const service = terminals();
    const first = tools({ posture: "full-access", service });
    await first.set.execute(call({ operation: "run", command: "npm run dev" }));
    const next = tools({ posture: "full-access", service });
    expect((await next.set.execute(call({ operation: "read" }))).result).toMatchObject({
      status: "running",
    });
    expect(service.launch).toHaveBeenCalledTimes(1);
    await next.set.execute(call({ operation: "stop" }));
    expect(service.terminate).toHaveBeenCalledTimes(1);
  });

  it("ends a shell started in a folder the thread no longer works in", async () => {
    const service = terminals();
    const first = tools({ posture: "full-access", service });
    await first.set.execute(call({ operation: "run", command: "npm run dev" }));
    folder.current = "/work/folder/docs";
    const next = tools({ posture: "full-access", service });
    expect(await next.set.execute(call({ operation: "write", command: "rm x" }))).toMatchObject({
      isError: true,
      result: { error: "terminal-folder-changed" },
    });
    expect(service.terminate).toHaveBeenCalledTimes(1);
    expect(service.write).not.toHaveBeenCalledWith(expect.anything(), "rm x");
    await next.set.execute(call({ operation: "run", command: "ls" }));
    expect(service.launch.mock.calls[1]?.[0]).toMatchObject({ cwd: "/work/folder/docs" });
  });

  it("starts nothing when the thread is archived while its sandbox is prepared", async () => {
    const service = terminals();
    let active = true;
    const set = createWorkTerminalTools({
      threadId: FOLDER_THREAD,
      projectId: "77777777-7777-4777-8777-777777777777",
      terminals: service as never,
      folder: async () => "/work/folder",
      posture: () => "full-access",
      ceiling: () => ({ strict: false, executionPolicy: "full-access" }),
      current: () => active,
      protections: async () => {
        active = false;
        return { launch: {}, end: async () => undefined };
      },
      platform: "darwin",
      strict: () => true,
      shell: () => "/bin/zsh",
      recordExternalContentIngestion: () => ({ kind: "ignored", reason: "not-tainting" }) as never,
      uuid: () => crypto.randomUUID(),
      startedIn: { get: () => undefined, set: () => undefined },
    });
    await set.execute(call({ operation: "run", command: "ls" }));
    const admit = service.launch.mock.calls[0]?.[0]["admit"];
    expect(typeof admit === "function" && admit()).toBe(false);
  });

  it("releases the sandbox it prepared when the shell cannot start, so a later start is not refused", async () => {
    const service = terminals();
    service.launch.mockRejectedValueOnce(new Error("The shell could not be spawned."));
    const end = vi.fn(async () => undefined);
    const { set } = tools({ posture: "full-access", service, end });
    expect(await set.execute(call({ operation: "run", command: "ls" }))).toMatchObject({
      isError: true,
      result: { error: "terminal-unavailable" },
    });
    expect(end).toHaveBeenCalledTimes(1);
  });

  it("ends a shell as soon as its thread is archived or moves to another folder, and keeps one still in place", async () => {
    const started = new Map<string, WorkTerminalStart>([
      ["archived", start("/work/a")],
      ["moved", start("/work/b")],
      ["kept", start("/work/c")],
    ]);
    // The projection the sweep reads, still as it was when the journal tells its listeners.
    const now = new Map<string, string | undefined>([
      ["archived", "/work/a"],
      ["moved", "/work/b"],
      ["kept", "/work/c"],
    ]);
    const listeners: Array<(append: { readonly events: ReadonlyArray<never> }) => void> = [];
    const terminate = vi.fn(async (_threadId: string) => undefined);
    watchWorkTerminalsLeftBehind({
      subscribeCommitted: (listener) => {
        listeners.push(listener as never);
        return () => undefined;
      },
      started,
      folderNow: async (threadId) => now.get(threadId),
      ceilingNow: () => ({ strict: false, executionPolicy: "auto-accept-edits" }),
      terminate,
      onError: (error) => {
        throw error;
      },
    });
    // A service appends, the journal tells its listeners, and only then does
    // the service apply the change to its projection.
    for (const listener of listeners)
      listener({
        events: [{ aggregateType: "thread.folder", eventName: "thread.updated@1" } as never],
      });
    now.set("archived", undefined);
    now.set("moved", "/work/b/docs");
    await vi.waitFor(() => expect(terminate).toHaveBeenCalledTimes(2));
    expect(terminate.mock.calls.map(([threadId]) => threadId).sort()).toEqual([
      "archived",
      "moved",
    ]);
    expect([...started.keys()]).toEqual(["kept"]);
  });

  it("types the completion line for the shell the terminal started in, not the one Settings names now", async () => {
    const service = terminals();
    await tools({ posture: "full-access", service }).set.execute(
      call({ operation: "run", command: "npm run dev" }),
    );
    shell.current = "C:\\Windows\\System32\\cmd.exe";
    await tools({ posture: "full-access", service }).set.execute(
      call({ operation: "run", command: "ls" }),
    );
    const typed = service.write.mock.calls.map(([, data]) => data).at(-1);
    expect(typed).toContain("printf");
    expect(typed).not.toContain("%ERRORLEVEL%");
  });

  it("hands the approval the whole command and nothing beside it", async () => {
    const ask = vi.fn(async (_command: string) => "approved" as const);
    const command = "x".repeat(8_192);
    await tools({ ask }).set.execute(call({ operation: "run", command }));
    expect(ask.mock.calls[0]?.[0]).toBe(command);
  });

  it.each([
    ["an answer, without the Return that sends it", "y\r", "y"],
    ["Return", "\r", "Press Return"],
    ["a line break", "\n", "Press Return"],
    [
      "the keys a list is chosen with",
      "\u001b[B\u001b[B\r",
      "Press Down arrow, Down arrow, Return",
    ],
    [
      "the same keys as some programs ask for them",
      "\u001bOA\u001bOB",
      "Press Up arrow, Down arrow",
    ],
    ["Ctrl-C", "\u0003", "Press Ctrl-C"],
    ["keys that JavaScript counts as space", "\f\u000b", "Press Ctrl-L, Ctrl-K"],
    ["Space and Backspace", " \u007f", "Press Space, Backspace"],
    ["a Tab that completes a name", "rm -rf bui\t\r", "rm -rf bui[Tab]"],
    ["Returns that answer the next questions too", "y\r\r", "y[Return][Return]"],
    ["keys before the text", "\r\u0003rm -rf x\r", "[Return][Ctrl-C]rm -rf x"],
    ["a Space that ticks a choice after the text", "my-app\r \r", "my-app[Return][Space]"],
    ["a Space and a Return before the text", " \ry\r", "[Space][Return]y"],
    ["a command kept out of the shell's history", " npm test\r", "[Space]npm test"],
    ["several lines", "cd app\rnpm test\r", "cd app\nnpm test"],
    ["a mark among text, written out", "ls\u202etxt", "ls\\u202etxt"],
    ["nothing a person could see", "\u00a0\u200b", "\\u00a0\\u200b"],
  ])("asks about input a person can read: %s", async (_name, command, shown) => {
    const ask = vi.fn(async (_command: string) => "approved" as const);
    const { set, service } = tools({ ask });
    await set.execute(call({ operation: "run", command: "npm create vite" }));
    await set.execute(call({ operation: "write", command }));
    expect(ask.mock.calls.at(-1)?.[0]).toBe(shown);
    expect(service.write.mock.calls.at(-1)?.[1]).toBe(command);
  });

  it.each([
    ["run", "  \n"],
    ["write", ""],
  ])("refuses a %s of nothing, rather than ask about it", async (operation, command) => {
    const ask = vi.fn(async (_command: string) => "approved" as const);
    const { set, service } = tools({ ask });
    expect(await set.execute(call({ operation, command }))).toMatchObject({
      isError: true,
      result: { error: "terminal-command-required" },
    });
    expect(ask).not.toHaveBeenCalled();
    expect(service.launch).not.toHaveBeenCalled();
  });

  it("is confined at the thread's level below Full access outside Strict, and runs natively only at Full access", async () => {
    const launched = async (posture: "approval-gated" | "auto-accept-edits" | "full-access") => {
      const service = terminals();
      const set = createWorkTerminalTools({
        threadId: FOLDER_THREAD,
        projectId: "77777777-7777-4777-8777-777777777777",
        terminals: service as never,
        folder: async () => "/work/folder",
        posture: () => posture,
        ceiling: () => ({ strict: false, executionPolicy: posture }),
        current: () => true,
        ask: async () => "approved",
        // What a turn outside Strict with no chosen policy prepares.
        protections: async () => ({ launch: { strict: false }, end: async () => undefined }),
        platform: "darwin",
        strict: () => false,
        shell: () => "/bin/zsh",
        recordExternalContentIngestion: () =>
          ({ kind: "ignored", reason: "not-tainting" }) as never,
        uuid: () => crypto.randomUUID(),
        startedIn: { get: () => undefined, set: () => undefined },
      });
      await set.execute(call({ operation: "run", command: "ls" }));
      return service.launch.mock.calls[0]?.[0];
    };
    for (const posture of ["approval-gated", "auto-accept-edits"] as const) {
      const request = await launched(posture);
      expect(request).toMatchObject({ executionPolicy: posture });
      // No `strict: false`: the launch is confined, as the thread's own commands are.
      expect(request?.["strict"]).not.toBe(false);
    }
    expect(await launched("full-access")).toMatchObject({ strict: false });
  });

  it("keeps a shell only while the thread's ceiling is as wide as the one it started under", () => {
    const at = (overrides: Partial<WorkTerminalCeiling> = {}) => ({
      strict: false,
      executionPolicy: "auto-accept-edits" as const,
      ...overrides,
    });
    expect(workTerminalCeilingHolds(start("/w"), at())).toBe(true);
    // Wider than it started: it runs narrower than the thread, which is safe.
    expect(workTerminalCeilingHolds(start("/w"), at({ executionPolicy: "full-access" }))).toBe(
      true,
    );
    expect(workTerminalCeilingHolds(start("/w", { strict: true }), at())).toBe(true);
    // Narrower, Plan, Strict turned on, or a scope or policy that no longer holds: it ends.
    expect(workTerminalCeilingHolds(start("/w"), at({ executionPolicy: "approval-gated" }))).toBe(
      false,
    );
    expect(workTerminalCeilingHolds(start("/w"), at({ executionPolicy: "plan" }))).toBe(false);
    expect(workTerminalCeilingHolds(start("/w"), at({ strict: true }))).toBe(false);
    expect(workTerminalCeilingHolds(start("/w", { current: () => false }), at())).toBe(false);
  });

  it("stops a shell whose thread's level narrowed before the next call reaches it", async () => {
    const service = terminals();
    await tools({ posture: "full-access", service }).set.execute(
      call({ operation: "run", command: "npm run dev" }),
    );
    expect(started.current).toMatchObject({ executionPolicy: "full-access" });
    ceiling.current = { strict: false, executionPolicy: "approval-gated" };
    const next = tools({ posture: "approval-gated", service, ask: async () => "approved" });
    expect(await next.set.execute(call({ operation: "write", command: "x" }))).toMatchObject({
      isError: true,
      result: { error: "terminal-ceiling-changed" },
    });
    expect(service.terminate).toHaveBeenCalledTimes(1);
    expect(service.write).not.toHaveBeenCalledWith(expect.anything(), "x");
  });

  it("ends a running shell from the journal once Strict turns on, with no terminal call", async () => {
    const started = new Map<string, WorkTerminalStart>([["thread", start("/work/a")]]);
    let strict = false;
    const listeners: Array<() => void> = [];
    const terminate = vi.fn(async (_threadId: string) => undefined);
    watchWorkTerminalsLeftBehind({
      subscribeCommitted: (listener) => {
        listeners.push(() => listener({ events: [] }));
        return () => undefined;
      },
      started,
      folderNow: async () => "/work/a",
      ceilingNow: () => ({ strict, executionPolicy: "auto-accept-edits" }),
      terminate,
      onError: (error) => {
        throw error;
      },
    });
    strict = true;
    // A settings change, not a thread event, still prompts the sweep.
    for (const listener of listeners) listener();
    await vi.waitFor(() => expect(terminate).toHaveBeenCalledWith("thread"));
    expect(started.size).toBe(0);
  });

  it("on Windows below Full access outside Strict, runs unconfined and asks for every run and write", async () => {
    const service = terminals();
    const ask = vi.fn(async (_command: string) => "approved" as const);
    const set = createWorkTerminalTools({
      threadId: FOLDER_THREAD,
      projectId: "77777777-7777-4777-8777-777777777777",
      terminals: service as never,
      folder: async () => "C:\\work",
      posture: () => "approval-gated",
      ceiling: () => ({ strict: false, executionPolicy: "approval-gated" }),
      current: () => true,
      ask,
      protections: async () => ({ launch: { strict: false }, end: async () => undefined }),
      platform: "win32",
      strict: () => false,
      shell: () => "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
      recordExternalContentIngestion: () => ({ kind: "ignored", reason: "not-tainting" }) as never,
      uuid: () => crypto.randomUUID(),
      startedIn: { get: () => undefined, set: () => undefined },
    });
    await set.execute(call({ operation: "run", command: "Get-Location" }));
    await set.execute(call({ operation: "run", command: "Get-Location" }));
    await set.execute(call({ operation: "write", command: "y" }));
    // No Octant sandbox on Windows: the shell starts unconfined (maintainer decision, 2026-11-26)...
    expect(service.launch.mock.calls[0]?.[0]).toMatchObject({ strict: false });
    // ...so each command, and each input to a running program, asks first.
    expect(ask.mock.calls.map(([command]) => command)).toEqual([
      "Get-Location",
      "Get-Location",
      "y",
    ]);
  });

  it("returns an exited snapshot instead of throwing when interrupting a dead terminal", async () => {
    const service = terminals();
    service.write.mockImplementation(() => {
      throw new Error("Terminal is not running.");
    });
    service.attach.mockImplementation(() => {
      throw new Error("Terminal does not exist.");
    });
    const agent = createAgentTerminal({
      terminalId: "dead-terminal",
      terminals: service as never,
      launch: async () => ({
        shell: "/bin/sh",
        cwd: "/work",
        stateScope: "work:test",
        columns: 80,
        rows: 24,
        credentialReferences: [],
      }),
    });
    expect(agent.port.interrupt).toBeTypeOf("function");
    await expect(agent.port.interrupt?.()).resolves.toMatchObject({
      terminalId: "dead-terminal",
      status: "exited",
    });
  });
});
