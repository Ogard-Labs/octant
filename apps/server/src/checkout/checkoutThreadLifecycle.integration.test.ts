import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import {
  CheckoutThreadProjection,
  readCheckoutRuntimeWorkAggregateVersion,
} from "../persistence/checkoutThreadProjection";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  ActorId,
  CheckoutRuntimeWorkUpdated,
  decodeCodeCheckoutId,
  decodeCodeCheckoutIdentity,
  decodeCodeEvidenceReference,
  decodeCodeOperationId,
  decodeThreadWithCheckout,
  decodeThreadId,
  decodeProviderRuntimeEvent,
  type WindowId,
  type ProviderRuntimeEvent,
} from "@octant/contracts";
import { CodeOperationEventFrame } from "@octant/contracts/code-operation-events";
import { DeviceId, RemoteSessionId, decodeStableHostId } from "@octant/contracts/remote-access";
import type {
  ProviderDriver,
  ProviderConnection,
  ProviderSessionHandle,
} from "@octant/provider-sdk/driver";
import { Effect, Queue, Schema, Stream } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAuthenticatedProductDispatch } from "../authenticatedProductRoutes";
import { createRemoteDevicePrincipal } from "../clientPrincipal";
import { CodeProjectAccess } from "../codeProjectAccess";
import { createCheckoutThreadRouteHandler } from "../checkoutThreadRoutes";
import { WindowAuthorityStore } from "../windowAuthorityStore";
import { AggregateHeadsProjection } from "../persistence/aggregateHeadsProjection";
import { EventRegistry } from "../persistence/eventRegistry";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { ProjectionRegistry } from "../persistence/projection";
import { openSqlite } from "../persistence/sqlitePort";
import { CODE_OPERATION_EVENT_RECORDED } from "./codeOperationEventStore";
import { CHECKOUT_RUNTIME_WORK_UPDATED } from "./checkoutRuntimeWorkRecorder";
import { createFakeSandboxConfinement } from "../process/fakeSandboxConfinement";
import { GitMutationPort } from "./gitMutationPort";
import { GitObservationPort } from "./gitObservationPort";
import { RepositoryTestProcessPort } from "./repositoryTestProcessPort";
import { createCodeOperationRuntime } from "./codeOperationRuntime";
import { RepositoryTestDiscoveryService } from "./repositoryTestDiscoveryService";

const directories: string[] = [];
const now = "2026-07-21T14:00:00.000Z";
const windowId = "91000000-0000-4000-8000-000000000001" as WindowId;
const threadId = decodeThreadId("91000000-0000-4000-8000-000000000002");
const checkoutId = decodeCodeCheckoutId("91000000-0000-4000-8000-000000000003");

afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

