import { ProjectGithubLoginUnavailable } from "../github/projectGithubLaunch";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, win32 } from "node:path";
import {
  ActorId,
  ReplayCursor,
  decodeBindingRevisionId,
  decodeCodeCheckoutId,
  decodeCodeTerminalId,
  decodeThreadId,
  decodeLayoutNodeId,
  decodePaneId,
  decodeEventActor,
  decodeProjectTerminalCommand,
  decodeProject,
  decodeProjectId,
  decodeWindowId,
  type Project,
  type ProjectId,
  type ProjectTerminalCommand,
  type ProjectTerminalResult,
  type WindowId,
  type WindowWorkspace,
} from "@octant/contracts";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import { decodeWorkspaceTab } from "@octant/contracts/shell";
import { contextKeyForProject, defaultWindowWorkspace } from "@octant/domain";
import { windowCanAccessCheckoutProject } from "../windowCodeProjectAccess";
import { Schema } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import { requireLinuxConfinement } from "../process/linuxConfinement";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import {
  ProjectTerminalProjection,
  readRunningProjectTerminals,
} from "../persistence/projectTerminalProjection";
import { rebuildProjection } from "../persistence/projection";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite } from "../persistence/sqlitePort";
import {
  ProjectTerminalService,
  type ProjectTerminalServiceOptions,
} from "./projectTerminalService";
import { configureSandboxRestrictionsAuthority } from "../process/sandboxRuntimePolicy";
import type { SandboxPolicySelection } from "@octant/contracts/sandbox-policy";
import type { ProviderTerminalLaunch } from "../providers/providerTerminal";
import { MAX_RETAINED_ENDED_TERMINALS, TerminalService } from "./terminalService";
import { TerminalProcessPort } from "./terminalProcessPort";
import { makeProcessConfinementLive } from "../process/seatbeltProfile";
import { vi } from "vitest";
import type {
  TerminalLaunchRequest,
  TerminalOutputEmission,
  TerminalSnapshot,
} from "./terminalService";

const now = "2026-09-25T10:00:00.000Z";
const decodeReplayCursor = Schema.decodeUnknownSync(ReplayCursor);
const ids = {
  actor: "90000000-0000-4000-8000-000000000001",
  project: "90000000-0000-4000-8000-000000000002",
  otherProject: "90000000-0000-4000-8000-000000000003",
  revision: "90000000-0000-4000-8000-000000000004",
  relinked: "90000000-0000-4000-8000-000000000005",
  window: "90000000-0000-4000-8000-000000000006",
  otherWindow: "90000000-0000-4000-8000-000000000007",
  terminal: "90000000-0000-4000-8000-000000000008",
  secondTerminal: "90000000-0000-4000-8000-000000000009",
} as const;
const actor = {
  kind: "local-user",
  actorId: Schema.decodeUnknownSync(ActorId)(ids.actor),
} as const;
const projectId = decodeProjectId(ids.project);
const windowId = decodeWindowId(ids.window);
const otherWindowId = decodeWindowId(ids.otherWindow);
const terminalId = decodeCodeTerminalId(ids.terminal);
const root = "/Users/person/code/octant";

const directories: string[] = [];
afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

function project(
  overrides: {
    readonly id?: string;
    readonly type?: "code" | "work";
    readonly lifecycle?: "active" | "archived";
    readonly revisionId?: string;
    readonly codeAccessPersistence?: "current-session" | "project-default";
    readonly extraFolders?: ReadonlyArray<string>;
    readonly actions?: ReadonlyArray<{
      readonly id: string;
      readonly name: string;
      readonly command: string;
      readonly directory: string;
      readonly preparesWorktrees?: true;
    }>;
  } = {},
): Project {
  const actor = { kind: "local-user", actorId: ids.actor } as const;
  return decodeProject({
    id: overrides.id ?? ids.project,
    name: "Octant",
    lifecycle: overrides.lifecycle ?? "active",
    pinned: false,
    rank: "1/1",
    version: 1,
    createdAt: now,
    updatedAt: now,
    type: overrides.type ?? "code",
    binding: { canonicalRoot: root },
    bindingHistory: [
      {
        revisionId: overrides.revisionId ?? ids.revision,
        revision: 1,
        currentBinding: { canonicalRoot: root },
        actor,
        changedAt: now,
      },
    ],
    ...((overrides.type ?? "code") === "code"
      ? {
          codeAccessPersistence: overrides.codeAccessPersistence ?? "current-session",
          ...(overrides.extraFolders === undefined
            ? {}
            : {
                extraFolders: overrides.extraFolders.map((canonicalRoot) => ({
                  canonicalRoot,
                  addedBy: actor,
                  addedAt: now,
                })),
              }),
        }
      : {}),
    ...(overrides.actions === undefined ? {} : { actions: overrides.actions }),
  });
}

/** A shell stand-in: records what the service asked for and prints on demand. */
class FakeTerminals {
  readonly launches: TerminalLaunchRequest[] = [];
  readonly writes: string[] = [];
  readonly terminated: string[] = [];
  #output = "";
  #status: TerminalSnapshot["status"] = "running";
  #exitCode: number | undefined;
  readonly #listeners = new Set<(emission: TerminalOutputEmission) => void>();