describe("Code execution lifecycle", () => {
  it("runs terminal, tests, explicit Git delivery, idempotent PR creation, and restart replay", async () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-code-lifecycle-"));
    directories.push(directory);
    const requestedCheckoutRoot = join(directory, "checkout");
    const bareRemote = join(directory, "remote.git");
    execFileSync("git", ["init", "--bare", bareRemote]);
    execFileSync("git", ["init", "--initial-branch=feature/lifecycle", requestedCheckoutRoot]);
    const checkoutRoot = realpathSync(requestedCheckoutRoot);
    execFileSync("git", ["-C", checkoutRoot, "config", "user.name", "Octant Test"]);
    execFileSync("git", ["-C", checkoutRoot, "config", "user.email", "test@octant.local"]);
    writeFileSync(join(checkoutRoot, "README.md"), "initial\n");
    // A run is authorized against the definitions the server discovers, so the
    // checkout declares them the way a real repository does.
    mkdirSync(join(checkoutRoot, ".octant"));
    writeFileSync(
      join(checkoutRoot, ".octant", "tests.json"),
      JSON.stringify({
        version: 1,
        tests: [
          {
            id: "life",
            name: "Lifecycle",
            argv: [process.execPath, "-e", "console.log('passed')"],
            cwd: ".",
            environmentRefs: [],
            timeoutMs: 10_000,
            artifactPaths: [],
          },
          {
            id: "cancel",
            name: "Cancellable lifecycle",
            argv: [process.execPath, "-e", "setTimeout(() => {}, 10_000)"],
            cwd: ".",
            environmentRefs: [],
            timeoutMs: 12_000,
            artifactPaths: [],
          },
          {
            id: "shutdown",
            name: "Shutdown cleanup",
            argv: [process.execPath, "-e", "setTimeout(() => {}, 10_000)"],
            cwd: ".",
            environmentRefs: [],
            timeoutMs: 12_000,
            artifactPaths: [],
          },
        ],
      }),
    );
    execFileSync("git", ["-C", checkoutRoot, "add", "README.md", ".octant/tests.json"]);
    execFileSync("git", ["-C", checkoutRoot, "commit", "-m", "initial"]);
    execFileSync("git", ["-C", checkoutRoot, "remote", "add", "origin", bareRemote]);
    const initialOid = execFileSync("git", ["-C", checkoutRoot, "rev-parse", "HEAD"], {
      encoding: "utf8",
    }).trim();

    const discovered = await new RepositoryTestDiscoveryService().discover({
      checkoutId: String(checkoutId),
      rootPath: checkoutRoot,
    });
    const lifecycleTest = discovered.find((definition) => definition.name === "Lifecycle")!;
    const cancellableTest = discovered.find(
      (definition) => definition.name === "Cancellable lifecycle",
    )!;
    const shutdownTest = discovered.find((definition) => definition.name === "Shutdown cleanup")!;

    const database = join(directory, "events.sqlite3");
    const first = openJournal(database);
    const fixture = makeRuntime(first, checkoutRoot, initialOid);
    const terminal = await fixture.runtime.execute(windowId, {
      kind: "start-terminal",
      operationId: operationId(10),
      threadId,
      checkoutId,
      terminalId: "91000000-0000-4000-8000-000000000010",
      columns: 80,
      rows: 24,
      credentialRefs: [],
    });
    expect(terminal).toMatchObject({ kind: "terminal-state", state: "running" });

    const test = await fixture.runtime.execute(windowId, {
      kind: "run-repository-test",
      operationId: operationId(11),
      threadId,
      checkoutId,
      testRunId: "91000000-0000-4000-8000-000000000011",
      definition: lifecycleTest,
    });
    expect(test).toMatchObject({ kind: "repository-test-state", verdict: "passed" });

    const cancellableRunId = "91000000-0000-4000-8000-000000000019";
    const cancellable = fixture.runtime.execute(windowId, {
      kind: "run-repository-test",
      operationId: operationId(19),
      threadId,
      checkoutId,
      testRunId: cancellableRunId,
      definition: cancellableTest,
    });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(
      await fixture.runtime.execute(windowId, {
        kind: "cancel-repository-test",
        operationId: operationId(20),
        threadId,
        checkoutId,
        testRunId: cancellableRunId,
      }),
    ).toMatchObject({ kind: "repository-test-state", state: "interrupted" });
    expect(await cancellable).toMatchObject({
      kind: "repository-test-state",
      state: "interrupted",
    });

    // The Tests surface reads this back when it mounts, so a run that already
    // happened is shown instead of "Not run".
    expect(
      await fixture.runtime.readRepositoryTestStatus(windowId, threadId, checkoutId),
    ).toMatchObject({
      kind: "code-repository-test-status",
      threadId,
      checkoutId,
      result: {
        kind: "repository-test-state",
        state: "interrupted",
        testRunId: cancellableRunId,
      },
    });

    writeFileSync(join(checkoutRoot, "README.md"), "discard this edit\n");
    writeFileSync(join(checkoutRoot, "keep.txt"), "untracked work stays\n");
    const beforeDiscard = await fixture.runtime.execute(windowId, observeCommand(50));
    if (beforeDiscard.kind !== "git-observed") throw new Error("Git observation failed");
    const discard = {
      kind: "discard-git-changes",
      threadId,
      checkoutId,
      paths: ["README.md"],
      expectedStateToken: beforeDiscard.stateToken,
    } as const;
    writeFileSync(join(checkoutRoot, "README.md"), "a newer edit\n");
    expect(
      await fixture.runtime.execute(windowId, {
        ...discard,
        operationId: operationId(51),
        gitOperationId: operationId(151),
      }),
    ).toMatchObject({ kind: "git-mutation-state", state: "rejected", reason: "stale-state" });
    expect(readFileSync(join(checkoutRoot, "README.md"), "utf8")).toBe("a newer edit\n");
    const freshDiscard = await fixture.runtime.execute(windowId, observeCommand(52));
    if (freshDiscard.kind !== "git-observed") throw new Error("Git observation failed");
    expect(
      await fixture.runtime.execute(windowId, {
        ...discard,
        expectedStateToken: freshDiscard.stateToken,
        operationId: operationId(53),
        gitOperationId: operationId(153),
      }),
    ).toMatchObject({ kind: "git-mutation-state", mutation: "discard", state: "completed" });
    expect(readFileSync(join(checkoutRoot, "README.md"), "utf8")).toBe("initial\n");
    expect(readFileSync(join(checkoutRoot, "keep.txt"), "utf8")).toBe("untracked work stays\n");
    rmSync(join(checkoutRoot, "keep.txt"));

    writeFileSync(join(checkoutRoot, "README.md"), "delivered\n");
    const observed = await fixture.runtime.execute(windowId, observeCommand(12));
    expect(observed).toMatchObject({ kind: "git-observed", changedPaths: ["README.md"] });
    if (observed.kind !== "git-observed") throw new Error("Git observation failed");
    expect(
      await fixture.runtime.execute(windowId, {
        kind: "stage-git",
        operationId: operationId(13),
        threadId,
        checkoutId,
        gitOperationId: operationId(113),
        paths: ["README.md"],
        expectedStateToken: observed.stateToken,
      }),
    ).toMatchObject({ kind: "git-mutation-state", state: "completed" });
    const staged = await fixture.runtime.execute(windowId, observeCommand(14));
    if (staged.kind !== "git-observed") throw new Error("Staged observation failed");
    expect(
      await fixture.runtime.execute(windowId, {
        kind: "commit-git",
        operationId: operationId(15),
        threadId,
        checkoutId,
        gitOperationId: operationId(115),
        message: "deliver lifecycle",
        stagedSummary: staged.status.filter((entry) => entry.index !== " "),
        expectedStateToken: staged.stateToken,
      }),
    ).toMatchObject({ kind: "git-mutation-state", state: "completed" });
    const committed = await fixture.runtime.execute(windowId, observeCommand(16));
    if (committed.kind !== "git-observed" || committed.head.kind !== "branch") {
      throw new Error("Committed observation failed");
    }
    expect(
      await fixture.runtime.execute(windowId, {
        kind: "push-git",
        operationId: operationId(17),
        threadId,
        checkoutId,
        gitOperationId: operationId(117),
        remote: "origin",
        localRef: "refs/heads/feature/lifecycle",
        remoteRef: "refs/heads/feature/lifecycle",
        expectedHeadOid: committed.head.oid,
        expectedStateToken: committed.stateToken,
        confirmation: {
          remote: "origin",
          refspec: "refs/heads/feature/lifecycle:refs/heads/feature/lifecycle",
        },
        authorization: { kind: "full-access" },
      }),
    ).toMatchObject({ kind: "git-mutation-state", state: "completed" });

    const prCommand = {
      kind: "create-pull-request" as const,
      operationId: operationId(18),
      threadId,
      checkoutId,
      title: "Lifecycle delivery",
      body: "Verified locally.",
      idempotencyKey: "lifecycle-pr",
      authorization: { kind: "full-access" as const },
    };
    expect(await fixture.runtime.execute(windowId, prCommand)).toMatchObject({
      kind: "pull-request-state",
      state: "created",
      number: 42,
    });
    expect(await fixture.runtime.execute(windowId, prCommand)).toMatchObject({ number: 42 });
    expect(fixture.ensurePullRequest).toHaveBeenCalledOnce();

    const shutdownRun = fixture.runtime.execute(windowId, {
      kind: "run-repository-test",
      operationId: operationId(21),
      threadId,
      checkoutId,
      testRunId: "91000000-0000-4000-8000-000000000021",
      definition: shutdownTest,
    });
    await new Promise((resolve) => setTimeout(resolve, 100));
    await fixture.runtime.close();
    expect(await shutdownRun).toMatchObject({
      kind: "repository-test-state",
      state: "interrupted",
    });
    first.connection.close();
    const second = openJournal(database);
    const restarted = makeRuntime(second, checkoutRoot, committed.head.oid);
    const replay = await restarted.runtime.subscribe(
      windowId,
      threadId,
      prCommand.operationId,
      0,
      10,
    );
    expect(replay.at(-1)?.event).toMatchObject({
      kind: "operation-result",
      result: { kind: "pull-request-state", number: 42 },
    });
    // A reopened Tests surface after a restart reads the same result from the
    // journal rather than remembering it in the renderer.
    expect(
      await restarted.runtime.readRepositoryTestStatus(windowId, threadId, checkoutId),
    ).toMatchObject({
      kind: "code-repository-test-status",
      result: {
        kind: "repository-test-state",
        testRunId: "91000000-0000-4000-8000-000000000021",
      },
    });
    await restarted.runtime.close();
    second.connection.close();

    expect(
      execFileSync("git", ["--git-dir", bareRemote, "rev-parse", "refs/heads/feature/lifecycle"], {
        encoding: "utf8",
      }).trim(),
    ).toBe(committed.head.oid);
  });
});