  launch = async (request: TerminalLaunchRequest): Promise<TerminalSnapshot> => {
    this.launches.push(request);
    this.#status = "running";
    return this.#snapshot(request.terminalId);
  };
  observe(_terminalId: string, listener: (emission: TerminalOutputEmission) => void) {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }
  readSince(terminalId: string, afterCharacters: number) {
    return {
      text: this.#output.slice(afterCharacters),
      replace: false,
      characters: this.#output.length,
      snapshot: this.#snapshot(terminalId),
    };
  }
  write(_terminalId: string, data: string) {
    if (this.#status !== "running") throw new Error("Terminal is not running.");
    this.writes.push(data);
    this.#output += data;
  }
  readonly resizes: Array<readonly [number, number]> = [];
  resize(_terminalId: string, columns: number, rows: number) {
    this.resizes.push([columns, rows]);
  }
  async terminate(terminalId: string): Promise<TerminalSnapshot> {
    this.terminated.push(terminalId);
    if (this.#status === "running") this.#status = "interrupted";
    return this.#snapshot(terminalId);
  }
  exit(terminalId: string, exitCode: number) {
    this.exitWithoutEmission(exitCode);
    for (const listener of this.#listeners) {
      listener({ text: "", replace: false, characters: 0, snapshot: this.#snapshot(terminalId) });
    }
  }
  exitWithoutEmission(exitCode: number) {
    this.#status = "exited";
    this.#exitCode = exitCode;
  }
  #snapshot(terminalId: string): TerminalSnapshot {
    return {
      terminalId,
      status: this.#status,
      canRerun: this.#status !== "running",
      ...(this.#exitCode === undefined ? {} : { exitCode: this.#exitCode }),
      transcript: {
        chunks: [this.#output],
        byteLength: this.#output.length,
        truncated: false,
        characters: this.#output.length,
      },
    };
  }
}

function harness(
  options: {
    readonly projects?: Map<string, Project>;
    readonly access?: (window: string, project: string) => boolean;
    readonly root?: string | undefined;
    readonly resolveRoot?: () => Promise<string | undefined>;
    readonly suggestRepository?: ConstructorParameters<
      typeof ProjectTerminalService
    >[0]["suggestRepository"];
    readonly resolveActionFolderThread?: ConstructorParameters<
      typeof ProjectTerminalService
    >[0]["resolveActionFolderThread"];
    readonly resolveActionCheckout?: ConstructorParameters<
      typeof ProjectTerminalService
    >[0]["resolveActionCheckout"];
    readonly serverProject?: ConstructorParameters<
      typeof ProjectTerminalService
    >[0]["serverProject"];
    readonly placeServerAction?: ConstructorParameters<
      typeof ProjectTerminalService
    >[0]["placeServerAction"];
    readonly personPairedDevice?: (scope: string) => boolean;
    readonly isPersonPairedDeviceCurrent?: ConstructorParameters<
      typeof ProjectTerminalService
    >[0]["isPersonPairedDeviceCurrent"];
    readonly deviceName?: (deviceId: string) => string | undefined;
    readonly strict?: boolean | ProjectTerminalServiceOptions["strict"];
    readonly shell?: string;
    readonly launchThrows?: boolean;
    readonly providerTerminal?: ConstructorParameters<
      typeof ProjectTerminalService
    >[0]["providerTerminal"];
    readonly network?: ConstructorParameters<typeof ProjectTerminalService>[0]["network"];
  } = {},
) {
  const directory = mkdtempSync(join(tmpdir(), "octant-project-terminal-"));
  directories.push(directory);
  const connection = openSqlite(join(directory, "octant.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => now);
  const runtime = createPhase1RuntimeRegistries();
  const journal = new Journal({
    connection,
    registry: runtime.events,
    projections: runtime.projections,
    clock: () => now,
  });
  const projects = options.projects ?? new Map([[ids.project, project()]]);
  const terminals = new FakeTerminals();
  if (options.launchThrows === true) {
    terminals.launch = async (request: TerminalLaunchRequest) => {
      terminals.launches.push(request);
      throw new Error("simulated launch failure");
    };
  }
  let sequence = 0;
  const service = new ProjectTerminalService({
    terminals,
    readProject: (id) => projects.get(String(id)),
    canAccessProject: (window, id) =>
      options.access?.(String(window), String(id)) ??
      (String(window) === ids.window && String(id) === ids.project),
    resolveRoot: options.resolveRoot ?? (async () => ("root" in options ? options.root : root)),
    ...(options.resolveActionCheckout === undefined
      ? {}
      : { resolveActionCheckout: options.resolveActionCheckout }),
    ...(options.resolveActionFolderThread === undefined
      ? {}
      : { resolveActionFolderThread: options.resolveActionFolderThread }),
    suggestActions: async () => [
      { name: "Dev", command: "bun run dev", directory: ".", source: "package.json" as const },
    ],
    ...(options.suggestRepository === undefined
      ? {}
      : { suggestRepository: options.suggestRepository }),
    readRunning: () => readRunningProjectTerminals(connection),
    journal,
    actor,
    uuid: () => `91000000-0000-4000-8000-${String(++sequence).padStart(12, "0")}`,
    clock: () => now,
    ...(options.serverProject === undefined ? {} : { serverProject: options.serverProject }),
    ...(options.placeServerAction === undefined
      ? {}
      : { placeServerAction: options.placeServerAction }),
    ...(options.personPairedDevice === undefined
      ? {}
      : {
          personPairedDevice: (scope: WindowId) =>
            options.personPairedDevice?.(String(scope)) === true,
        }),
    ...(options.isPersonPairedDeviceCurrent === undefined
      ? {}
      : { isPersonPairedDeviceCurrent: options.isPersonPairedDeviceCurrent }),
    ...(options.deviceName === undefined ? {} : { deviceName: options.deviceName }),
    ...(options.strict === undefined
      ? {}
      : {
          strict:
            typeof options.strict === "function" ? options.strict : () => options.strict === true,
        }),
    ...(options.shell === undefined ? {} : { shell: () => options.shell ?? "" }),
    ...(options.providerTerminal === undefined
      ? {}
      : { providerTerminal: options.providerTerminal }),
    ...(options.network === undefined ? {} : { network: options.network }),
  });
  const events = () =>
    journal
      .replay(decodeReplayCursor({ afterSequence: 0, limit: 100 }))
      .filter((event) => event.aggregateType === "project-terminal")
      .map((event) => ({ name: event.eventName, payload: event.payload }));
  return { service, terminals, journal, connection, projects, events };
}

const start = (overrides: Partial<{ projectId: ProjectId; terminalId: string }> = {}) =>
  ({
    kind: "start",
    projectId: overrides.projectId ?? projectId,
    terminalId: decodeCodeTerminalId(overrides.terminalId ?? ids.terminal),
    columns: 100,
    rows: 30,
  }) satisfies ProjectTerminalCommand;

function refusal(result: ProjectTerminalResult) {
  return result.kind === "project-terminal-refused" ? result.reason : undefined;
}

it.runIf(process.platform === "darwin")(
  "reports a native saved command's output, exit status and journaled completion",
  async () => {
    const work = mkdtempSync(join(tmpdir(), "octant-native-action-"));
    directories.push(work);
    const actionId = "93000000-0000-4000-8000-000000000001";
    const f = harness({
      projects: new Map([
        [
          ids.project,
          project({
            actions: [
              {
                id: actionId,
                name: "Test",
                command: "printf native-action; exit 7",
                directory: ".",
              },
            ],
          }),
        ],
      ]),
    });
    const terminals = new TerminalService({
      port: new TerminalProcessPort({
        confinement: makeProcessConfinementLive(),
        receiptDirectory: join(work, "receipts"),
        shellStateDirectory: join(work, "shell-state"),
      }),
      inheritedEnvironment: { PATH: "/usr/bin:/bin", HOME: work },
      credentials: {
        resolve: async () => {
          throw new Error("no credentials");
        },
      },
    });
    const service = new ProjectTerminalService({
      terminals,
      readProject: (id) => f.projects.get(String(id)),
      canAccessProject: () => true,
      resolveRoot: async () => work,
      suggestActions: async () => [],
      readRunning: () => [],
      journal: f.journal,
      actor,
      uuid: () => crypto.randomUUID(),
      clock: () => now,
      shell: () => "/bin/sh",
    });
    try {
      expect(
        await service.execute(windowId, "local-window", {
          ...start(),
          kind: "start-action",
          actionId: actionId as never,
        }),
      ).toMatchObject({ kind: "project-terminal" });
      await vi.waitFor(async () =>
        expect(
          await service.execute(windowId, "local-window", {
            kind: "attach",
            projectId,
            terminalId,
          }),
        ).toMatchObject({
          kind: "project-terminal",
          terminal: { state: "exited", exitCode: 7 },
          output: { text: expect.stringContaining("native-action") },
        }),
      );
      await vi.waitFor(() =>
        expect(f.events().at(-1)).toMatchObject({ payload: { reason: "exited", exitCode: 7 } }),
      );
    } finally {
      await terminals.closeAll();
      f.connection.close();
    }
  },
);

it("allows a Plan checkout preview but refuses to start its saved command", async () => {
  const actionId = "93000000-0000-4000-8000-000000000001";
  const f = harness({
    projects: new Map([
      [
        ids.project,
        project({
          actions: [{ id: actionId, name: "Test", command: "printf ready", directory: "." }],
        }),
      ],
    ]),
    resolveActionCheckout: async () => ({
      root: "/worktrees/child",
      executionPolicy: "plan",
      current: () => true,
    }),
  });
  const thread = {
    threadId: "94000000-0000-4000-8000-000000000001",
    checkoutId: "94000000-0000-4000-8000-000000000002",
  } as const;
  try {
    expect(
      (
        await f.service.execute(windowId, "local-window", {
          kind: "preview-action",
          projectId,
          actionId: actionId as never,
          thread: thread as never,
        })
      ).kind,
    ).toBe("project-action-preview");
    expect(
      await f.service.execute(windowId, "local-window", {
        ...start(),
        kind: "start-action",
        actionId: actionId as never,
        thread: thread as never,
      }),
    ).toMatchObject({ kind: "project-terminal-refused" });
    expect(f.terminals.launches).toEqual([]);
    expect(f.events()).toEqual([]);
  } finally {
    f.connection.close();
  }
});

it.each([undefined, "/approved/shared/subfolder"])(
  "keeps a child action in its selected folder %s and stops it when authority is revoked",
  async (workingRoot) => {
    const actionId = "93000000-0000-4000-8000-000000000001";
    let current = true;
    const f = harness({
      projects: new Map([
        [
          ids.project,
          project({
            actions: [{ id: actionId, name: "Test", command: "printf ready", directory: "." }],
          }),
        ],
      ]),
      resolveActionCheckout: async () => ({
        root: "/worktrees/child",
        ...(workingRoot === undefined ? {} : { workingRoot }),
        branch: "feature/child",
        executionPolicy: "approval-gated",
        current: () => current,
        active: () => current,
      }),
    });
    const thread = {
      threadId: "94000000-0000-4000-8000-000000000001",
      checkoutId: "94000000-0000-4000-8000-000000000002",
    } as const;
    try {
      expect(
        await f.service.execute(windowId, "local-window", {
          kind: "preview-action",
          projectId,
          actionId: actionId as never,
          thread: thread as never,
        }),
      ).toMatchObject({
        kind: "project-action-preview",
        action: {
          folder: workingRoot ?? "/worktrees/child",
          ...(workingRoot === undefined ? { branch: "feature/child" } : {}),
        },
      });
      await f.service.execute(windowId, "local-window", {
        ...start(),
        kind: "start-action",
        actionId: actionId as never,
        thread: thread as never,
      });
      const launch = f.terminals.launches[0];
      expect(launch).toMatchObject({
        cwd: workingRoot ?? "/worktrees/child",
        executionPolicy: "approval-gated",
      });
      expect(launch?.extraFolders).not.toContain(root);
      expect(launch?.admit?.()).toBe(true);
      current = false;
      expect(launch?.admit?.()).toBe(false);
      await f.service.settleAuthorities();
      expect(f.terminals.terminated).toEqual([ids.terminal]);
      expect(
        await f.service.execute(windowId, "local-window", {
          ...start({ terminalId: ids.secondTerminal }),
          kind: "start-action",
          actionId: actionId as never,
          thread: thread as never,
        }),
      ).toMatchObject({ kind: "project-terminal-refused", reason: "authority-revoked" });
      expect(f.terminals.launches).toHaveLength(1);
    } finally {
      f.connection.close();
    }
  },
);

it("runs a saved action in a fresh process and never writes into a busy terminal", async () => {
  const f = harness({
    projects: new Map([
      [
        ids.project,
        project({
          actions: [
            {
              id: "93000000-0000-4000-8000-000000000001",
              name: "Test",
              command: "printf ready",
              directory: ".",
            },
          ],
        }),
      ],
    ]),
  });
  await f.service.execute(windowId, "local-window", start());
  const result = await f.service.execute(windowId, "local-window", {
    ...start({ terminalId: ids.secondTerminal }),
    kind: "start-action",
    actionId: "93000000-0000-4000-8000-000000000001" as never,
  });
  expect(result.kind).toBe("project-terminal");
  expect(f.terminals.launches.at(-1)).toMatchObject({
    terminalId: ids.secondTerminal,
    command: expect.stringContaining("printf ready"),
  });
  expect(f.terminals.writes).toEqual([]);
  expect(
    (
      await f.service.execute(windowId, "local-window", {
        kind: "run-action",
        projectId,
        terminalId,
        actionId: "93000000-0000-4000-8000-000000000001" as never,
      })
    ).kind,
  ).toBe("project-terminal-refused");
  expect(f.terminals.writes).toEqual([]);

  const restarted = new ProjectTerminalService({
    terminals: f.terminals,
    readProject: (id) => f.projects.get(String(id)),
    canAccessProject: () => true,
    resolveRoot: async () => root,
    suggestActions: async () => [],
    readRunning: () => [],
    journal: f.journal,
    actor,
    uuid: () => ids.terminal,
    clock: () => now,
  });
  expect(
    (
      await restarted.execute(windowId, "local-window", {
        ...start({ terminalId: ids.secondTerminal }),
        kind: "start-action",
        actionId: "93000000-0000-4000-8000-000000000001" as never,
      })
    ).kind,
  ).toBe("project-terminal-refused");
  expect(f.terminals.launches).toHaveLength(2);

  f.connection.close();
});

describe("Project terminal actions", () => {
  const actionId = "92000000-0000-4000-8000-000000000001";
  const withActions = (directory: string) =>
    new Map([
      [
        ids.project,
        project({
          actions: [{ id: actionId, name: "Dev", command: "bun run dev", directory }],
        }),
      ],
    ]);
  const run = (id: string = actionId) =>
    ({
      kind: "start-action",
      projectId,
      terminalId: decodeCodeTerminalId(ids.secondTerminal),
      columns: 100,
      rows: 30,
      actionId: id,
    }) as ProjectTerminalCommand;

  it("runs the saved line in a dedicated process from the Project root", async () => {
    const { service, terminals } = harness({ projects: withActions("apps/web") });
    await service.execute(windowId, "local-window", start());

    const result = await service.execute(windowId, "local-window", run());

    expect(result).toMatchObject({ kind: "project-terminal", terminal: { state: "running" } });
    expect(terminals.launches.at(-1)?.command).toBe(`cd '${root}/apps/web' && { bun run dev\n}`);
    expect(terminals.writes).toEqual([]);
  });

  it("runs a saved action on Windows in the terminal shell Settings names, in that shell's words", async () => {
    vi.stubGlobal("process", Object.create(process, { platform: { value: "win32" } }));
    try {
      for (const [shell, line] of [
        [
          "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
          `Set-Location -LiteralPath '${win32.join(root, "apps/web")}' -ErrorAction Stop\nbun run dev`,
        ],
        [
          "C:\\Windows\\System32\\cmd.exe",
          `cd /d "${win32.join(root, "apps/web")}" && bun run dev`,
        ],
      ] as const) {
        const { service, terminals } = harness({
          projects: withActions("apps/web"),
          shell,
          strict: false,
        });
        await service.execute(windowId, "local-window", start());
        const result = await service.execute(windowId, "local-window", run());
        expect(result).toMatchObject({ kind: "project-terminal", terminal: { state: "running" } });
        expect(terminals.launches.at(-1)).toMatchObject({ shell, command: line });
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("refuses a saved action on Windows when the configured shell is not one Octant writes actions for", async () => {
    vi.stubGlobal("process", Object.create(process, { platform: { value: "win32" } }));
    try {
      const { service, terminals } = harness({
        projects: withActions("."),
        shell: "C:\\msys64\\usr\\bin\\bash.exe",
        strict: false,
      });
      await service.execute(windowId, "local-window", start());
      const before = terminals.launches.length;
      const result = await service.execute(windowId, "local-window", run());
      expect(JSON.stringify(result)).toContain("cannot run in the terminal shell");
      expect(terminals.launches).toHaveLength(before);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("runs none of a saved command when its folder cannot be entered", async () => {
    const work = mkdtempSync(join(tmpdir(), "octant-action-line-"));
    directories.push(work);
    const projects = new Map([
      [
        ids.project,
        project({
          actions: [
            { id: actionId, name: "Clean", command: "echo first; touch ran", directory: "gone" },
          ],
        }),
      ],
    ]);
    const { service, terminals } = harness({ projects, root: join(work, "missing-root") });
    await service.execute(windowId, "local-window", start());
    await service.execute(windowId, "local-window", run());

    // The shell reads the typed line as the terminal would: Enter is a newline.
    const typed = terminals.launches.at(-1)?.command ?? "";
    spawnSync("sh", ["-c", typed], { cwd: work });

    expect(existsSync(join(work, "ran"))).toBe(false);
  });

  it("types nothing when the window left the Project while the root was resolving", async () => {
    let allowed = true;
    let leaveDuringResolve = false;
    const { service, terminals } = harness({
      projects: withActions("."),
      access: (window, project) => allowed && window === ids.window && project === ids.project,
      resolveRoot: async () => {
        if (leaveDuringResolve) allowed = false;
        return root;
      },
    });
    await service.execute(windowId, "local-window", start());
    leaveDuringResolve = true;

    const result = await service.execute(windowId, "local-window", run());

    expect(refusal(result)).toBe("authority-revoked");
    expect(terminals.writes).toEqual([]);
  });

  it("counts the active Project terminals without exposing shell details", async () => {
    const { service } = harness();
    await service.execute(windowId, "local-window", start());
    await service.execute(windowId, "local-window", start({ terminalId: ids.secondTerminal }));
    expect(service.runningCount(projectId)).toBe(2);
    expect(service.runningCount(decodeProjectId(ids.otherProject))).toBe(0);
  });

  it("counts a shell as running from the moment it starts resolving its folder, so a cleanup that checks then waits for it", async () => {
    let release: (folder: string) => void = () => undefined;
    const { service } = harness({
      projects: withActions("."),
      resolveRoot: () => new Promise<string>((resolve) => (release = resolve)),
    });
    expect(service.hasRunning(projectId)).toBe(false);
    const starting = service.execute(windowId, "local-window", start());
    await vi.waitFor(() => expect(service.hasRunning(projectId)).toBe(true));
    release(root);
    await starting;
    expect(service.hasRunning(projectId)).toBe(true);
    // A start that is refused leaves nothing counted behind.
    const refused = harness({ projects: withActions("."), root: undefined });
    await refused.service.execute(windowId, "local-window", start());
    expect(refused.service.hasRunning(projectId)).toBe(false);
  });

  it("refuses an action the Project did not save, and a paired device, and types nothing", async () => {
    const { service, terminals } = harness({ projects: withActions(".") });
    await service.execute(windowId, "local-window", start());

    const unknown = await service.execute(
      windowId,
      "local-window",
      run("92000000-0000-4000-8000-000000000009"),
    );
    const remote = await service.execute(windowId, "remote-device", run());

    expect(refusal(unknown)).toBe("unavailable");
    expect(refusal(remote)).toBe("unauthorized");
    expect(terminals.writes).toEqual([]);
  });

  it("suggests actions only to the window that holds the checkout Project", async () => {
    const { service } = harness();
    const command = { kind: "suggest-actions", projectId } as ProjectTerminalCommand;

    expect(await service.execute(windowId, "local-window", command)).toMatchObject({
      kind: "project-action-suggestions",
      suggestions: [{ command: "bun run dev" }],
    });
    expect(refusal(await service.execute(otherWindowId, "local-window", command))).toBe(
      "unauthorized",
    );
    expect(refusal(await service.execute(windowId, "remote-device", command))).toBe("unauthorized");
  });
});

describe("Project terminals", () => {
  it("opens the person's shell at the Project's own root with no credentials and records who opened it", async () => {
    const { service, terminals, events } = harness();

    const result = await service.execute(windowId, "local-window", start());

    expect(result).toMatchObject({
      kind: "project-terminal",
      terminal: { projectId: ids.project, terminalId: ids.terminal, state: "running" },
    });
    expect(terminals.launches).toEqual([
      expect.objectContaining({
        cwd: root,
        credentialReferences: [],
        executionPolicy: "approval-gated",
        stateScope: `project:${ids.project}`,
      }),
    ]);
    expect(events()).toEqual([
      {
        name: "checkout.project-terminal-started@1",
        payload: expect.objectContaining({
          projectId: ids.project,
          terminalId: ids.terminal,
          windowId: ids.window,
          bindingRevisionId: ids.revision,
          posture: "approval-gated",
        }),
      },
    ]);
  });

  describe("with an extra folder", () => {
    const folderProject = () => {
      const extra = mkdtempSync(join(tmpdir(), "octant-extra-folder-"));
      directories.push(extra);
      const actionId = "92000000-0000-4000-8000-000000000002";
      return {
        extra,
        actionId,
        projects: new Map([
          [
            ids.project,
            project({
              extraFolders: [extra],
              actions: [{ id: actionId, name: "Dev", command: "bun run dev", directory: "web" }],
            }),
          ],
        ]),
      };
    };

    it("starts the shell in the extra folder the person picked and keeps the main folder reachable", async () => {
      const { extra, projects } = folderProject();
      const { service, terminals } = harness({ projects });

      const result = await service.execute(windowId, "local-window", {
        ...start(),
        folder: extra,
      });

      expect(result).toMatchObject({ kind: "project-terminal" });
      expect(terminals.launches).toEqual([
        expect.objectContaining({ cwd: extra, extraFolders: [root] }),
      ]);
      // A relative path the shell prints is read from where it started.
      expect(service.startedIn(windowId, projectId, decodeCodeTerminalId(ids.terminal))).toBe(
        extra,
      );
      expect(
        service.startedIn(windowId, projectId, decodeCodeTerminalId(ids.secondTerminal)),
      ).toBeUndefined();
      expect(
        service.startedIn(otherWindowId, projectId, decodeCodeTerminalId(ids.terminal)),
      ).toBeUndefined();
    });

    it("starts in the main folder by default and binds the extra folder beside it", async () => {
      const { extra, projects } = folderProject();
      const { service, terminals } = harness({ projects });

      await service.execute(windowId, "local-window", start());

      expect(terminals.launches).toEqual([
        expect.objectContaining({ cwd: root, extraFolders: [extra] }),
      ]);
    });

    it("refuses a folder the Project does not list and starts no shell", async () => {
      const { projects } = folderProject();
      const { service, terminals } = harness({ projects });

      const result = await service.execute(windowId, "local-window", {
        ...start(),
        folder: "/Users/person/elsewhere",
      });

      expect(refusal(result)).toBe("unavailable");
      expect(terminals.launches).toEqual([]);
    });

    it("runs a saved action under the picked folder and refuses an unlisted one", async () => {
      const { extra, actionId, projects } = folderProject();
      const { service, terminals } = harness({ projects });
      await service.execute(windowId, "local-window", start());
      const run = (folder?: string) =>
        ({
          kind: "start-action",
          projectId,
          terminalId: decodeCodeTerminalId(ids.secondTerminal),
          columns: 100,
          rows: 30,
          actionId,
          ...(folder === undefined ? {} : { folder }),
        }) as ProjectTerminalCommand;

      await service.execute(windowId, "local-window", run(extra));
      const refused = await service.execute(
        windowId,
        "local-window",
        run("/Users/person/elsewhere"),
      );

      expect(terminals.launches.at(-1)?.command).toBe(`cd '${extra}/web' && { bun run dev\n}`);
      expect(terminals.writes).toEqual([]);
      expect(refusal(refused)).toBe("unavailable");
    });
  });

  it("runs under Full access only where the Project remembers it", async () => {
    const { service, terminals } = harness({
      projects: new Map([[ids.project, project({ codeAccessPersistence: "project-default" })]]),
    });

    const result = await service.execute(windowId, "local-window", start());

    expect(result).toMatchObject({ terminal: { posture: "full-access" } });
    expect(terminals.launches[0]?.executionPolicy).toBe("full-access");
  });

  it("refuses a device the host's person did not pair, even for a shell its window already owns", async () => {
    const { service, terminals, events } = harness();
    await service.execute(windowId, "local-window", start());

    const started = await service.execute(
      windowId,
      "remote-device",
      start({ terminalId: ids.secondTerminal }),
    );
    const typed = await service.execute(windowId, "remote-device", {
      kind: "write",
      projectId,
      terminalId,
      data: "rm -rf .\r",
    });

    expect(refusal(started)).toBe("unauthorized");
    expect(refusal(typed)).toBe("unauthorized");
    expect(terminals.launches).toHaveLength(1);
    expect(terminals.writes).toEqual([]);
    expect(events()).toHaveLength(1);
  });

  describe("from a device the host's person paired", () => {
    const deviceId = "90000000-0000-4000-8000-0000000000de";
    const deviceScope = decodeWindowId(deviceId);
    const deviceActor = decodeEventActor({ kind: "remote-device", actorId: deviceId, deviceId });
    const actors = (journal: Journal) =>
      journal
        .replay(decodeReplayCursor({ afterSequence: 0, limit: 100 }))
        .filter((event) => event.aggregateType === "project-terminal")
        .map((event) => ({ name: event.eventName, actor: event.actor }));
    const journaled = (journal: Journal) =>
      journal
        .replay(decodeReplayCursor({ afterSequence: 0, limit: 100 }))
        .filter((event) => event.aggregateType === "project-terminal")
        .map((event) => ({ name: event.eventName, payload: event.payload }));

    it("opens the person's shell in a Project the device reaches, owned by and journaled as that device", async () => {
      const { service, terminals, journal } = harness({
        access: (scope, id) => scope === deviceId && id === ids.project,
        personPairedDevice: (scope) => scope === deviceId,
      });

      const started = await service.execute(deviceScope, "local-window", start(), deviceActor);
      const typed = await service.execute(
        deviceScope,
        "local-window",
        { kind: "write", projectId, terminalId, data: "ls\r" },
        deviceActor,
      );
      const stolen = await service.execute(windowId, "local-window", {
        kind: "write",
        projectId,
        terminalId,
        data: "whoami\r",
      });
      await service.execute(deviceScope, "local-window", { kind: "stop", projectId, terminalId });

      expect(started).toMatchObject({ terminal: { state: "running" } });
      expect(typed.kind).toBe("project-terminal");
      expect(refusal(stolen)).toBe("unauthorized");
      expect(terminals.writes).toEqual(["ls\r"]);
      expect(actors(journal)).toEqual([
        { name: "checkout.project-terminal-started@1", actor: deviceActor },
        { name: "checkout.project-terminal-ended@1", actor: deviceActor },
      ]);
    });

    it("offers a repository's hooks to this computer's window but never to a paired device", async () => {
      const found = {
        status: "found" as const,
        digest: "a".repeat(64),
        actions: [{ name: "Check", command: "bun run check", directory: "." }],
        hooks: [
          {
            name: "Say hello",
            event: "after-turn" as const,
            action: { kind: "prompt" as const, text: "Say hello." },
            onFailure: "report" as const,
          },
        ],
      };
      const { service } = harness({
        access: () => true,
        personPairedDevice: (scope) => scope === deviceId,
        suggestRepository: async () => found,
      });
      const ask = { kind: "suggest-actions", projectId } as const;

      const atWindow = await service.execute(windowId, "local-window", ask);
      const atDevice = await service.execute(deviceScope, "local-window", ask, deviceActor);

      expect(atWindow).toMatchObject({ repository: { hooks: found.hooks } });
      expect(atDevice).toMatchObject({ repository: { status: "found", actions: found.actions } });
      expect(atDevice).not.toHaveProperty("repository.hooks");
    });

    it("keeps local worktree setup at a window while admitting saved actions and server shells", async () => {
      const { service, terminals } = harness({
        access: () => true,
        personPairedDevice: (scope) => scope === deviceId,
      });
      const preparation = await service.execute(
        deviceScope,
        "local-window",
        {
          kind: "child-worktree-source",
          projectId,
          thread: {
            threadId: decodeThreadId("00000000-0000-4000-8000-000000000091"),
            checkoutId: decodeCodeCheckoutId("00000000-0000-4000-8000-000000000092"),
          },
          action: "capture",
        },
        deviceActor,
      );
      expect(refusal(preparation)).toBe("unauthorized");
      const suggested = await service.execute(
        deviceScope,
        "local-window",
        { kind: "suggest-actions", projectId },
        deviceActor,
      );
      expect(suggested.kind).toBe("project-action-suggestions");
      expect(terminals.launches).toEqual([]);
    });

    it("opens a server Project terminal owned by the device and ends it on revoke without affecting local windows", async () => {
      let deviceLive = true;
      const login = { command: "ssh", args: ["web"], environment: {} };
      const { service, terminals, journal } = harness({
        projects: new Map(),
        access: () => true,
        serverProject: () => ({
          mode: "code",
          bindingRevisionId: decodeBindingRevisionId("00000000-0000-4000-8000-000000000077"),
          login: () => login,
        }),
        personPairedDevice: (scope) => scope === deviceId,
        isPersonPairedDeviceCurrent: () => deviceLive,
      });
      const binding = { deviceId, sessionId: "sess-1", credentialGeneration: 2 };
      const started = await service.execute(
        deviceScope,
        "local-window",
        start(),
        deviceActor,
        binding,
      );
      expect(started).toMatchObject({ kind: "project-terminal", terminal: { state: "running" } });
      expect(terminals.launches[0]?.server).toEqual(login);

      // Device revocation/session end terminates the server terminal and journals the device actor.
      deviceLive = false;
      await service.settleAuthorities();
      expect(terminals.terminated).toEqual([ids.terminal]);
      expect(actors(journal)).toEqual([
        { name: "checkout.project-terminal-started@1", actor: deviceActor },
        { name: "checkout.project-terminal-ended@1", actor: deviceActor },
      ]);
    });

    it("keeps a device's shell running after the device goes quiet", async () => {
      vi.useFakeTimers();
      try {
        const { service, terminals, events } = harness({
          access: () => true,
          personPairedDevice: (scope) => scope === deviceId,
        });
        await service.execute(deviceScope, "local-window", start(), deviceActor);

        // A locked phone sends nothing; an hour of that once ended its shell.
        await vi.advanceTimersByTimeAsync(60 * 60_000);

        expect(terminals.terminated).toEqual([]);
        expect(events().map((event) => event.name)).toEqual([
          "checkout.project-terminal-started@1",
        ]);
        expect(
          await service.execute(deviceScope, "local-window", {
            kind: "read-output",
            projectId,
            terminalId,
            afterCharacters: 0,
          }),
        ).toMatchObject({ kind: "project-terminal", terminal: { state: "running" } });
      } finally {
        vi.useRealTimers();
      }
    });

    it("ends a saved action's run once the device that started it goes quiet, because nobody else can reach it", async () => {
      vi.useFakeTimers();
      try {
        const actionId = "92000000-0000-4000-8000-000000000002";
        const { service, terminals, journal } = harness({
          projects: new Map([
            [
              ids.project,
              project({
                actions: [{ id: actionId, name: "Test", command: "bun test", directory: "." }],
              }),
            ],
          ]),
          access: () => true,
          personPairedDevice: (scope) => scope === deviceId,
          strict: false,
        });
        const started = await service.execute(
          deviceScope,
          "local-window",
          {
            kind: "start-action",
            projectId,
            terminalId,
            actionId: actionId as never,
            columns: 100,
            rows: 30,
          },
          deviceActor,
        );
        expect(started).toMatchObject({ kind: "project-terminal", terminal: { state: "running" } });

        // The device still reads the run's output, so it stays.
        await vi.advanceTimersByTimeAsync(45_000);
        await service.execute(deviceScope, "local-window", {
          kind: "read-output",
          projectId,
          terminalId,
          afterCharacters: 0,
        });
        await vi.advanceTimersByTimeAsync(45_000);
        expect(terminals.terminated).toEqual([]);

        // A run is named to no other window or device, so a minute of nothing
        // from the one that started it would leave it running out of reach.
        await vi.advanceTimersByTimeAsync(90_000);
        expect(terminals.terminated).toEqual([ids.terminal]);
        expect(journaled(journal).at(-1)).toMatchObject({
          name: "checkout.project-terminal-ended@1",
          payload: { reason: "transport-lost" },
        });
      } finally {
        vi.useRealTimers();
      }
    });

    it("ends the device's shell once the device stops acting as the person, with no command from anyone", async () => {
      vi.useFakeTimers();
      try {
        let paired = true;
        const { service, terminals, journal } = harness({
          access: () => true,
          personPairedDevice: (scope) => paired && scope === deviceId,
        });
        await service.execute(deviceScope, "local-window", start(), deviceActor);

        paired = false;
        await vi.advanceTimersByTimeAsync(60_000);

        expect(terminals.terminated).toEqual([ids.terminal]);
        expect(journaled(journal).at(-1)).toMatchObject({
          name: "checkout.project-terminal-ended@1",
          payload: { reason: "authority-revoked" },
        });
        expect(actors(journal).at(-1)).toEqual({
          name: "checkout.project-terminal-ended@1",
          actor: deviceActor,
        });
      } finally {
        vi.useRealTimers();
      }
    });

    it("refuses to launch a server saved action when the device session ends while SSH placement is pending", async () => {
      let deviceLive = true;
      const login = { command: "ssh", args: ["web"], environment: {} };
      const serverRev = decodeBindingRevisionId("00000000-0000-4000-8000-000000000078");
      const placementRevision = `sha256:${"a".repeat(64)}`;
      const { service, terminals, journal } = harness({
        projects: new Map(),
        access: () => true,
        personPairedDevice: (scope) => scope === deviceId,
        isPersonPairedDeviceCurrent: () => deviceLive,
        serverProject: () => ({
          mode: "work",
          developerTools: true,
          bindingRevisionId: serverRev,
          login: () => login,
        }),
        placeServerAction: async () => {
          // Device signs out or renews its credential while SSH placement is in flight.
          deviceLive = false;
          return {
            kind: "placed-on-server",
            projectVersion: 1 as never,
            bindingRevisionId: serverRev,
            action: {
              id: "92000000-0000-4000-8000-000000000001" as never,
              name: "Deploy",
              command: "make deploy",
              directory: ".",
            },
            login,
            current: () => true,
            receipt: {
              actionId: "92000000-0000-4000-8000-000000000001" as never,
              name: "Deploy",
              folder: "/srv/app",
              server: {
                serverId: "92000000-0000-4000-8000-000000000002" as never,
                alias: "web",
                user: "deploy",
                profile: "operate",
                placementRevision,
                confinement: "none",
              },
            },
          };
        },
      });
      const binding = { deviceId, sessionId: "sess-1", credentialGeneration: 2 };
      const result = await service.execute(
        deviceScope,
        "local-window",
        {
          kind: "start-action",
          projectId,
          terminalId,
          actionId: "92000000-0000-4000-8000-000000000001" as never,
          projectVersion: 1 as never,
          placementRevision,
          columns: 100,
          rows: 30,
        },
        deviceActor,
        binding,
      );
      expect(refusal(result)).toBe("authority-revoked");
      expect(terminals.launches).toEqual([]);
      expect(actors(journal)).toEqual([]);
    });

    it("keeps a device's server Code action running when settleAuthorities runs outside CodeProjectAccess.run, and ends it on device revoke", async () => {
      const { CodeProjectAccess } = await import("../codeProjectAccess");
      let deviceLive = true;
      const login = { command: "ssh", args: ["web"], environment: {} };
      const serverRev = decodeBindingRevisionId("00000000-0000-4000-8000-000000000079");
      const placementRevision = `sha256:${"b".repeat(64)}`;
      const codeProjectAccess = new CodeProjectAccess({
        readWorkspace: () => undefined,
        hasActiveCheckoutProject: (id) => String(id) === ids.project,
        isWindowLive: () => false,
        isPairedDevice: (scope) => deviceLive && String(scope) === deviceId,
      });
      const personPairedDevice = (scope: string) => deviceLive && scope === deviceId;
      const standingCodeAccess = (scope: WindowId, id: ProjectId) =>
        personPairedDevice(String(scope))
          ? codeProjectAccess.hasActiveCheckoutProject(id)
          : codeProjectAccess.canAccessProject(scope, id);
      const { service, terminals } = harness({
        projects: new Map(),
        access: (scope, id) => standingCodeAccess(decodeWindowId(scope), decodeProjectId(id)),
        personPairedDevice,
        isPersonPairedDeviceCurrent: () => deviceLive,
        serverProject: () => ({
          mode: "code",
          bindingRevisionId: serverRev,
          login: () => login,
        }),
        placeServerAction: async () => ({
          kind: "placed-on-server",
          projectVersion: 1 as never,
          bindingRevisionId: serverRev,
          action: {
            id: "92000000-0000-4000-8000-000000000001" as never,
            name: "Build",
            command: "make build",
            directory: ".",
          },
          login,
          current: () => standingCodeAccess(deviceScope, projectId),
          receipt: {
            actionId: "92000000-0000-4000-8000-000000000001" as never,
            name: "Build",
            folder: "/srv/app",
            server: {
              serverId: "92000000-0000-4000-8000-000000000002" as never,
              alias: "web",
              user: "deploy",
              profile: "operate",
              placementRevision,
              confinement: "none",
            },
          },
        }),
      });
      const binding = { deviceId, sessionId: "sess-1", credentialGeneration: 2 };
      // Start the device action inside an authenticated CodeProjectAccess.run request scope.
      const started = await codeProjectAccess.run(
        {
          scopeId: deviceScope,
          principal: {
            kind: "remote-device",
            deviceId,
            credentialGeneration: 2,
            admittedBy: "host-person",
          } as never,
        },
        () =>
          service.execute(
            deviceScope,
            "local-window",
            {
              kind: "start-action",
              projectId,
              terminalId,
              actionId: "92000000-0000-4000-8000-000000000001" as never,
              projectVersion: 1 as never,
              placementRevision,
              columns: 100,
              rows: 30,
            },
            deviceActor,
            binding,
          ),
      );
      expect(started).toMatchObject({ kind: "project-terminal", terminal: { state: "running" } });
      // Outside the request (e.g. an unrelated local window closes -> settleAuthorities),
      // CodeProjectAccess.canAccessProject would fall back to persisted window workspaces and return false,
      // but standing device authorization keeps the device's running action alive.
      expect(codeProjectAccess.canAccessProject(deviceScope, projectId)).toBe(false);
      await service.settleAuthorities();
      expect(terminals.terminated).toEqual([]);
      // Revoking the device terminates the server Code action.
      deviceLive = false;
      await service.settleAuthorities();
      expect(terminals.terminated).toEqual([ids.terminal]);
    });

    it("journals the device actor for both successful and failed local saved action starts", async () => {
      const actionId = "92000000-0000-4000-8000-000000000001";
      const withAction = new Map([
        [
          ids.project,
          project({
            actions: [{ id: actionId, name: "Test", command: "bun test", directory: "." }],
          }),
        ],
      ]);
      const ok = harness({
        projects: withAction,
        access: () => true,
        personPairedDevice: (scope) => scope === deviceId,
        strict: false,
      });
      const started = await ok.service.execute(
        deviceScope,
        "local-window",
        {
          kind: "start-action",
          projectId,
          terminalId,
          actionId: actionId as never,
          columns: 100,
          rows: 30,
        },
        deviceActor,
        { deviceId, sessionId: "sess-1", credentialGeneration: 2 },
      );
      expect(started).toMatchObject({ kind: "project-terminal", terminal: { state: "running" } });
      ok.terminals.exit(ids.terminal, 0);
      expect(actors(ok.journal)).toEqual([
        { name: "checkout.project-terminal-started@1", actor: deviceActor },
        { name: "checkout.project-terminal-ended@1", actor: deviceActor },
      ]);

      const failed = harness({
        projects: withAction,
        access: () => true,
        personPairedDevice: (scope) => scope === deviceId,
        strict: false,
        launchThrows: true,
      });
      const refusedStart = await failed.service.execute(
        deviceScope,
        "local-window",
        {
          kind: "start-action",
          projectId,
          terminalId,
          actionId: actionId as never,
          columns: 100,
          rows: 30,
        },
        deviceActor,
        { deviceId, sessionId: "sess-1", credentialGeneration: 2 },
      );
      expect(refusal(refusedStart)).toBe("unavailable");
      expect(actors(failed.journal)).toEqual([
        { name: "checkout.project-terminal-started@1", actor: deviceActor },
        { name: "checkout.project-terminal-ended@1", actor: deviceActor },
      ]);
    });

    it("admits local Work task preview-action and start-action for a person-paired device without a window workspace", async () => {
      const actionId = "92000000-0000-4000-8000-000000000001";
      const folderThreadId = decodeThreadId("92000000-0000-4000-8000-000000000055");
      const workProject = project({
        type: "work",
        actions: [{ id: actionId, name: "Build", command: "make docs", directory: "." }],
      });
      let deviceLive = true;
      const { service, terminals } = harness({
        projects: new Map([[ids.project, workProject]]),
        access: (scope) => deviceLive && scope === deviceId,
        personPairedDevice: (scope) => deviceLive && scope === deviceId,
        isPersonPairedDeviceCurrent: () => deviceLive,
        strict: false,
        resolveActionFolderThread: async (scope) =>
          scope === deviceScope
            ? {
                root,
                executionPolicy: "full-access",
                current: () => deviceLive,
                active: () => deviceLive,
              }
            : undefined,
      });
      const binding = { deviceId, sessionId: "sess-work", credentialGeneration: 2 };
      const preview = await service.execute(
        deviceScope,
        "local-window",
        {
          kind: "preview-action",
          projectId,
          actionId: actionId as never,
          folderThreadId,
        },
        deviceActor,
        binding,
      );
      expect(preview).toMatchObject({ kind: "project-action-preview" });
      const started = await service.execute(
        deviceScope,
        "local-window",
        {
          kind: "start-action",
          projectId,
          terminalId,
          actionId: actionId as never,
          folderThreadId,
          columns: 100,
          rows: 30,
        },
        deviceActor,
        binding,
      );
      expect(started).toMatchObject({ kind: "project-terminal", terminal: { state: "running" } });
      expect(terminals.launches).toHaveLength(1);
    });

    it("refuses a session of a paired device that is no longer current from reading, typing into, resizing, or stopping a shell, and lets a current one pick it up", async () => {
      const { service, terminals } = harness({
        access: () => true,
        personPairedDevice: (scope) => scope === deviceId,
        isPersonPairedDeviceCurrent: (_device, generation, session) =>
          generation === 2 && (session === "sess-a" || session === "sess-b"),
      });
      const sessionA = { deviceId, sessionId: "sess-a", credentialGeneration: 2 };
      const sessionB = { deviceId, sessionId: "sess-b", credentialGeneration: 2 };
      const signedOut = { deviceId, sessionId: "sess-c", credentialGeneration: 2 };
      const rotatedA = { deviceId, sessionId: "sess-a", credentialGeneration: 3 };

      const started = await service.execute(
        deviceScope,
        "local-window",
        start(),
        deviceActor,
        sessionA,
      );
      expect(started).toMatchObject({ kind: "project-terminal", terminal: { state: "running" } });

      const commands = [
        { kind: "attach", projectId, terminalId },
        { kind: "read-output", projectId, terminalId, afterCharacters: 0 },
        { kind: "write", projectId, terminalId, data: "evil\r" },
        { kind: "resize", projectId, terminalId, columns: 80, rows: 24 },
        { kind: "stop", projectId, terminalId },
      ] satisfies ReadonlyArray<ProjectTerminalCommand>;
      // A session that names no binding proves nothing about itself.
      for (const other of [signedOut, rotatedA, undefined]) {
        for (const command of commands) {
          expect(
            refusal(
              await service.execute(deviceScope, "local-window", command, deviceActor, other),
            ),
          ).toBe("unauthorized");
        }
      }
      expect(terminals.writes).toEqual([]);
      expect(terminals.terminated).toEqual([]);

      // The session that opened it, and another current session of the device.
      for (const [session, data] of [
        [sessionA, "ok\r"],
        [sessionB, "also\r"],
      ] as const) {
        expect(
          await service.execute(
            deviceScope,
            "local-window",
            { kind: "write", projectId, terminalId, data },
            deviceActor,
            session,
          ),
        ).toMatchObject({ kind: "project-terminal", terminal: { state: "running" } });
      }
      expect(terminals.writes).toEqual(["ok\r", "also\r"]);
    });
  });
  it("outside Strict opens the person's own terminal unconfined, in a checkout or a folder Project", async () => {
    for (const type of ["code", "work"] as const) {
      const { service, terminals, events } = harness({
        projects: new Map([[ids.project, project({ type })]]),
        access: () => true,
        strict: false,
      });

      const result = await service.execute(windowId, "local-window", start());

      expect(result).toMatchObject({ terminal: { posture: "full-access" } });
      expect(terminals.launches[0]?.executionPolicy).toBe("full-access");
      expect(events()[0]?.payload).toMatchObject({ posture: "full-access" });
    }
  });

  it("under Strict gives a folder Project the confined terminal a checkout Project gets", async () => {
    const { service, terminals } = harness({
      projects: new Map([[ids.project, project({ type: "work" })]]),
      access: () => true,
    });

    const result = await service.execute(windowId, "local-window", start());

    expect(result).toMatchObject({ kind: "project-terminal", terminal: { state: "running" } });
    expect(terminals.launches).toHaveLength(1);
    expect(terminals.launches[0]?.executionPolicy).toBe("approval-gated");
    expect(terminals.launches[0]?.cwd).toBe(root);
  });

  it("runs a folder Project's saved action in its terminal, as in Code", async () => {
    const actionId = "92000000-0000-4000-8000-000000000002";
    const { service, terminals } = harness({
      projects: new Map([
        [
          ids.project,
          project({
            type: "work",
            actions: [{ id: actionId, name: "Build", command: "make pdf", directory: "." }],
          }),
        ],
      ]),
      access: () => true,
    });
    await service.execute(windowId, "local-window", start());

    const result = await service.execute(windowId, "local-window", {
      kind: "start-action",
      projectId,
      terminalId: decodeCodeTerminalId(ids.secondTerminal),
      columns: 100,
      rows: 30,
      actionId,
    } as ProjectTerminalCommand);

    expect(result).toMatchObject({ kind: "project-terminal", terminal: { state: "running" } });
    expect(terminals.launches.at(-1)?.command).toBe(`cd '${root}' && { make pdf\n}`);
    expect(terminals.writes).toEqual([]);
  });

  it("refuses a Project this window has not opened, and an archived one", async () => {
    const projects = new Map([
      [ids.project, project()],
      [ids.otherProject, project({ id: ids.otherProject, lifecycle: "archived" })],
    ]);
    const { service, terminals } = harness({ projects });

    const elsewhere = await service.execute(otherWindowId, "local-window", start());
    const archived = await service.execute(
      windowId,
      "local-window",
      start({ projectId: decodeProjectId(ids.otherProject) }),
    );

    expect(refusal(elsewhere)).toBe("unauthorized");
    expect(refusal(archived)).toBe("authority-revoked");
    expect(terminals.launches).toEqual([]);
  });

  it("does not start a shell when the Project's folder cannot be verified", async () => {
    const { service, terminals, events } = harness({ root: undefined });

    const result = await service.execute(windowId, "local-window", start());

    expect(refusal(result)).toBe("unavailable");
    expect(terminals.launches).toEqual([]);
    expect(events()).toEqual([]);
  });

  it("reports a signed-out Project login without returning arbitrary process diagnostics", async () => {
    const { service, terminals, events } = harness();
    terminals.launch = async () => {
      throw new ProjectGithubLoginUnavailable();
    };
    const answer = await service.execute(windowId, "local-window", start());
    expect(answer).toMatchObject({
      kind: "project-terminal-refused",
      message: expect.stringContaining("signed out"),
    });
    expect(events()).toEqual([]);
  });

  it("tells the person a Linux host without bubblewrap needs it installed, and starts no shell", async () => {
    const { service, terminals, events } = harness();
    terminals.launch = async () => {
      requireLinuxConfinement("/nonexistent/bwrap");
      throw new Error("unreachable");
    };

    const result = await service.execute(windowId, "local-window", start());

    expect(refusal(result)).toBe("unavailable");
    const message = result.kind === "project-terminal-refused" ? result.message : "";
    expect(message).toContain("sudo apt-get install -y bubblewrap");
    expect(message).not.toContain("/nonexistent");
    expect(events()).toEqual([]);
  });

  it("ends a shell whose Project was archived while it was starting", async () => {
    const { service, terminals, projects, events } = harness();
    const launch = terminals.launch.bind(terminals);
    terminals.launch = async (request) => {
      const snapshot = await launch(request);
      // The archive commits and settles the Project before the shell has an owner.
      projects.set(ids.project, project({ lifecycle: "archived" }));
      await service.settleProject(projectId);
      return snapshot;
    };

    const result = await service.execute(windowId, "local-window", start());

    expect(refusal(result)).toBe("authority-revoked");
    expect(terminals.terminated).toEqual([ids.terminal]);
    expect(events().map((event) => event.payload)).toEqual([
      expect.objectContaining({ kind: "project-terminal-started" }),
      expect.objectContaining({ kind: "project-terminal-ended", reason: "authority-revoked" }),
    ]);
  });

  it("lets another window that holds the Project pick up the shell, and refuses one that does not", async () => {
    const stranger = decodeWindowId("90000000-0000-4000-8000-0000000000a1");
    const { service, terminals } = harness({
      access: (window) => window === ids.window || window === ids.otherWindow,
    });
    await service.execute(windowId, "local-window", start());
    await service.execute(windowId, "local-window", {
      kind: "write",
      projectId,
      terminalId,
      data: "pwd\r",
    });

    const attached = await service.execute(otherWindowId, "local-window", {
      kind: "attach",
      projectId,
      terminalId,
    });
    const typed = await service.execute(otherWindowId, "local-window", {
      kind: "write",
      projectId,
      terminalId,
      data: "ls\r",
    });
    const refusedAttach = await service.execute(stranger, "local-window", {
      kind: "attach",
      projectId,
      terminalId,
    });
    const refusedWrite = await service.execute(stranger, "local-window", {
      kind: "write",
      projectId,
      terminalId,
      data: "whoami\r",
    });

    expect(attached).toMatchObject({ kind: "project-terminal", output: { text: "pwd\r" } });
    expect(typed.kind).toBe("project-terminal");
    expect(refusal(refusedAttach)).toBe("unauthorized");
    expect(refusal(refusedWrite)).toBe("unauthorized");
    expect(terminals.writes).toEqual(["pwd\r", "ls\r"]);
    // A Zen card asks the same question before it is written.
    expect(service.reaches(windowId, projectId, terminalId)).toBe(true);
    expect(service.reaches(otherWindowId, projectId, terminalId)).toBe(true);
    expect(service.reaches(stranger, projectId, terminalId)).toBe(false);
  });

  it("hands back what the shell printed after the reader's offset", async () => {
    const { service } = harness();
    await service.execute(windowId, "local-window", start());
    await service.execute(windowId, "local-window", {
      kind: "write",
      projectId,
      terminalId,
      data: "hello",
    });

    const read = await service.execute(windowId, "local-window", {
      kind: "read-output",
      projectId,
      terminalId,
      afterCharacters: 2,
    });

    expect(read).toMatchObject({ output: { text: "llo", replace: false, characters: 5 } });
  });

  it("keeps the shell when the window switches Project, and refuses it until the window comes back", async () => {
    let bound: string = ids.project;
    const { service, terminals } = harness({
      access: (window, id) => window === ids.window && id === bound,
    });
    await service.execute(windowId, "local-window", start());

    bound = ids.otherProject;
    const away = await service.execute(windowId, "local-window", {
      kind: "write",
      projectId,
      terminalId,
      data: "ls\r",
    });
    bound = ids.project;
    const back = await service.execute(windowId, "local-window", {
      kind: "write",
      projectId,
      terminalId,
      data: "ls\r",
    });

    expect(refusal(away)).toBe("unauthorized");
    expect(back.kind).toBe("project-terminal");
    expect(terminals.terminated).toEqual([]);
  });

  it("ends every shell of an archived Project and refuses it afterwards", async () => {
    const { service, terminals, projects, events } = harness();
    await service.execute(windowId, "local-window", start());

    projects.set(ids.project, project({ lifecycle: "archived" }));
    await service.settleProject(projectId);
    const typed = await service.execute(windowId, "local-window", {
      kind: "write",
      projectId,
      terminalId,
      data: "ls\r",
    });

    expect(terminals.terminated).toEqual([ids.terminal]);
    expect(refusal(typed)).toBe("authority-revoked");
    expect(events().map((event) => event.payload)).toEqual([
      expect.objectContaining({ kind: "project-terminal-started" }),
      expect.objectContaining({ kind: "project-terminal-ended", reason: "authority-revoked" }),
    ]);
  });

  it("ends a shell whose Project was relinked the moment a command finds the new root", async () => {
    const { service, terminals, projects, events } = harness();
    await service.execute(windowId, "local-window", start());

    projects.set(ids.project, project({ revisionId: ids.relinked }));
    const typed = await service.execute(windowId, "local-window", {
      kind: "write",
      projectId,
      terminalId,
      data: "ls\r",
    });

    expect(refusal(typed)).toBe("authority-revoked");
    expect(terminals.writes).toEqual([]);
    expect(terminals.terminated).toEqual([ids.terminal]);
    expect(events().at(-1)?.payload).toMatchObject({ reason: "authority-revoked" });
  });

  it("leaves a shell running when its Project changes something that is not its folder", async () => {
    const { service, terminals } = harness();
    await service.execute(windowId, "local-window", start());

    await service.settleProject(projectId);

    expect(terminals.terminated).toEqual([]);
  });

  it("records a shell that exits once, even when a stop races the exit", async () => {
    const { service, terminals, events } = harness();
    await service.execute(windowId, "local-window", start());

    terminals.exit(ids.terminal, 0);
    await service.execute(windowId, "local-window", { kind: "stop", projectId, terminalId });

    const ended = events().filter((event) => event.name === "checkout.project-terminal-ended@1");
    expect(ended).toEqual([
      {
        name: "checkout.project-terminal-ended@1",
        payload: expect.objectContaining({ reason: "exited", exitCode: 0 }),
      },
    ]);
  });

  it("ends a shell still recorded as running after a restart, and replays to the same record", async () => {
    const { service, connection, journal, events } = harness();
    await service.execute(windowId, "local-window", start());
    expect(readRunningProjectTerminals(connection)).toHaveLength(1);

    const restarted = new ProjectTerminalService({
      terminals: new FakeTerminals(),
      readProject: () => project(),
      canAccessProject: () => true,
      resolveRoot: async () => root,
      suggestActions: async () => [],
      readRunning: () => readRunningProjectTerminals(connection),
      journal,
      actor,
      uuid: () => "92000000-0000-4000-8000-000000000001",
      clock: () => now,
    });
    restarted.reconcile();

    expect(events().at(-1)?.payload).toMatchObject({ reason: "host-restarted" });
    expect(readRunningProjectTerminals(connection)).toEqual([]);
    rebuildProjection({
      connection,
      journal,
      projection: new ProjectTerminalProjection(),
      clock: () => now,
    });
    expect(readRunningProjectTerminals(connection)).toEqual([]);
  });

  it("tells a window that may still use the Project that a restart ended its shell, and starts a new one only as an ordinary start", async () => {
    const { service, connection, journal } = harness();
    await service.execute(windowId, "local-window", start());
    const access = { value: true };
    const terminals = new FakeTerminals();
    const restarted = new ProjectTerminalService({
      terminals,
      readProject: () => project(),
      canAccessProject: () => access.value,
      resolveRoot: async () => root,
      suggestActions: async () => [],
      readRunning: () => readRunningProjectTerminals(connection),
      journal,
      actor,
      uuid: () => "92000000-0000-4000-8000-000000000002",
      clock: () => now,
    });
    restarted.reconcile();

    const attach = { kind: "attach", projectId, terminalId } as const;
    expect(refusal(await restarted.execute(windowId, "local-window", attach))).toBe(
      "host-restarted",
    );
    // The ended shell takes no input; only a new start makes a shell.
    expect(
      refusal(
        await restarted.execute(windowId, "local-window", {
          kind: "write",
          projectId,
          terminalId,
          data: "ls\n",
        }),
      ),
    ).toBe("host-restarted");
    expect(terminals.writes).toEqual([]);

    access.value = false;
    expect(refusal(await restarted.execute(windowId, "local-window", attach))).toBe("unavailable");
    expect(
      refusal(
        await restarted.execute(
          windowId,
          "local-window",
          start({ terminalId: "92000000-0000-4000-8000-000000000003" }),
        ),
      ),
    ).toBe("unauthorized");
  });
});

describe("a Project's running shells across the person's windows and devices", () => {
  const phoneId = "90000000-0000-4000-8000-0000000000d1";
  const browserId = "90000000-0000-4000-8000-0000000000d2";
  const phone = decodeWindowId(phoneId);
  const browser = decodeWindowId(browserId);
  const phoneActor = decodeEventActor({
    kind: "remote-device",
    actorId: phoneId,
    deviceId: phoneId,
  });
  const browserActor = decodeEventActor({
    kind: "remote-device",
    actorId: browserId,
    deviceId: browserId,
  });
  const names = new Map([
    [phoneId, "Pocket phone"],
    [browserId, "Kitchen laptop"],
  ]);
  const listRunning = { kind: "list-running", projectId } satisfies ProjectTerminalCommand;
  const people = (
    options: {
      readonly revoked?: () => ReadonlySet<string>;
      readonly access?: (scope: string, project: string) => boolean;
      readonly projects?: Map<string, Project>;
    } = {},
  ) => {
    const actsAsPerson = (scope: string) =>
      names.has(scope) && options.revoked?.().has(scope) !== true;
    return harness({
      ...(options.projects === undefined ? {} : { projects: options.projects }),
      // As the host wires it: a window reaches the Project its workspace
      // holds, and a device reaches it only while it acts as the person.
      access:
        options.access ??
        ((scope, id) => id === ids.project && (scope === ids.window || actsAsPerson(scope))),
      personPairedDevice: actsAsPerson,
      deviceName: (id) => names.get(id),
    });
  };

  it("tells a device that acts as the person which shells a Project is running and where each was opened", async () => {
    const { service } = people();
    await service.execute(windowId, "local-window", start());
    await service.execute(
      phone,
      "local-window",
      start({ terminalId: ids.secondTerminal }),
      phoneActor,
    );

    const atBrowser = await service.execute(browser, "local-window", listRunning, browserActor);
    const atPhone = await service.execute(phone, "local-window", listRunning, phoneActor);
    const atWindow = await service.execute(windowId, "local-window", listRunning);

    expect(atBrowser).toEqual({
      kind: "project-shells-running",
      projectId,
      shells: [
        { terminalId, openedFrom: { kind: "window" } },
        { terminalId: ids.secondTerminal, openedFrom: { kind: "device", name: "Pocket phone" } },
      ],
    });
    expect(atPhone).toMatchObject({
      shells: [{ openedFrom: { kind: "window" } }, { openedFrom: { kind: "here" } }],
    });
    expect(atWindow).toMatchObject({
      shells: [
        { openedFrom: { kind: "here" } },
        { openedFrom: { kind: "device", name: "Pocket phone" } },
      ],
    });
  });

  it("names no shell that has ended, and none of a Project the asker cannot open", async () => {
    const { service } = people({
      access: (scope, id) => id === ids.project && (scope === ids.window || scope === phoneId),
    });
    await service.execute(windowId, "local-window", start());
    await service.execute(windowId, "local-window", start({ terminalId: ids.secondTerminal }));
    await service.execute(windowId, "local-window", {
      kind: "stop",
      projectId,
      terminalId: decodeCodeTerminalId(ids.secondTerminal),
    });

    const reaching = await service.execute(phone, "local-window", listRunning, phoneActor);
    const notReaching = await service.execute(browser, "local-window", listRunning, browserActor);
    const pickedUp = await service.execute(
      browser,
      "local-window",
      { kind: "attach", projectId, terminalId },
      browserActor,
    );

    expect(reaching).toMatchObject({ shells: [{ terminalId }] });
    expect(refusal(notReaching)).toBe("unauthorized");
    expect(refusal(pickedUp)).toBe("unauthorized");
  });

  it("lets that device attach to a shell another device opened, read recent output and type", async () => {
    const { service, terminals, journal } = people();
    await service.execute(phone, "local-window", start(), phoneActor);
    await service.execute(
      phone,
      "local-window",
      { kind: "write", projectId, terminalId, data: "bun run build\r" },
      phoneActor,
    );

    const attached = await service.execute(
      browser,
      "local-window",
      { kind: "attach", projectId, terminalId },
      browserActor,
    );
    const typed = await service.execute(
      browser,
      "local-window",
      { kind: "write", projectId, terminalId, data: "q" },
      browserActor,
    );
    const read = await service.execute(
      phone,
      "local-window",
      { kind: "read-output", projectId, terminalId, afterCharacters: 14 },
      phoneActor,
    );
    const stopped = await service.execute(
      browser,
      "local-window",
      { kind: "stop", projectId, terminalId },
      browserActor,
    );

    expect(attached).toMatchObject({
      kind: "project-terminal",
      terminal: { state: "running" },
      output: { text: "bun run build\r", replace: false },
    });
    expect(typed.kind).toBe("project-terminal");
    expect(read).toMatchObject({ output: { text: "q" } });
    expect(terminals.writes).toEqual(["bun run build\r", "q"]);
    expect(stopped).toMatchObject({ terminal: { state: "interrupted" } });
    // The journal names who opened the shell and who stopped it.
    expect(
      journal
        .replay(decodeReplayCursor({ afterSequence: 0, limit: 100 }))
        .filter((event) => event.aggregateType === "project-terminal")
        .map((event) => event.actor),
    ).toEqual([phoneActor, browserActor]);
  });

  it("ends a shell when the device that opened it is revoked, while another device is attached", async () => {
    const revoked = new Set<string>();
    const { service, terminals, events } = people({ revoked: () => revoked });
    await service.execute(phone, "local-window", start(), phoneActor);
    await service.execute(
      browser,
      "local-window",
      { kind: "attach", projectId, terminalId },
      browserActor,
    );

    revoked.add(phoneId);
    const watching = await service.execute(
      browser,
      "local-window",
      { kind: "read-output", projectId, terminalId, afterCharacters: 0 },
      browserActor,
    );

    expect(refusal(watching)).toBe("authority-revoked");
    expect(terminals.terminated).toEqual([ids.terminal]);
    expect(events().at(-1)).toMatchObject({
      name: "checkout.project-terminal-ended@1",
      payload: { reason: "authority-revoked" },
    });
    expect(await service.execute(browser, "local-window", listRunning, browserActor)).toMatchObject(
      { shells: [] },
    );
  });

  it("keeps a shell running when a device that only picked it up is revoked", async () => {
    const revoked = new Set<string>();
    const { service, terminals } = people({ revoked: () => revoked });
    await service.execute(windowId, "local-window", start());
    await service.execute(
      browser,
      "local-window",
      { kind: "attach", projectId, terminalId },
      browserActor,
    );

    revoked.add(browserId);
    await service.settleAuthorities();
    const after = await service.execute(
      browser,
      "local-window",
      { kind: "write", projectId, terminalId, data: "rm -rf .\r" },
      browserActor,
    );

    expect(refusal(after)).toBe("unauthorized");
    expect(terminals.writes).toEqual([]);
    expect(terminals.terminated).toEqual([]);
  });

  it("refuses a device below Full, a hub member and an agent grant", async () => {
    // The route resolves each of these as a remote device, never as the
    // person; the scope it holds is one no person-paired rule answers for.
    const guest = decodeWindowId("90000000-0000-4000-8000-0000000000d9");
    const { service, terminals } = people({ access: () => true });
    await service.execute(windowId, "local-window", start());

    for (const command of [
      listRunning,
      { kind: "attach", projectId, terminalId },
      { kind: "read-output", projectId, terminalId, afterCharacters: 0 },
      { kind: "write", projectId, terminalId, data: "id\r" },
      { kind: "resize", projectId, terminalId, columns: 80, rows: 24 },
      { kind: "stop", projectId, terminalId },
    ] satisfies ReadonlyArray<ProjectTerminalCommand>) {
      expect(refusal(await service.execute(guest, "remote-device", command))).toBe("unauthorized");
    }
    expect(terminals.writes).toEqual([]);
    expect(terminals.resizes).toEqual([]);
    expect(terminals.terminated).toEqual([]);
  });

  it("sizes a shared shell to the one that typed last", async () => {
    const { service, terminals } = people();
    await service.execute(windowId, "local-window", start());
    const resize = (scope: WindowId, columns: number, rows: number) =>
      service.execute(scope, "local-window", {
        kind: "resize",
        projectId,
        terminalId,
        columns,
        rows,
      });
    const type = (scope: WindowId, data: string) =>
      service.execute(scope, "local-window", { kind: "write", projectId, terminalId, data });

    // The window opened it, so its size holds; a phone that only watches does
    // not resize it.
    await resize(windowId, 120, 40);
    expect((await resize(phone, 48, 30)).kind).toBe("project-terminal");
    expect(terminals.resizes).toEqual([[120, 40]]);

    // Typing from the phone makes the shell the phone's size.
    await type(phone, "l");
    expect(terminals.resizes).toEqual([
      [120, 40],
      [48, 30],
    ]);

    // The window's later size waits until the window types again.
    await resize(windowId, 100, 30);
    await resize(phone, 50, 28);
    expect(terminals.resizes.at(-1)).toEqual([50, 28]);
    await type(windowId, "s");
    expect(terminals.resizes.at(-1)).toEqual([100, 30]);
  });

  it("sends the shell only the answer of whoever typed last when a program questions the terminal, and never counts an answer as typing", async () => {
    const { service, terminals } = people();
    await service.execute(windowId, "local-window", start());
    const send = (scope: WindowId, data: string) =>
      service.execute(scope, "local-window", { kind: "write", projectId, terminalId, data });
    await service.execute(phone, "local-window", {
      kind: "resize",
      projectId,
      terminalId,
      columns: 48,
      rows: 30,
    });
    const before = terminals.writes.length;

    // A program asks where the cursor is and what the terminal is. The
    // window's view and the phone's each answer for themselves.
    const answers = "\u001b[12;1R\u001b[?62;4c";
    expect((await send(phone, answers)).kind).toBe("project-terminal");
    await send(windowId, answers);

    expect(terminals.writes.slice(before)).toEqual([answers]);
    expect(terminals.resizes).toEqual([]);

    // A key the phone really pressed (Shift+F3 ends as a cursor report does)
    // is typing: it reaches the shell and the shell takes the phone's size.
    await send(phone, "\u001b[1;2R");
    expect(terminals.writes.at(-1)).toBe("\u001b[1;2R");
    expect(terminals.resizes).toEqual([[48, 30]]);
  });

  it("keeps a saved action's run and a server Project's shell with the window that opened them", async () => {
    const actionId = "93000000-0000-4000-8000-0000000000a2";
    const local = people({
      projects: new Map([
        [
          ids.project,
          project({
            actions: [{ id: actionId, name: "Dev", command: "bun run dev", directory: "." }],
          }),
        ],
      ]),
    });
    const run = await local.service.execute(
      windowId,
      "local-window",
      decodeProjectTerminalCommand({ ...start(), kind: "start-action", actionId }),
    );
    expect(run.kind).toBe("project-terminal");

    const onServer = harness({
      projects: new Map(),
      access: () => true,
      serverProject: () => ({
        mode: "code",
        bindingRevisionId: decodeBindingRevisionId("00000000-0000-4000-8000-000000000077"),
        login: () => ({ command: "ssh", args: ["web"], environment: {} }),
      }),
      personPairedDevice: (scope) => names.has(scope),
    });
    await onServer.service.execute(windowId, "local-window", start());

    for (const f of [local, onServer]) {
      expect(await f.service.execute(phone, "local-window", listRunning, phoneActor)).toMatchObject(
        { kind: "project-shells-running", shells: [] },
      );
      expect(
        refusal(
          await f.service.execute(
            phone,
            "local-window",
            { kind: "attach", projectId, terminalId },
            phoneActor,
          ),
        ),
      ).toBe("unauthorized");
      expect(
        (
          await f.service.execute(windowId, "local-window", {
            kind: "attach",
            projectId,
            terminalId,
          })
        ).kind,
      ).toBe("project-terminal");
    }
  });
});

describe("a server Project's terminal", () => {
  const serverRevision = "90000000-0000-4000-8000-0000000000aa";
  const login = { command: "ssh", args: ["-tt", "--", "web1"], environment: {} };
  const onServer = (registered: { value: boolean } = { value: true }) => {
    const serverProjectId = { value: true };
    return {
      registered,
      serverProjectId,
      setup: harness({
        projects: new Map(),
        serverProject: (id) =>
          String(id) === ids.project && serverProjectId.value
            ? {
                mode: "code" as const,
                bindingRevisionId: decodeBindingRevisionId(serverRevision),
                login: () => (registered.value ? login : undefined),
              }
            : undefined,
      }),
    };
  };

  it("logs in on the server with nothing of this host's and records the shell", async () => {
    const { service, terminals, events } = onServer().setup;

    const result = await service.execute(windowId, "local-window", start());

    expect(result).toMatchObject({
      kind: "project-terminal",
      terminal: { state: "running", posture: "full-access" },
    });
    expect(terminals.launches).toHaveLength(1);
    const launch = terminals.launches[0];
    expect(launch?.server).toEqual(login);
    expect(launch?.credentialReferences).toEqual([]);
    expect(launch?.extraFolders).toBeUndefined();
    expect(launch?.launcher).toBeUndefined();
    expect(events()).toEqual([
      {
        name: "checkout.project-terminal-started@1",
        payload: expect.objectContaining({
          projectId: ids.project,
          bindingRevisionId: serverRevision,
          posture: "full-access",
        }),
      },
    ]);
  });

  it("starts no shell for another folder, a paired device, another window, or a server that left the registry", async () => {
    const { setup, registered } = onServer();
    const { service, terminals } = setup;

    expect(
      refusal(
        await service.execute(windowId, "local-window", { ...start(), folder: "/srv/other" }),
      ),
    ).toBe("unavailable");
    expect(refusal(await service.execute(windowId, "remote-device", start()))).toBe("unauthorized");
    expect(refusal(await service.execute(otherWindowId, "local-window", start()))).toBe(
      "unauthorized",
    );
    registered.value = false;
    expect(refusal(await service.execute(windowId, "local-window", start()))).toBe("unavailable");
    expect(terminals.launches).toEqual([]);
  });

  it("opens beside a local Project's pane and ends its reach once its own pane closes", async () => {
    const localLead = decodeProjectId("90000000-0000-4000-8000-0000000000b1");
    const base = defaultWindowWorkspace(windowId);
    const lead = base.layouts.code;
    if (lead.kind !== "pane") throw new Error("expected the default single pane");
    const leadContext = contextKeyForProject("code", LOCAL_HOST_ID, localLead, "/local-repo");
    const alone: WindowWorkspace = {
      ...base,
      contextByMode: { ...base.contextByMode, code: leadContext },
    };
    // A server Project's pane holds no folder on this host: its context has no bound root.
    const beside: WindowWorkspace = {
      ...alone,
      layouts: {
        ...alone.layouts,
        code: {
          kind: "split",
          nodeId: decodeLayoutNodeId("90000000-0000-4000-8000-0000000000c1"),
          orientation: "horizontal",
          ratio: 0.5,
          first: lead,
          second: {
            kind: "pane",
            nodeId: decodeLayoutNodeId("90000000-0000-4000-8000-0000000000c2"),
            paneId: decodePaneId("90000000-0000-4000-8000-0000000000c3"),
            surface: decodeWorkspaceTab({
              kind: "project",
              id: "90000000-0000-4000-8000-0000000000c4",
              projectId: ids.project,
              mode: "code",
              title: "Server Project",
            }),
            context: { host: LOCAL_HOST_ID, mode: "code", projectId, boundRoot: null },
          },
        },
      },
    };
    let shown = beside;
    const { service, terminals } = harness({
      projects: new Map(),
      serverProject: (id) =>
        String(id) === ids.project
          ? {
              mode: "code" as const,
              bindingRevisionId: decodeBindingRevisionId(serverRevision),
              login: () => login,
            }
          : undefined,
      access: (window, id) =>
        window === ids.window &&
        windowCanAccessCheckoutProject({
          workspace: shown,
          projectId: decodeProjectId(id),
          hasActiveCheckoutProject: () => true,
        }),
    });

    const started = await service.execute(windowId, "local-window", start());
    shown = alone;
    const typed = await service.execute(windowId, "local-window", {
      kind: "write",
      projectId,
      terminalId,
      data: "ls\r",
    });

    expect(started.kind).toBe("project-terminal");
    expect(terminals.launches[0]?.server).toEqual(login);
    expect(refusal(typed)).toBe("unauthorized");
  });

  it("types no saved action and suggests none there", async () => {
    const { service, terminals } = onServer().setup;
    await service.execute(windowId, "local-window", start());

    const ran = await service.execute(windowId, "local-window", {
      kind: "run-action",
      projectId,
      terminalId,
      actionId: "92000000-0000-4000-8000-000000000001",
    } as ProjectTerminalCommand);
    const suggested = await service.execute(windowId, "local-window", {
      kind: "suggest-actions",
      projectId,
    });

    expect(refusal(ran)).toBe("unavailable");
    expect(refusal(suggested)).toBe("unavailable");
    expect(terminals.writes).toEqual([]);
  });

  it("ends the shell when the person removes the server Project", async () => {
    const { setup, serverProjectId } = onServer();
    const { service, terminals, events } = setup;
    await service.execute(windowId, "local-window", start());

    serverProjectId.value = false;
    await service.settleProject(projectId);

    expect(terminals.terminated).toEqual([ids.terminal]);
    expect(events().at(-1)?.payload).toMatchObject({
      kind: "project-terminal-ended",
      reason: "authority-revoked",
    });
  });

  it("ends the shell on removal even while the catalog still lists the Project", async () => {
    const { service, terminals, events } = onServer().setup;
    await service.execute(windowId, "local-window", start());

    await service.revokeProject(projectId);

    expect(terminals.terminated).toEqual([ids.terminal]);
    expect(events().at(-1)?.payload).toMatchObject({
      kind: "project-terminal-ended",
      reason: "authority-revoked",
    });
  });

  it("keeps a running shell when its server Project is settled unchanged", async () => {
    const { service, terminals } = onServer().setup;
    await service.execute(windowId, "local-window", start());

    await service.settleProject(projectId);

    expect(terminals.terminated).toEqual([]);
  });
});

describe("a person's terminal in a server folder Project", () => {
  function workServer() {
    const state = { tools: true, strict: true, registered: true, bound: true };
    const login = { command: "ssh", args: ["-tt", "--", "work-host"], environment: {} };
    const setup = harness({
      projects: new Map(),
      access: (window, id) => state.bound && window === ids.window && id === ids.project,
      serverProject: () => ({
        mode: "work" as const,
        developerTools: state.tools,
        strict: state.strict,
        current: () => state.registered,
        bindingRevisionId: decodeBindingRevisionId(ids.revision),
        login: () => (state.registered ? login : undefined),
      }),
    });
    return { ...setup, state, login };
  }

  it("opens the person's SSH shell in the bound folder Project and accepts their input", async () => {
    const { service, terminals, login, events } = workServer();
    const opened = await service.execute(windowId, "local-window", start());
    expect(opened).toMatchObject({
      kind: "project-terminal",
      terminal: { posture: "full-access", state: "running" },
    });
    expect(terminals.launches[0]).toMatchObject({ server: login, credentialReferences: [] });
    expect(terminals.launches[0]?.extraFolders).toBeUndefined();
    expect(events()[0]?.payload).toMatchObject({ windowId, projectId });
    expect(
      await service.execute(windowId, "local-window", {
        kind: "write",
        projectId,
        terminalId,
        data: "pwd\n",
      }),
    ).toMatchObject({ kind: "project-terminal" });
    expect(terminals.writes).toEqual(["pwd\n"]);
  });

  it("starts a server folder Project's shell with Developer tools off, and refuses it under Strict until the switch is on", async () => {
    const { service, terminals, state } = workServer();
    state.tools = false;
    expect(await service.execute(windowId, "local-window", start())).toMatchObject({
      kind: "project-terminal-refused",
      message: expect.stringContaining("Strict"),
    });
    expect(terminals.launches).toEqual([]);

    state.strict = false;
    expect(await service.execute(windowId, "local-window", start())).toMatchObject({
      kind: "project-terminal",
      terminal: { state: "running" },
    });
    expect(terminals.launches).toHaveLength(1);

    // Turning Strict on retires the shell, as hiding the switch does.
    state.strict = true;
    await service.settleAuthorities();
    expect(terminals.terminated).toEqual([ids.terminal]);
  });

  it("still checks the window, the binding and the login of a server Work shell outside Strict", async () => {
    for (const withdrawn of ["registered", "bound"] as const) {
      const { service, terminals, state } = workServer();
      state.tools = false;
      state.strict = false;
      state[withdrawn] = false;
      expect(await service.execute(windowId, "local-window", start())).toMatchObject({
        kind: "project-terminal-refused",
      });
      expect(terminals.launches).toEqual([]);
    }
  });

  it("starts no Work SSH shell with hidden tools or a supplied folder or task context", async () => {
    const { service, terminals, state } = workServer();
    state.tools = false;
    expect(await service.execute(windowId, "local-window", start())).toMatchObject({
      kind: "project-terminal-refused",
    });
    state.tools = true;
    for (const command of [
      { ...start(), folder: "/srv/another" },
      decodeProjectTerminalCommand({
        ...start(),
        folderThreadId: "94000000-0000-4000-8000-000000000003",
      }),
    ])
      expect(await service.execute(windowId, "local-window", command)).toMatchObject({
        kind: "project-terminal-refused",
      });
    expect(terminals.launches).toEqual([]);
  });

  it.each(["tools", "registered", "bound"] as const)(
    "ends only the owned SSH session when %s authority is withdrawn",
    async (authority) => {
      const { service, terminals, state } = workServer();
      await service.execute(windowId, "local-window", start());
      state[authority] = false;
      await service.settleAuthorities();
      expect(terminals.terminated).toEqual([ids.terminal]);
      expect(service.reaches(windowId, projectId, terminalId)).toBe(false);
      expect(
        await service.execute(windowId, "local-window", {
          kind: "write",
          projectId,
          terminalId,
          data: "echo forbidden\n",
        }),
      ).toMatchObject({ kind: "project-terminal-refused" });
      expect(terminals.writes).toEqual([]);
    },
  );

  it("refuses a stale Work launch after SSH acquisition and joins its owned session", async () => {
    const { service, terminals, state } = workServer();
    const launch = terminals.launch;
    terminals.launch = async (request) => {
      expect(request.admit?.()).toBe(true);
      const result = await launch(request);
      state.tools = false;
      await service.settleAuthorities();
      return result;
    };
    expect(await service.execute(windowId, "local-window", start())).toMatchObject({
      kind: "project-terminal-refused",
      reason: "authority-revoked",
    });
    expect(terminals.terminated).toEqual([ids.terminal]);
  });

  it("cancels an owned pending SSH start and refuses another window's guessed stop", async () => {
    const { service, terminals } = workServer();
    const launch = terminals.launch;
    terminals.launch = async (request) => {
      expect(
        await service.execute(otherWindowId, "local-window", {
          kind: "stop",
          projectId,
          terminalId,
        }),
      ).toMatchObject({
        kind: "project-terminal-refused",
        reason: "unauthorized",
      });
      expect(request.admit?.()).toBe(true);
      expect(
        await service.execute(windowId, "local-window", {
          kind: "stop",
          projectId: decodeProjectId(ids.otherProject),
          terminalId,
        }),
      ).toMatchObject({
        kind: "project-terminal-refused",
        reason: "unauthorized",
      });
      expect(
        await service.execute(windowId, "remote-device", { kind: "stop", projectId, terminalId }),
      ).toMatchObject({
        kind: "project-terminal-refused",
        reason: "unauthorized",
      });
      expect(
        await service.execute(windowId, "local-window", { kind: "stop", projectId, terminalId }),
      ).toMatchObject({
        kind: "project-terminal",
        terminal: { uncertainty: "server-stop-unconfirmed" },
      });
      expect(request.admit?.()).toBe(false);
      return launch(request);
    };
    expect(await service.execute(windowId, "local-window", start())).toMatchObject({
      kind: "project-terminal-refused",
      reason: "authority-revoked",
    });
    expect(terminals.terminated).toEqual([ids.terminal]);
  });

  it("reports a dropped Work SSH connection without replaying it", async () => {
    const { service, terminals, events } = workServer();
    await service.execute(windowId, "local-window", start());
    terminals.exit(ids.terminal, 255);
    expect(
      await service.execute(windowId, "local-window", { kind: "attach", projectId, terminalId }),
    ).toMatchObject({
      kind: "project-terminal",
      terminal: { state: "interrupted", uncertainty: "server-transport-lost" },
    });
    expect(events().at(-1)?.payload).toMatchObject({ reason: "transport-lost", exitCode: 255 });
    expect(terminals.launches).toHaveLength(1);
  });

  it("classifies a dropped Work SSH connection before the observer reports it", async () => {
    const { service, terminals } = workServer();
    await service.execute(windowId, "local-window", start());
    terminals.exitWithoutEmission(255);

    expect(
      await service.execute(windowId, "local-window", { kind: "attach", projectId, terminalId }),
    ).toMatchObject({
      kind: "project-terminal",
      terminal: { state: "interrupted", uncertainty: "server-transport-lost" },
    });
    expect(terminals.launches).toHaveLength(1);
  });
});

it("runs a preparation recipe through its once-only setup lifecycle in a managed checkout", async () => {
  const actionId = "93000000-0000-4000-8000-000000000001";
  const f = harness({
    projects: new Map([
      [
        ids.project,
        project({
          actions: [
            {
              id: actionId,
              name: "Prepare",
              command: "printf ready",
              directory: ".",
              preparesWorktrees: true,
            },
          ],
        }),
      ],
    ]),
    resolveActionCheckout: async () => ({
      root: "/worktrees/child",
      receiptId: ids.terminal,
      executionPolicy: "approval-gated",
      current: () => true,
    }),
  });
  const result = await f.service.execute(
    windowId,
    "local-window",
    decodeProjectTerminalCommand({
      kind: "start-action",
      projectId,
      actionId,
      terminalId: ids.secondTerminal,
      columns: 80,
      rows: 24,
      thread: {
        threadId: "94000000-0000-4000-8000-000000000001",
        checkoutId: "94000000-0000-4000-8000-000000000002",
      },
    }),
  );
  expect(result).toMatchObject({
    kind: "project-terminal-refused",
    message: expect.stringContaining("Worktrees"),
  });
  expect(f.terminals.launches).toHaveLength(0);
  f.connection.close();
});

it("starts a Work terminal in its task folder and refuses a withdrawn task without fallback", async () => {
  let current = true;
  const f = harness({
    projects: new Map([[ids.project, project({ type: "work" })]]),
    resolveActionFolderThread: async () =>
      current
        ? {
            root: "/approved/notes/subfolder",
            executionPolicy: "approval-gated",
            current: () => current,
            active: () => current,
          }
        : undefined,
  });
  try {
    const command = decodeProjectTerminalCommand({
      ...start(),
      folderThreadId: "94000000-0000-4000-8000-000000000001",
    });
    expect(await f.service.execute(windowId, "local-window", command)).toMatchObject({
      kind: "project-terminal",
    });
    expect(f.terminals.launches[0]).toMatchObject({ cwd: "/approved/notes/subfolder" });
    current = false;
    expect(f.terminals.launches[0]?.admit?.()).toBe(false);
    await f.service.settleAuthorities();
    expect(f.terminals.terminated).toContain(ids.terminal);
    expect(
      await f.service.execute(
        windowId,
        "local-window",
        decodeProjectTerminalCommand({
          ...start({ terminalId: ids.secondTerminal }),
          folderThreadId: "94000000-0000-4000-8000-000000000001",
        }),
      ),
    ).toMatchObject({ kind: "project-terminal-refused" });
    expect(f.terminals.launches).toHaveLength(1);
  } finally {
    f.connection.close();
  }
});

describe("provider terminal with a folder grant", () => {
  const folderThreadId = decodeThreadId("94000000-0000-4000-8000-000000000001");
  function providerHarness(
    options: {
      readonly strict?: boolean | ProjectTerminalServiceOptions["strict"];
      readonly executionPolicy?: "approval-gated" | "full-access" | "plan";
      readonly fullAccessSandbox?: boolean;
      readonly network?: ConstructorParameters<typeof ProjectTerminalService>[0]["network"];
    } = {},
  ) {
    const providerTerminal = vi.fn(
      (input: {
        readonly folderThreadId: string;
        readonly shell: string;
        readonly strict: boolean;
        readonly sandboxPolicySelected: boolean;
      }): ProviderTerminalLaunch => ({
        status: "resolved",
        name: "Google Antigravity",
        command: "exec '/opt/tools/agy'",
        environment: {
          GEMINI_HOME: "/Users/person/.gemini",
          ...(input.sandboxPolicySelected ? { AGY_CLI_DISABLE_AUTO_UPDATE: "1" } : {}),
        },
      }),
    );
    const f = harness({
      // Under a sandbox policy the service reads every folder from disk, so
      // that run's Project root is the task's own folder.
      ...(options.network === undefined
        ? {}
        : { network: options.network, resolveRoot: async () => "/approved/notes" }),
      projects: new Map([[ids.project, project({ type: "work" })]]),
      access: () => true,
      shell: "/bin/zsh",
      ...(options.strict === undefined ? {} : { strict: options.strict }),
      providerTerminal,
      resolveActionFolderThread: async () => ({
        root: "/approved/notes",
        executionPolicy: options.executionPolicy ?? "approval-gated",
        ...(options.fullAccessSandbox === undefined
          ? {}
          : { fullAccessSandbox: options.fullAccessSandbox }),
        current: () => true,
        active: () => true,
      }),
    });
    return { ...f, providerTerminal };
  }
  const providerStart = (overrides: Readonly<Record<string, unknown>> = {}) =>
    decodeProjectTerminalCommand({
      ...start(),
      folderThreadId,
      program: "provider",
      ...overrides,
    });

  it("opens the thread's provider program with its account environment in the bound folder", async () => {
    const f = providerHarness();
    try {
      expect(await f.service.execute(windowId, "local-window", providerStart())).toMatchObject({
        kind: "project-terminal",
        terminal: { state: "running" },
      });
      // No Strict value reads as Strict, so the program gets the guarded environment.
      expect(f.providerTerminal).toHaveBeenCalledWith({
        folderThreadId,
        shell: "/bin/zsh",
        strict: true,
        sandboxPolicySelected: false,
      });
      expect(f.terminals.launches[0]).toMatchObject({
        command: "exec '/opt/tools/agy'",
        environment: { GEMINI_HOME: "/Users/person/.gemini" },
        cwd: "/approved/notes",
        executionPolicy: "approval-gated",
      });
      // Under Strict it stays confined as the task's terminals are.
      expect(f.terminals.launches[0]).not.toHaveProperty("strict", false);
    } finally {
      f.connection.close();
    }
  });

  it("rechecks the owning thread's Strict setting without using it in a different window", async () => {
    let enabled = true;
    const f = providerHarness({
      strict: (owner) =>
        owner.projectId === projectId && owner.folderThreadId === folderThreadId && enabled,
    });
    try {
      expect(await f.service.execute(windowId, "local-window", providerStart())).toMatchObject({
        kind: "project-terminal",
        terminal: { state: "running" },
      });
      expect(f.providerTerminal).toHaveBeenCalledWith(
        expect.objectContaining({ folderThreadId, strict: true }),
      );
      expect(f.service.strictFor(windowId, projectId, terminalId)).toBe(true);
      expect(f.service.strictFor(otherWindowId, projectId, terminalId)).toBe(false);
      enabled = false;
      expect(f.service.strictFor(windowId, projectId, terminalId)).toBe(false);
    } finally {
      f.connection.close();
    }
  });

  it("keeps the provider program's terminal with the window that opened it, and names it to no other", async () => {
    const f = providerHarness();
    try {
      await f.service.execute(windowId, "local-window", providerStart());

      expect(
        await f.service.execute(otherWindowId, "local-window", { kind: "list-running", projectId }),
      ).toMatchObject({ kind: "project-shells-running", shells: [] });
      expect(
        refusal(
          await f.service.execute(otherWindowId, "local-window", {
            kind: "write",
            projectId,
            terminalId,
            data: "hello\r",
          }),
        ),
      ).toBe("unauthorized");
      expect(f.terminals.writes).toEqual([]);
      expect(f.service.reaches(windowId, projectId, terminalId)).toBe(true);
      expect(f.service.reaches(otherWindowId, projectId, terminalId)).toBe(false);
    } finally {
      f.connection.close();
    }
  });

  it("journals that the terminal ran the task's provider program and tells a Zen card so, while a plain terminal records none", async () => {
    const f = providerHarness();
    const plain = providerHarness();
    try {
      await f.service.execute(windowId, "local-window", providerStart());
      await plain.service.execute(
        windowId,
        "local-window",
        decodeProjectTerminalCommand({ ...start(), folderThreadId }),
      );
      expect(f.events()[0]).toMatchObject({
        name: "checkout.project-terminal-started@1",
        payload: { kind: "project-terminal-started", program: "provider" },
      });
      expect(plain.events()[0]?.payload).not.toHaveProperty("program");
      const terminalId = decodeCodeTerminalId(ids.terminal);
      expect(f.service.program(terminalId)).toBe("provider");
      // The card names the program this start resolved, not the task's later one.
      expect(f.service.programName(terminalId)).toBe("Google Antigravity");
      expect(plain.service.program(terminalId)).toBeUndefined();
      expect(plain.service.programName(terminalId)).toBeUndefined();
    } finally {
      f.connection.close();
      plain.connection.close();
    }
  });

  it("runs the Work provider terminal unconfined outside Strict, as the task's turns run, and confined where the task keeps its sandbox", async () => {
    const outside = providerHarness({ strict: false });
    const kept = providerHarness({
      strict: false,
      executionPolicy: "full-access",
      fullAccessSandbox: true,
    });
    try {
      await outside.service.execute(windowId, "local-window", providerStart());
      expect(outside.terminals.launches[0]).toMatchObject({
        command: "exec '/opt/tools/agy'",
        strict: false,
        // The task's own level, not the Full access a plain terminal takes outside Strict.
        executionPolicy: "approval-gated",
      });
      await kept.service.execute(windowId, "local-window", providerStart());
      expect(kept.terminals.launches[0]).toMatchObject({ command: "exec '/opt/tools/agy'" });
      expect(kept.terminals.launches[0]).not.toHaveProperty("strict", false);
    } finally {
      outside.connection.close();
      kept.connection.close();
    }
  });

  it("gives the Work provider program the guarded environment when it starts under a chosen sandbox policy", async () => {
    const selection = {
      context: { root: "/approved/notes", sessionId: "provider-terminal-policy" },
      policy: { filesystem: { readWriteRoots: [] } },
    } as unknown as SandboxPolicySelection;
    configureSandboxRestrictionsAuthority({
      validateSelection: () => true,
      registerCleanup: () => () => undefined,
      storageDirectory: () => undefined,
      beginTurn: () => ({
        status: "admitted",
        turn: { selection, summary: "", current: () => true, end: () => undefined },
      }),
      active: () => undefined,
      deny: () => undefined,
    });
    const f = providerHarness({
      strict: false,
      network: { start: async () => ({ status: "unrouted" }) } as unknown as NonNullable<
        ConstructorParameters<typeof ProjectTerminalService>[0]["network"]
      >,
    });
    try {
      await f.service.execute(windowId, "local-window", providerStart());
      expect(f.terminals.launches[0]?.environment).toMatchObject({
        AGY_CLI_DISABLE_AUTO_UPDATE: "1",
      });
      expect(f.terminals.launches[0]).not.toHaveProperty("strict", false);
    } finally {
      configureSandboxRestrictionsAuthority(undefined);
      f.connection.close();
    }
  });

  it("starts nothing when the provider is switched off while a chosen sandbox policy is prepared", async () => {
    const ended = vi.fn();
    const selection = {
      context: { root: "/approved/notes", sessionId: "provider-terminal-policy" },
      policy: { filesystem: { readWriteRoots: [] } },
    } as unknown as SandboxPolicySelection;
    configureSandboxRestrictionsAuthority({
      validateSelection: () => true,
      registerCleanup: () => () => undefined,
      storageDirectory: () => undefined,
      beginTurn: () => ({
        status: "admitted",
        turn: { selection, summary: "", current: () => true, end: ended },
      }),
      active: () => undefined,
      deny: () => undefined,
    });
    const f = providerHarness({
      strict: false,
      network: { start: async () => ({ status: "unrouted" }) } as unknown as NonNullable<
        ConstructorParameters<typeof ProjectTerminalService>[0]["network"]
      >,
    });
    const resolve = f.providerTerminal.getMockImplementation();
    f.providerTerminal.mockImplementation((input) =>
      input.sandboxPolicySelected || resolve === undefined
        ? { status: "refused", message: "This thread's provider is switched off." }
        : resolve(input),
    );
    try {
      expect(await f.service.execute(windowId, "local-window", providerStart())).toMatchObject({
        kind: "project-terminal-refused",
        reason: "unavailable",
        message: "This thread's provider is switched off.",
      });
      expect(f.terminals.launches).toHaveLength(0);
      expect(ended).toHaveBeenCalled();
    } finally {
      configureSandboxRestrictionsAuthority(undefined);
      f.connection.close();
    }
  });

  it("refuses a provider terminal for a remote session, a Plan task, and a Project terminal with no task", async () => {
    const f = providerHarness();
    const plan = providerHarness({ executionPolicy: "plan" });
    try {
      expect(await f.service.execute(windowId, "remote-device", providerStart())).toMatchObject({
        kind: "project-terminal-refused",
        reason: "unauthorized",
      });
      expect(
        await f.service.execute(
          windowId,
          "local-window",
          decodeProjectTerminalCommand({ ...start(), program: "provider" }),
        ),
      ).toMatchObject({ kind: "project-terminal-refused" });
      expect(await plan.service.execute(windowId, "local-window", providerStart())).toMatchObject({
        kind: "project-terminal-refused",
      });
      expect(f.providerTerminal).not.toHaveBeenCalled();
      expect(plan.providerTerminal).not.toHaveBeenCalled();
      expect(f.terminals.launches).toHaveLength(0);
      expect(plan.terminals.launches).toHaveLength(0);
    } finally {
      f.connection.close();
      plan.connection.close();
    }
  });

  it("starts nothing when the task's provider has no program to open", async () => {
    const f = providerHarness();
    f.providerTerminal.mockReturnValueOnce({
      status: "refused",
      message: "This thread's provider has no command-line program Octant can open.",
    });
    try {
      expect(await f.service.execute(windowId, "local-window", providerStart())).toMatchObject({
        kind: "project-terminal-refused",
        reason: "unavailable",
      });
      expect(f.terminals.launches).toHaveLength(0);
    } finally {
      f.connection.close();
    }
  });
});

it("evicts the oldest exited terminal owners beyond the retention limit", async () => {
  const f = harness();
  try {
    const total = MAX_RETAINED_ENDED_TERMINALS + 2;
    const idsList: string[] = [];
    for (let index = 0; index < total; index += 1) {
      const id = `95000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`;
      idsList.push(id);
      const started = await f.service.execute(windowId, "local-window", start({ terminalId: id }));
      expect(started.kind).toBe("project-terminal");
      f.terminals.exit(id, 0);
    }
    const oldestId = decodeCodeTerminalId(idsList[0] ?? "");
    const newestId = decodeCodeTerminalId(idsList[idsList.length - 1] ?? "");
    expect(
      await f.service.execute(windowId, "local-window", {
        kind: "attach",
        projectId,
        terminalId: oldestId,
      }),
    ).toMatchObject({ kind: "project-terminal-refused", reason: "unavailable" });
    expect(
      await f.service.execute(windowId, "local-window", {
        kind: "attach",
        projectId,
        terminalId: newestId,
      }),
    ).toMatchObject({ kind: "project-terminal", terminal: { state: "exited" } });
  } finally {
    f.connection.close();
  }
});

it("disposes the terminal observer when a command exits before its launch receipt settles", async () => {
  const f = harness();
  const terminals = new TerminalService({
    port: {
      start: () => {
        let onExitListener: ((event: { exitCode: number; signal?: number }) => void) | undefined;
        let resolveReceipt: (() => void) | undefined;
        const receiptReady = new Promise<void>((resolve) => {
          resolveReceipt = resolve;
        });
        return {
          write: () => undefined,
          resize: () => undefined,
          close: async () => undefined,
          onData: () => () => undefined,
          onExit: (listener) => {
            onExitListener = listener;
            queueMicrotask(() => {
              onExitListener?.({ exitCode: 0 });
              resolveReceipt?.();
            });
            return () => undefined;
          },
          pause: () => undefined,
          resume: () => undefined,
          receiptReady,
        };
      },
    },
    inheritedEnvironment: {},
    credentials: { resolve: async () => "" },
  });
  const service = new ProjectTerminalService({
    terminals,
    readProject: (id) => f.projects.get(String(id)),
    canAccessProject: () => true,
    resolveRoot: async () => root,
    suggestActions: async () => [],
    readRunning: () => [],
    journal: f.journal,
    actor,
    uuid: () => crypto.randomUUID(),
    clock: () => now,
    shell: () => "/bin/sh",
  });
  try {
    const total = MAX_RETAINED_ENDED_TERMINALS + 2;
    const idsList: string[] = [];
    for (let index = 0; index < total; index += 1) {
      const id = `96000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`;
      idsList.push(id);
      const started = await service.execute(windowId, "local-window", start({ terminalId: id }));
      expect(started).toMatchObject({
        kind: "project-terminal",
        terminal: { state: "exited", exitCode: 0 },
      });
    }
    const oldestId = idsList[0] ?? "";
    const newestId = idsList[idsList.length - 1] ?? "";
    // If the already-exited path leaked its TerminalService observer,
    // TerminalService.#forgetOldestEnded would retain the oldest record forever.
    expect(() => terminals.attach(oldestId)).toThrow("Terminal does not exist.");
    expect(terminals.attach(newestId).status).toBe("exited");
  } finally {
    service.close();
    f.connection.close();
  }
});