describe("Rewinding a checkout thread on a real checkout", () => {
  it("rechecks a paired phone's request before folder rewind and lets it undo the restore", async () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-code-rewind-"));
    directories.push(directory);
    const requestedCheckoutRoot = join(directory, "checkout");
    execFileSync("git", ["init", "--initial-branch=feature/lifecycle", requestedCheckoutRoot]);
    const checkoutRoot = realpathSync(requestedCheckoutRoot);
    execFileSync("git", ["-C", checkoutRoot, "config", "user.name", "Octant Test"]);
    execFileSync("git", ["-C", checkoutRoot, "config", "user.email", "test@octant.local"]);
    writeFileSync(join(checkoutRoot, "README.md"), "initial\n");
    execFileSync("git", ["-C", checkoutRoot, "add", "README.md"]);
    execFileSync("git", ["-C", checkoutRoot, "commit", "-m", "initial"]);
    const headOid = execFileSync("git", ["-C", checkoutRoot, "rev-parse", "HEAD"], {
      encoding: "utf8",
    }).trim();
    const journal = openJournal(join(directory, "events.sqlite3"));
    let disconnect: AbortController | undefined;
    const fixture = makeRuntime(journal, checkoutRoot, headOid, {
      onObserve: () => disconnect?.abort(),
    });
    // No provider runs here: each send journals its turn and the checkpoint
    // the host captured first, then fails, which is all a rewind reads.
    const send = (id: number, text: string) =>
      fixture.runtime.execute(windowId, {
        kind: "start-provider-turn",
        operationId: operationId(id),
        threadId,
        checkoutId,
        sessionId: `91000000-0000-4000-8000-${(id + 500).toString().padStart(12, "0")}`,
        prompt: fixture.prompt(text),
      });
    const turnIds = async () =>
      (await fixture.runtime.conversation(windowId, threadId, 0, 50)).turns.map((turn) =>
        String(turn.operationId),
      );
    try {
      await send(30, "First change.");
      writeFileSync(join(checkoutRoot, "README.md"), "after the first turn\n");
      await send(31, "Second change.");
      writeFileSync(join(checkoutRoot, "README.md"), "after the second turn\n");
      writeFileSync(join(checkoutRoot, "notes.md"), "a new file\n");
      expect(await turnIds()).toEqual([String(operationId(30)), String(operationId(31))]);

      const preview = await fixture.runtime.execute(windowId, {
        kind: "preview-code-rewind",
        operationId: operationId(32),
        threadId,
        checkoutId,
        fromOperationId: operationId(31),
      });
      expect(preview).toMatchObject({
        kind: "rewind-preview",
        removedTurns: 1,
        files: { kind: "changes", changes: { total: 2 }, selection: { threadPaths: [] } },
      });
      // This turn has no observed changes. Neither a missing preview nor an empty default
      // may silently turn into a whole-checkout restore.
      for (const id of [50, 51]) {
        expect(
          await fixture.runtime.execute(windowId, {
            kind: THREAD_COMMAND.checkout.rewind,
            operationId: operationId(id),
            threadId,
            checkoutId,
            fromOperationId: operationId(31),
            scope: "both",
            filesOperationId: operationId(id + 100),
            gitOperationId: operationId(id + 200),
            ...(id === 50 ? { previewOperationId: operationId(32) } : {}),
          }),
        ).toMatchObject({ kind: "operation-failed", failure: { category: "conflict" } });
      }
      // Previewing changes nothing.
      expect(readFileSync(join(checkoutRoot, "README.md"), "utf8")).toBe("after the second turn\n");

      const folder = {
        kind: THREAD_COMMAND.checkout.rewind,
        operationId: operationId(33),
        previewOperationId: operationId(32),
        fileScope: "folder",
        threadId,
        checkoutId,
        fromOperationId: operationId(31),
        scope: "both",
        filesOperationId: operationId(34),
        gitOperationId: operationId(134),
      };
      // While Git is rechecking this checkout, drop just the request. The
      // phone remains paired and can make a fresh request for the same preview.
      disconnect = new AbortController();
      expect(
        await fixture.phone(
          {
            ...folder,
            operationId: operationId(52),
            filesOperationId: operationId(53),
            gitOperationId: operationId(153),
          },
          disconnect.signal,
        ),
      ).toMatchObject({
        kind: "operation-failed",
        failure: { category: "conflict" },
      });
      expect(disconnect.signal.aborted).toBe(true);
      disconnect = undefined;
      expect(readFileSync(join(checkoutRoot, "README.md"), "utf8")).toBe("after the second turn\n");
      expect(await turnIds()).toHaveLength(2);
      const rewound = await fixture.phone(folder);
      expect(rewound).toMatchObject({
        kind: "thread-rewound",
        removedTurns: 1,
        files: "restored",
      });
      expect(readFileSync(join(checkoutRoot, "README.md"), "utf8")).toBe("after the first turn\n");
      expect(existsSync(join(checkoutRoot, "notes.md"))).toBe(false);
      expect(await turnIds()).toEqual([String(operationId(30))]);
      const page = await fixture.runtime.conversation(windowId, threadId, 0, 50);
      expect(page.restoreUndo).toBeDefined();

      // The way back is an ordinary restore of what the rewind replaced.
      const undo = {
        kind: "restore-git-checkpoint",
        operationId: operationId(35),
        threadId,
        checkoutId,
        gitOperationId: operationId(135),
        checkpoint: page.restoreUndo!,
      };
      disconnect = new AbortController();
      expect(
        await fixture.phone(
          { ...undo, operationId: operationId(54), gitOperationId: operationId(154) },
          disconnect.signal,
        ),
      ).toMatchObject({ kind: "git-mutation-state", state: "rejected", reason: "stale-state" });
      disconnect = undefined;
      expect(existsSync(join(checkoutRoot, "notes.md"))).toBe(false);
      expect(await fixture.phone(undo)).toMatchObject({
        kind: "git-mutation-state",
        state: "completed",
      });
      expect(readFileSync(join(checkoutRoot, "README.md"), "utf8")).toBe("after the second turn\n");
      expect(readFileSync(join(checkoutRoot, "notes.md"), "utf8")).toBe("a new file\n");

      // A conversation-only rewind leaves the files exactly as they are.
      expect(
        await fixture.runtime.execute(windowId, {
          kind: THREAD_COMMAND.checkout.rewind,
          operationId: operationId(36),
          threadId,
          checkoutId,
          fromOperationId: operationId(30),
          scope: "conversation",
          filesOperationId: operationId(37),
          gitOperationId: operationId(137),
        }),
      ).toMatchObject({ kind: "thread-rewound", removedTurns: 1, files: "not-requested" });
      expect(await turnIds()).toEqual([]);
      expect(readFileSync(join(checkoutRoot, "README.md"), "utf8")).toBe("after the second turn\n");

      // A turn sent after a rewind is the thread's own again.
      await send(38, "A new direction.");
      expect(await turnIds()).toEqual([String(operationId(38))]);
    } finally {
      await fixture.runtime.close();
      journal.connection.close();
    }
  });

  it("keeps other threads, personal edits and staging across selective rewind, replay and undo", async () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-code-selective-"));
    directories.push(directory);
    const root = realpathSync(directory);
    const git = (...args: string[]) =>
      execFileSync("git", ["-C", root, ...args], { encoding: "utf8" }).trim();
    const write = (path: string, content: string) => writeFileSync(join(root, path), content);
    const read = (path: string) => readFileSync(join(root, path), "utf8");
    git("init", "--initial-branch=feature/lifecycle");
    git("config", "user.name", "Octant Test");
    git("config", "user.email", "test@octant.local");
    for (const path of ["mine", "later", "other", "staged", "removed", "shared"])
      write(path, "initial");
    git("add", "-A");
    git("commit", "-m", "initial");
    write("mine", "before staged");
    git("add", "mine");
    write("mine", "before working");
    const head = git("rev-parse", "HEAD");
    const journal = openJournal(join(root, ".git", "events.sqlite3"));
    const other = decodeThreadId("91000000-0000-4000-8000-000000000090");
    const queue = Effect.runSync(Queue.unbounded<ProviderRuntimeEvent>());
    const send = vi.fn(() => Effect.void);
    const connection: ProviderConnection = {
      subscribe: Effect.succeed(Stream.fromQueue(queue)),
      start: (input) =>
        Effect.succeed<ProviderSessionHandle>({
          sessionId: input.sessionId,
          resumeCursor: { driverKind: "codex", value: "test-session" },
        }),
      resume: (input) =>
        Effect.succeed({ sessionId: input.sessionId, resumeCursor: input.resumeCursor }),
      send,
      stop: () => Effect.void,
      interrupt: () => Effect.void,
      answerApproval: () => Effect.void,
      answerUserInput: () => Effect.void,
      answerTool: () => Effect.void,
    };
    const provider: ProviderDriver = {
      kind: "codex",
      probe: () => Effect.die("Unexpected provider probe"),
      acquire: () => Effect.succeed(connection),
    };
    let fixture = makeRuntime(journal, root, head, { provider, other });
    const turn = async (
      id: number,
      thread: typeof threadId,
      reports: readonly string[],
      change: () => void,
    ) => {
      const sessionId =
        thread === threadId
          ? "91000000-0000-4000-8000-000000000560"
          : "91000000-0000-4000-8000-000000000561";
      send.mockClear();
      const started = await fixture.runtime.execute(windowId, {
        kind: "start-provider-turn",
        operationId: operationId(id),
        threadId: thread,
        checkoutId,
        sessionId,
        prompt: fixture.prompt("Change files"),
      });
      expect(started).toMatchObject({ kind: "provider-turn-state", state: "running" });
      await vi.waitFor(() => expect(send).toHaveBeenCalledOnce());
      change();
      const event = (sequence: number, fields: object) =>
        decodeProviderRuntimeEvent({
          ...fields,
          sequence,
          occurredAt: now,
          sessionId,
          instanceId: "91000000-0000-4000-8000-000000000022",
          correlationId: operationId(id),
        });
      await Effect.runPromise(
        Queue.offerAll(
          queue,
          reports.map((path, i) =>
            event(i + 1, {
              kind: "file-change",
              path,
              change:
                path === "newdir/new[1]" ? "created" : path === "removed" ? "deleted" : "modified",
            }),
          ),
        ),
      );
      if (id === 60) {
        // The host has already confirmed this version. A save even before
        // the provider finishes must not ride along on that earlier event.
        await vi.waitFor(
          async () => {
            const frames = await fixture.runtime.subscribe(
              windowId,
              thread,
              operationId(id),
              0,
              100,
            );
            expect(
              frames.some(({ event }) => event.kind === "file-change" && event.path === "midturn"),
            ).toBe(true);
          },
          { timeout: 20000 },
        );
        write("midturn", "person after report");
      }
      await Effect.runPromise(Queue.offer(queue, event(reports.length + 1, { kind: "completed" })));
      await vi.waitFor(
        async () => {
          const page = await fixture.runtime.conversation(windowId, thread, 0, 50);
          expect(page.turns.at(-1)?.status).toBe("completed");
          expect(page.turns.at(-1)?.changedFiles?.settled).toBeDefined();
        },
        { timeout: 10000 },
      );
    };
    const preview = (id: number) =>
      fixture.runtime.execute(windowId, {
        kind: "preview-code-rewind",
        operationId: operationId(id),
        threadId,
        checkoutId,
        fromOperationId: operationId(60),
      });
    const rewind = (id: number, previewId: number) =>
      ({
        kind: THREAD_COMMAND.checkout.rewind,
        scope: "both",
        operationId: operationId(id),
        filesOperationId: operationId(id + 100),
        gitOperationId: operationId(id + 200),
        threadId,
        checkoutId,
        fromOperationId: operationId(60),
        previewOperationId: operationId(previewId),
      }) as const;
    try {
      await turn(
        60,
        threadId,
        ["mine", "later", "staged", "shared", "newdir/new[1]", "removed", "midturn"],
        () => {
          write("personal", "saved in an editor during this turn");
          write("midturn", "provider version");
          write("mine", "during staged");
          git("add", "mine");
          write("mine", "during working");
          write("later", "during");
          write("staged", "during");
          write("shared", "during");
          // Default Git status collapses this untracked directory to one entry.
          mkdirSync(join(root, "newdir"));
          write("newdir/new[1]", "during");
          git("rm", "removed");
        },
      );
      await turn(61, other, ["other", "shared"], () => {
        write("other", "other thread");
        write("shared", "other thread");
        git("add", "other");
      });
      // This thread editing the same file again must not erase the
      // intervening thread's contribution. A continuous edit is still safe.
      await turn(69, threadId, ["mine", "shared"], () => {
        write("shared", "other thread and mine");
        write("mine", "second turn");
      });
      write("later", "person");
      write("newdir/new1", "person");
      git("add", "staged");
      await fixture.runtime.close();
      let plan = false;
      let revokeAtQueue = false;
      fixture = makeRuntime(journal, root, head, {
        other,
        plan: () => plan,
        onObserve: () => {
          if (revokeAtQueue) plan = true;
        },
      });
      const result = await preview(62);
      expect(result).toMatchObject({
        kind: "rewind-preview",
        files: {
          kind: "changes",
          changes: { total: 10 },
          selection: { threadPaths: ["mine", "newdir/new[1]", "removed"] },
        },
      });
      revokeAtQueue = true;
      expect(await fixture.runtime.execute(windowId, rewind(71, 62))).toMatchObject({
        kind: "operation-failed",
        failure: { category: "conflict" },
      });
      expect(plan).toBe(true);
      revokeAtQueue = false;
      plan = false;
      expect(read("mine")).toBe("second turn");
      expect((await fixture.runtime.conversation(windowId, threadId, 0, 50)).turns).toHaveLength(2);
      write("later", "newer");
      expect(await fixture.runtime.execute(windowId, rewind(63, 62))).toMatchObject({
        kind: "operation-failed",
        failure: { category: "conflict" },
      });
      expect(read("mine")).toBe("second turn");
      expect((await fixture.runtime.conversation(windowId, threadId, 0, 50)).turns).toHaveLength(2);
      await preview(64);
      expect(
        await fixture.runtime.execute(windowId, {
          ...rewind(70, 64),
          filesOperationId: operationId(70),
        }),
      ).toMatchObject({ kind: "operation-failed", failure: { category: "conflict" } });
      expect(read("mine")).toBe("second turn");
      expect(await fixture.phone(rewind(65, 64))).toMatchObject({
        kind: "thread-rewound",
        files: "restored",
        removedTurns: 2,
      });
      expect(read("mine")).toBe("before working");
      expect(git("show", ":mine")).toBe("before staged");
      expect(existsSync(join(root, "newdir/new[1]"))).toBe(false);
      expect(read("removed")).toBe("initial");
      expect(read("later")).toBe("newer");
      expect(read("personal")).toBe("saved in an editor during this turn");
      expect(read("midturn")).toBe("person after report");
      expect(read("newdir/new1")).toBe("person");
      expect(read("shared")).toBe("other thread and mine");
      expect(git("show", ":other")).toBe("other thread");
      expect(git("show", ":staged")).toBe("during");
      const page = await fixture.runtime.conversation(windowId, threadId, 0, 50);
      expect(page.turns).toHaveLength(0);
      expect(page.restoreUndo?.selection?.paths).toEqual(["mine", "newdir/new[1]", "removed"]);
      if (!page.restoreUndo) throw new Error("Missing undo after Rewind");
      const undo = {
        kind: "restore-git-checkpoint",
        threadId,
        checkoutId,
        checkpoint: page.restoreUndo,
        operationId: operationId(66),
        gitOperationId: operationId(166),
      } as const;
      const { selection: _selected, ...stripped } = page.restoreUndo;
      expect(
        await fixture.runtime.execute(windowId, {
          ...undo,
          operationId: operationId(68),
          checkpoint: stripped,
        }),
      ).toMatchObject({
        kind: "operation-failed",
        failure: { category: "conflict" },
      });
      write("other", "after rewind");
      write("mine", "new work");
      expect(
        await fixture.runtime.execute(windowId, { ...undo, operationId: operationId(67) }),
      ).toMatchObject({
        kind: "git-mutation-state",
        state: "rejected",
      });
      expect(read("mine")).toBe("new work");
      write("mine", "before working");
      expect(await fixture.phone(undo)).toMatchObject({
        kind: "git-mutation-state",
        state: "completed",
      });
      expect(read("other")).toBe("after rewind");
      expect(read("personal")).toBe("saved in an editor during this turn");
      expect(read("mine")).toBe("second turn");
      expect(git("show", ":mine")).toBe("during staged");
      expect(read("newdir/new[1]")).toBe("during");
      expect(existsSync(join(root, "removed"))).toBe(false);
    } finally {
      await fixture.runtime.close();
      journal.connection.close();
    }
  }, 90000);

  it("allows conversation-only rewind and refuses file rewind on a multi-repository worktree-set thread", async () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-code-rewind-set-"));
    directories.push(directory);
    const requestedCheckoutRoot = join(directory, "checkout");
    execFileSync("git", ["init", "--initial-branch=feature/lifecycle", requestedCheckoutRoot]);
    const checkoutRoot = realpathSync(requestedCheckoutRoot);
    execFileSync("git", ["-C", checkoutRoot, "config", "user.name", "Octant Test"]);
    execFileSync("git", ["-C", checkoutRoot, "config", "user.email", "test@octant.local"]);
    writeFileSync(join(checkoutRoot, "README.md"), "initial\n");
    execFileSync("git", ["-C", checkoutRoot, "add", "README.md"]);
    execFileSync("git", ["-C", checkoutRoot, "commit", "-m", "initial"]);
    const headOid = execFileSync("git", ["-C", checkoutRoot, "rev-parse", "HEAD"], {
      encoding: "utf8",
    }).trim();
    const journal = openJournal(join(directory, "events.sqlite3"));
    const fixture = makeRuntime(journal, checkoutRoot, headOid, { worktreeSet: true });
    const send = (id: number, text: string) =>
      fixture.runtime.execute(windowId, {
        kind: "start-provider-turn",
        operationId: operationId(id),
        threadId,
        checkoutId,
        sessionId: `91000000-0000-4000-8000-${(id + 500).toString().padStart(12, "0")}`,
        prompt: fixture.prompt(text),
      });
    const turnIds = async () =>
      (await fixture.runtime.conversation(windowId, threadId, 0, 50)).turns.map((turn) =>
        String(turn.operationId),
      );
    try {
      await send(40, "First multi-repo turn.");
      writeFileSync(join(checkoutRoot, "README.md"), "edited in worktree set\n");

      const preview = await fixture.runtime.execute(windowId, {
        kind: "preview-code-rewind",
        operationId: operationId(41),
        threadId,
        checkoutId,
        fromOperationId: operationId(40),
      });
      expect(preview).toMatchObject({
        kind: "rewind-preview",
        removedTurns: 1,
        files: { kind: "unavailable", reason: "unreadable", detail: "worktree-set" },
      });

      const refused = await fixture.runtime.execute(windowId, {
        kind: THREAD_COMMAND.checkout.rewind,
        operationId: operationId(42),
        threadId,
        checkoutId,
        fromOperationId: operationId(40),
        scope: "both",
        filesOperationId: operationId(43),
        gitOperationId: operationId(143),
      });
      expect(refused).toMatchObject({
        kind: "operation-failed",
        failure: {
          message: expect.stringMatching(/several repositories|worktree set/i),
        },
      });
      expect(readFileSync(join(checkoutRoot, "README.md"), "utf8")).toBe(
        "edited in worktree set\n",
      );

      // Conversation-only rewind still succeeds and leaves files intact.
      const rewound = await fixture.runtime.execute(windowId, {
        kind: THREAD_COMMAND.checkout.rewind,
        operationId: operationId(44),
        threadId,
        checkoutId,
        fromOperationId: operationId(40),
        scope: "conversation",
        filesOperationId: operationId(45),
        gitOperationId: operationId(145),
      });
      expect(rewound).toMatchObject({
        kind: "thread-rewound",
        removedTurns: 1,
        files: "not-requested",
      });
      expect(await turnIds()).toEqual([]);
      expect(readFileSync(join(checkoutRoot, "README.md"), "utf8")).toBe(
        "edited in worktree set\n",
      );
    } finally {
      await fixture.runtime.close();
      journal.connection.close();
    }
  });
});

function openJournal(path: string) {
  const connection = openSqlite(path);
  applyMigrations(connection, MIGRATIONS, () => now);
  const journal = new Journal({
    connection,
    registry: new EventRegistry()
      .register(CODE_OPERATION_EVENT_RECORDED, 1, CodeOperationEventFrame)
      .register(CHECKOUT_RUNTIME_WORK_UPDATED, 1, CheckoutRuntimeWorkUpdated),
    projections: new ProjectionRegistry()
      .register(new AggregateHeadsProjection())
      .register(new CheckoutThreadProjection()),
    clock: () => now,
  });
  return { connection, journal };
}

function makeRuntime(
  { journal, connection }: ReturnType<typeof openJournal>,
  checkoutRoot: string,
  headOid: string,
  options: {
    readonly worktreeSet?: boolean;
    readonly provider?: ProviderDriver;
    readonly other?: typeof threadId;
    readonly plan?: () => boolean;
    readonly onObserve?: () => void;
  } = {},
) {
  const thread = decodeThreadWithCheckout({
    id: threadId,
    projectId: "91000000-0000-4000-8000-000000000020",
    bindingRevisionId: "91000000-0000-4000-8000-000000000021",
    repositoryId: `repo_${"a".repeat(64)}`,
    checkoutId,
    ...(options.worktreeSet === true
      ? {
          linkedCheckouts: [
            {
              checkoutId: "91000000-0000-4000-8000-000000000099",
              repositoryId: `repo_${"b".repeat(64)}`,
              label: "lib",
            },
          ],
        }
      : {}),
    title: "Lifecycle",
    lifecycle: "active",
    providerInstanceId: "91000000-0000-4000-8000-000000000022",
    modelId: "model",
    executionPolicy: "full-access",
    permissionPersistence: "current-session",
    deliveryTarget: {
      branchIntent: "feature/lifecycle",
      remoteName: "origin",
      proposedBaseRepository: "octant/octant",
      proposedBaseBranch: "development",
      outcomeKind: "opened-pr",
      confirmedAt: now,
    },
    version: 1,
    createdAt: now,
    updatedAt: now,
  });
  const checkout = decodeCodeCheckoutIdentity(
    options.worktreeSet === true
      ? {
          id: checkoutId,
          repositoryId: thread.repositoryId,
          kind: "managed-worktree",
          ownershipReceiptId: "91000000-0000-4000-8000-000000000088",
          availability: "available",
          head: { kind: "branch", name: "feature/lifecycle", oid: headOid },
          observedAt: now,
        }
      : {
          id: checkoutId,
          repositoryId: thread.repositoryId,
          kind: "existing-worktree",
          availability: "available",
          head: { kind: "branch", name: "feature/lifecycle", oid: headOid },
          observedAt: now,
        },
  );
  let evidenceId = 30;
  const evidence = new Map<string, string>();
  const ensurePullRequest = vi.fn(async () => ({
    status: "created" as const,
    pullRequest: {
      number: 42,
      url: "https://github.com/octant/octant/pull/42",
      baseRepository: "octant/octant",
      baseBranch: "development",
      headOwner: "octant",
      headBranch: "feature/lifecycle",
    },
  }));
  const phoneAccess = new CodeProjectAccess({
    readWorkspace: () => undefined,
    isWindowLive: () => false,
    hasActiveCheckoutProject: (id) => id === thread.projectId,
  });
  const runtime = createCodeOperationRuntime({
    coordinatorScopeOriginOfTurn: () => undefined,
    persistence: {
      journal,
      readCheckoutRuntimeWorkAggregateVersion: (id) =>
        readCheckoutRuntimeWorkAggregateVersion(connection, id),
      readCheckoutRuntimeWorks: () => [],
      readThreadWithCheckout: (id) =>
        id === threadId
          ? options.plan?.()
            ? { ...thread, executionPolicy: "plan" }
            : thread
          : id === options.other
            ? { ...thread, id }
            : undefined,
      readCodeCheckout: (id) => (id === checkoutId ? checkout : undefined),
      readReviewFinding: () => undefined,
      readReviewFindings: () => [],
    },
    windowAccess: {
      canAccessProject: async (scope, project) =>
        scope === windowId || phoneAccess.canAccessProject(scope, project),
      currentProjectAccess: (scope) => scope === windowId,
      retainProjectAccess: (scope) => phoneAccess.retain(scope),
      standingAuthority: (_project, run) => run(),
    },
    resolveCheckoutRoot: async () => ({
      checkoutRoot,
      rootCurrent: () => true,
      shell: "/bin/zsh",
      credentialReferences: [],
      environment: {},
    }),
    resolveProviderDriver: async () => options.provider,
    credentialResolver: { resolve: async () => undefined },
    resolvePullRequestTarget: async () => undefined,
    pullRequestPort: {
      ensure: ensurePullRequest,
      observeReview: async () => ({ status: "unavailable" as const }),
    },
    reviewFiles: { resolve: () => undefined },
    evidence: {
      put: (content) => {
        const id = ++evidenceId;
        const reference = decodeCodeEvidenceReference({
          contentId: `91000000-0000-4000-8000-${id.toString().padStart(12, "0")}`,
          digest: id.toString(16).padStart(64, "0"),
          byteLength: Buffer.byteLength(content),
        });
        evidence.set(reference.contentId, content);
        return reference;
      },
      read: async (reference) => evidence.get(reference.contentId),
    },
    actor: {
      kind: "system",
      actorId: "91000000-0000-4000-8000-000000000023" as typeof ActorId.Type,
    },
    clock: () => now,
    uuid: () => randomUUID(),
    terminalProcessPort: {
      start: () => ({
        write: vi.fn(),
        resize: vi.fn(),
        onData: () => () => undefined,
        onExit: () => () => undefined,
        pause: vi.fn(),
        resume: vi.fn(),
        close: vi.fn(async () => undefined),
      }),
    },
    ...(() => {
      const fake = createFakeSandboxConfinement("octant-code-lifecycle-seatbelt-");
      directories.push(fake.root);
      const seatbelt = {
        platform: "darwin" as const,
        sandboxPath: fake.sandboxPath,
        temporaryDirectory: fake.temporaryDirectory,
        seatbeltHomeDirectory: fake.root,
        seatbeltUsersDirectory: fake.root,
        confinement: fake.confinement,
      };
      return {
        repositoryTestProcessPort: new RepositoryTestProcessPort({
          ...seatbelt,
          networkEgress: "none",
        }),
        gitObservationPort: (() => {
          const port = new GitObservationPort({
            ...seatbelt,
            networkEgress: "allow",
          });
          return {
            readTreeChanges: port.readTreeChanges.bind(port),
            readTreeDiff: port.readTreeDiff.bind(port),
            observe: async (root: string, signal?: AbortSignal) => {
              options.onObserve?.();
              const observation = await port.observe(root, signal);
              return observation.status === "ready"
                ? {
                    ...observation,
                    remotes: [
                      {
                        name: "origin",
                        fetchUrl: "https://github.com/octant/octant.git",
                        pushUrl: "https://github.com/octant/octant.git",
                      },
                    ],
                  }
                : observation;
            },
          };
        })(),
        gitMutationPort: new GitMutationPort(undefined, {
          ...seatbelt,
          networkEgress: "allow",
        }),
      };
    })(),
  });
  const unused = (): never => {
    throw new Error("Unexpected phone request.");
  };
  const route = createCheckoutThreadRouteHandler({
    service: {
      settings: unused,
      bootstrap: unused,
      navigation: unused,
      read: unused,
      execute: unused,
      executeOperation: runtime.execute,
      subscribe: unused,
      readContent: unused,
      saveFile: unused,
      openFile: unused,
    },
    windowAuthorityStore: new WindowAuthorityStore(),
  });
  const dispatch = createAuthenticatedProductDispatch({
    dispatch: (request, context) => phoneAccess.run(context, () => route(request)),
  });
  return {
    runtime,
    ensurePullRequest,
    phone: async (command: object, signal = new AbortController().signal) => {
      const result = await dispatch({
        request: new Request("https://octant.example/api/code/commands", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(command),
          signal,
        }),
        principal: createRemoteDevicePrincipal({
          hostId: decodeStableHostId(operationId(80)),
          deviceId: Schema.decodeUnknownSync(DeviceId)(operationId(81)),
          sessionId: Schema.decodeUnknownSync(RemoteSessionId)(operationId(82)),
          credentialGeneration: 1,
          origin: "https://octant.example",
          protocolVersion: 1,
          capabilityDigest: "b".repeat(64),
          admittedBy: "host-person",
          accessLevel: "full",
        }),
        abortSignal: new AbortController().signal,
      });
      expect(result?.status).toBe(200);
      return result?.json();
    },
    prompt: (text: string) => {
      const id = ++evidenceId;
      const reference = decodeCodeEvidenceReference({
        contentId: `91000000-0000-4000-8000-${id.toString().padStart(12, "0")}`,
        digest: createHash("sha256").update(text).digest("hex"),
        byteLength: Buffer.byteLength(text),
      });
      evidence.set(reference.contentId, text);
      return reference;
    },
  };
}

function observeCommand(id: number) {
  return {
    kind: "observe-git" as const,
    operationId: operationId(id),
    threadId,
    checkoutId,
    gitOperationId: operationId(100 + id),
    maxDiffBytes: 1024 * 1024,
  };
}

function operationId(id: number) {
  return decodeCodeOperationId(`91000000-0000-4000-8000-${id.toString().padStart(12, "0")}`);
}
