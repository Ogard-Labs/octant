import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  stat,
  truncate,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import {
  CANVAS_SCHEMA_VERSION,
  decodeCanvasVersion,
  decodeCodeConversationPage,
  decodeCodeFileId,
  decodeCodeOperationId,
  decodeCodeRepositoryTestStatus,
  decodeCheckoutSettings,
  decodeThreadId,
  decodeEventActor,
  decodeHostId,
  decodeProjectId,
  decodeProviderInstance,
  decodeWindowId,
  type ThreadWithCheckout,
} from "@octant/contracts";
import {
  decodePersonalMoveReply,
  type PersonalMoveRequest,
} from "@octant/contracts/thread-move-requests";
import { Effect } from "effect";
import { startHubTestHost, HubTestNetwork } from "../hub/hubHost.test-support";
import { expect, it, onTestFinished, vi } from "vitest";
import { createFakeSandboxConfinement } from "../process/fakeSandboxConfinement";
import { holdSecretValue } from "../process/secretRedaction";
import { BindingReceiptStore } from "../bindingReceiptStore";
import * as boundedGit from "../checkout/boundedGit";
import { CodeContentStore } from "../checkout/codeContentStore";
import { CheckoutThreadService } from "../checkout/checkoutThreadService";
import { GitMutationPort } from "../checkout/gitMutationPort";
import {
  createManagedCheckoutThreadCreationPort,
  managedThreadFolder,
} from "../checkout/managedCheckoutThreadCreation";
import { ManagedRootGrantStore } from "../checkout/managedRootGrantStore";
import { createManagedWorktreeNodePorts } from "../checkout/managedWorktreeNodePorts";
import { ManagedWorktreeReceiptStore } from "../checkout/managedWorktreeReceiptStore";
import { ManagedWorktreeService } from "../checkout/managedWorktreeService";
import { ExternalContentIngestionStore } from "../context/externalContentIngestionStore";
import { readThreadExternalContentTaint } from "../context/externalContentTaintProjection";
import {
  makePersistenceLive,
  Persistence,
  type PersistenceService,
} from "../persistence/persistenceService";
import { threadMoveHeld } from "../persistence/threadMoveOwnership";
import { ProjectService } from "../projectService";
import { isRoutineHostScope } from "../routineHostScope";
import { ThreadExportService } from "../threadExportService";
import type { ThreadHandOffProviderPort } from "../threadHandOffService";
import { inspectMovedCheckoutTurn, personalCheckoutMoves } from "./personalCheckoutMoves";
import { WorktreePreparationService } from "../checkout/worktreePreparationService";
import { personalMoveHistory } from "./personalMoveHistory";
import { PersonalThreadMoves } from "./personalThreadMoves";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import { contextKeyForProject, defaultWindowWorkspace } from "@octant/domain";
import { receivedMoves } from "./receivedMoves";
import { movePreflightMessage } from "./movePreflight";

const exec = promisify(execFile);
const git = async (...args: string[]) =>
  (
    await exec("git", args, {
      env: {
        ...process.env,
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_CONFIG_GLOBAL: "/dev/null",
        GIT_TERMINAL_PROMPT: "0",
      },
    })
  ).stdout.trim();
const actor = decodeEventActor({ kind: "local-user", actorId: randomUUID() });
const clock = () => new Date().toISOString();

function withDatabase<T>(dataDirectory: string, run: (db: PersistenceService) => Promise<T>) {
  return Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const db = yield* Persistence;
        return yield* Effect.promise(() => run(db));
      }).pipe(Effect.provide(makePersistenceLive({ dataDirectory }))),
    ),
  );
}

const prompt = "Which task should we do first?";
const answer = "Update the release notes.";
const evidence = (text: string) => ({
  contentId: randomUUID(),
  byteLength: Buffer.byteLength(text),
  digest: createHash("sha256").update(text).digest("hex"),
});

// Only the two content blobs and their completed provider turn are synthetic.
function transcript(
  service: CheckoutThreadService,
  file: boolean,
  exchange: { readonly prompt: string; readonly answer: string },
) {
  const user = evidence(exchange.prompt);
  const assistant = evidence(exchange.answer);
  return new ThreadExportService({
    hostId: decodeHostId("local"),
    clock,
    chat: { read: () => undefined },
    work: { read: async () => undefined },
    canvases: { byThread: () => [] },
    code: {
      readThread: async (windowId, id) => {
        const { thread, lastSequence } = await service.read(windowId, decodeThreadId(id));
        const { forkedFrom, ...rest } = thread;
        return { ...rest, threadId: id, lastSequence, ...(forkedFrom && { forkedFrom }) };
      },
      conversation: async (windowId, threadId) => {
        const { thread } = await service.read(windowId, threadId);
        return decodeCodeConversationPage({
          version: 3,
          threadId,
          nextCursor: 1,
          hasMore: false,
          turns: [
            {
              operationId: randomUUID(),
              sessionId: randomUUID(),
              providerInstanceId: thread.providerInstanceId,
              modelId: thread.modelId,
              ...(file
                ? {
                    attachments: [
                      {
                        attachmentId: randomUUID(),
                        displayName: "sketch.md",
                        mediaType: "text/markdown",
                        byteLength: 5,
                        digest: createHash("sha256").update("Draft").digest("hex"),
                      },
                    ],
                  }
                : {}),
              prompt: user,
              assistant: [assistant],
              status: "completed",
              startedAt: thread.createdAt,
              updatedAt: thread.updatedAt,
            },
          ],
        });
      },
      readEvidence: async (_window, _thread, _operation, id) => {
        if (id !== user.contentId && id !== assistant.contentId)
          throw new Error("Unexpected evidence.");
        return { bytes: Buffer.from(id === user.contentId ? exchange.prompt : exchange.answer) };
      },
    },
  });
}

async function host(
  db: PersistenceService,
  repository: string,
  dataDirectory: string,
  name: string,
  id: string,
  file = false,
  exchange = { prompt, answer },
) {
  const windowId = decodeWindowId(randomUUID());
  const projectId = decodeProjectId(randomUUID());
  const modelId = "model-" + name;
  const provider = decodeProviderInstance({
    id: randomUUID(),
    displayName: name,
    driverKind: "openai-compatible",
    enabled: true,
    configuration: {
      kind: "openai-compatible-http",
      baseUrl: "https://example.invalid/v1/",
      authentication: "bearer",
      protocol: "responses",
      manualModelIds: [modelId],
    },
    environmentPolicy: "inherit-host",
    version: 1,
    createdAt: clock(),
    updatedAt: clock(),
  });
  const settings = decodeCheckoutSettings({
    defaultModel: { providerInstanceId: provider.id, modelId },
    defaultExecutionPolicy: "approval-gated",
    defaultPermissionPersistence: "current-session",
    version: 1,
    updatedAt: clock(),
  });
  const persistence: PersistenceService = {
    ...db,
    readProviderInstance: (instanceId) => (instanceId === provider.id ? provider : undefined),
    readCheckoutSettings: () => ({ settings, aggregateVersion: 1, lastSequence: 1 }),
  };
  const bindingReceiptStore = new BindingReceiptStore();
  const { receiptId } = bindingReceiptStore.issue({
    windowId,
    projectType: "code",
    canonicalBinding: { canonicalRoot: repository },
    now: Date.now(),
  });
  const projects = new ProjectService({
    persistence,
    bindingReceiptStore,
    projectRootPort: { validate: async (_type, path) => ({ canonicalRoot: path }) },
    uuid: randomUUID,
    clock,
  });
  await projects.executeProject(windowId, {
    kind: "create-code-project",
    projectId,
    expectedVersion: 0,
    name,
    receiptId,
    hostId: "local",
  });
  const project = persistence.readProject(projectId);
  const revision = project?.type === "code" ? project.bindingHistory.at(-1) : undefined;
  if (!revision) throw new Error("Code Project missing.");
  const folder = (thread: ThreadWithCheckout) =>
    managedThreadFolder(repository, thread.repositoryId, thread.id, thread.checkoutId);
  const ports = createManagedWorktreeNodePorts();
  const worktrees = new ManagedWorktreeService({
    ...ports,
    grants: new ManagedRootGrantStore(randomUUID),
    receipts: new ManagedWorktreeReceiptStore({ dataDirectory, uuid: randomUUID, clock }),
    authority: { observeCleanupEligibility: async () => ({ status: "unavailable" }) },
    now: Date.now,
  });
  const ingestions = new ExternalContentIngestionStore({
    journal: db.journal,
    connection: db.connection,
    uuid: randomUUID,
    clock,
    actor: decodeEventActor({ kind: "system", actorId: randomUUID() }),
  });
  const allowed = new Set([projectId]);
  const windows = new Set([windowId]);
  // The native CI job has Bubblewrap and user namespaces. Unit shards run
  // the same Git commands through the repository's test sandbox.
  const sandbox =
    process.platform === "linux" && process.env.OCTANT_REQUIRE_LINUX_ISOLATION !== "1"
      ? createFakeSandboxConfinement()
      : undefined;
  if (sandbox) onTestFinished(() => rm(sandbox.root, { recursive: true, force: true }));
  const writer = new GitMutationPort(
    undefined,
    sandbox
      ? {
          confinement: sandbox.confinement,
          temporaryDirectory: sandbox.temporaryDirectory,
          platform: "darwin",
          gitExecutable: "/usr/bin/git",
        }
      : {},
  );
  const canRestoreFiles = vi.spyOn(writer, "canRestoreWorkingTree");
  let restoredRoot = "";
  const managedThreadCreation = createManagedCheckoutThreadCreationPort({
    readProject: persistence.readProject,
    service: worktrees,
    repository: ports.repository,
    clock,
    applySourceFiles: async ({ worktreeRoot, files }, signal) => {
      const result = await writer.restoreWorkingTree(
        {
          checkoutRoot: worktreeRoot,
          snapshot: files,
          executionPolicy: "approval-gated",
        },
        signal,
      );
      restoredRoot = worktreeRoot;
      return result.status === "applied" ? "applied" : "failed";
    },
  });
  const service = new CheckoutThreadService({
    persistence,
    clock,
    uuid: randomUUID,
    moveHeld: (threadId) => threadMoveHeld(db.journal, threadId),
    access: {
      canBrowseProject: (candidate) => allowed.has(candidate),
      canAccessProject: (scope, candidate) =>
        allowed.has(candidate) && (isRoutineHostScope(scope) || windows.has(scope)),
    },
    isProviderModelAllowed: (candidate) =>
      candidate.providerInstanceId === provider.id && candidate.modelId === modelId,
    checkouts: { observe: vi.fn() },
    roots: {
      resolve: async (_window, thread) => {
        const rootPath = folder(thread);
        const identity = await stat(rootPath, { bigint: true });
        return {
          fileId: decodeCodeFileId(randomUUID()),
          rootPath,
          rootIdentity: { device: String(identity.dev), inode: String(identity.ino) },
        };
      },
    },
    files: { open: vi.fn(), save: vi.fn() },
    content: new CodeContentStore({
      maximumBytes: 1024,
      maximumEntries: 4,
      newContentId: randomUUID,
    }),
    workingDirectories: { resolve: async () => repository },
    onWorkingDirectoryChanged: async () => undefined,
    managedThreadCreation,
    recordExternalContentIngestion: (input) => ingestions.record(input),
  });
  const exporter = transcript(service, file, exchange);
  const options = {
    checkoutMoves: personalCheckoutMoves({
      fileWriter: writer,
      persistence,
      service,
      exporter,
      readRepositoryTestStatus: async (_window, threadId, checkoutId) =>
        decodeCodeRepositoryTestStatus({
          kind: "code-repository-test-status",
          threadId,
          checkoutId,
          result: {
            kind: "repository-test-state",
            operationId: randomUUID(),
            testRunId: randomUUID(),
            state: "completed",
            verdict: "passed",
            concerns: [],
          },
        }),
      busy: () => false,
    }),
    textThreads: {
      idleForMove: vi.fn(),
      providerForMove: vi.fn(),
      read: vi.fn(),
      importMovedThread: vi.fn(),
      readAttachmentWithMetadata: vi.fn(),
    },
    persistence,
    self: () => id,
    childWorkGoing: () => false,
  };
  return {
    id,
    allowed,
    windows,
    canRestoreFiles,
    managedThreadCreation,
    restoredRoot: () => restoredRoot,
    exporter,
    service,
    windowId,
    projectId,
    provider,
    modelId,
    folder,
    options,
    bindingRevisionId: revision.revisionId,
  };
}

it("accepts only fixed Git rule names from a destination and supports older refusals", () => {
  const refused = { status: "refused", reason: "dirty" };
  expect(() => decodePersonalMoveReply({ ...refused, rule: "private/.gitignore" })).toThrow();
  expect(decodePersonalMoveReply(refused)).toEqual(refused);
  expect(movePreflightMessage("dirty", true)).toBe(
    "On the destination, commit or stash changes to .gitignore or .gitattributes first.",
  );
});

it.each([
  "checkpoint",
  "checkpoint with divergent files",
  "checkpoint with an edited new file",
  "checkpoint with an edited excluded file",
  "checkpoint with a concurrent edit",
  "checkpoint with a changed origin",
  "checkpoint with a new artifact",
  "handover",
  "clean",
  "edited",
  "large",
  "continued",
  "continued with selected files",
  "untracked",
  "committed",
  "committed only",
])(
  "moves the %s Code checkout once and only offers a first message on fresh confirmation",
  async (state) => {
    const checkpoint = state.startsWith("checkpoint");
    const withFiles = state === "continued with selected files";
    const withCommits = state === "committed" || state === "committed only";
    const continued = state === "continued" || withFiles || state === "committed";
    const root = await realpath(await mkdtemp(join(tmpdir(), "octant-code-move-")));
    const laptop = join(root, "laptop");
    const devbox = join(root, "devbox");
    const a = join(root, "source-data");
    const b = join(root, "target-data");
    const cleanups: Array<() => Promise<void> | void> = [];
    try {
      await git("init", "-b", "main", laptop);
      await writeFile(join(laptop, "notes draft.md"), "Starting draft.\n");
      await writeFile(join(laptop, "remove.md"), "Old.\n");
      await writeFile(join(laptop, ".gitignore"), "local-cache/\n");
      await git("-C", laptop, "add", "--", "notes draft.md", "remove.md", ".gitignore");
      await git(
        "-C",
        laptop,
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.invalid",
        "commit",
        "--allow-empty",
        "-m",
        "Starting point",
      );
      const head = await git("-C", laptop, "rev-parse", "HEAD");
      await git("clone", "--local", laptop, devbox);
      const origin = "https://example.invalid/owner/project.git";
      await git("-C", laptop, "remote", "add", "origin", origin);
      await git("-C", devbox, "remote", "set-url", "origin", origin);

      const destinationThreadId = await withDatabase(a, (sourceDb) =>
        withDatabase(b, async (targetDb) => {
          const network = new HubTestNetwork();
          const started = Date.now();
          let olderDestination = false;
          const continuationOnly = state === "continued";
          let returnReceiver: PersonalThreadMoves | undefined;
          const left = await startHubTestHost({
            name: "Laptop",
            network,
            ...(state === "large" ? { now: () => started } : {}),
            address: "100.64.0.1",
            cleanups,
            moveReceiver: {
              receive: (peer, request) => {
                if (!returnReceiver) throw new Error("The laptop has not accepted a return link.");
                return returnReceiver.receive(peer, request);
              },
            },
            directTransport: (transport) => (target) => async (url, init) => {
              if (olderDestination && init?.body?.includes('"withUntracked"'))
                return new Response(null, { status: 400 });
              if ((olderDestination || continuationOnly) && init?.body?.includes('"withNote"'))
                return new Response(null, { status: 400 });
              if (olderDestination && init?.body?.includes('"offerCodeContinuation"'))
                return new Response(null, { status: 400 });
              return transport(target)(url, init);
            },
          });
          const right = await startHubTestHost({
            name: "Devbox",
            network,
            address: "100.64.0.2",
            lanAddresses: ["192.168.0.2"],
            cleanups,
            moveReceiver: {
              receive: (peer, request) => receiver.receive(peer, request),
            },
          });
          for (const [local, remote, outgoing] of [
            [left, right, true],
            [right, left, false],
          ] as const) {
            const endpoint = remote.direct.endpoint();
            if (!endpoint) throw new Error("Missing private endpoint.");
            expect(
              await local.direct.change(
                {
                  kind: "approve",
                  expectedVersion: 0,
                  peer: endpoint,
                  access: {
                    incoming: checkpoint && outgoing ? "view" : "off",
                    outgoing: checkpoint || outgoing,
                    ...(checkpoint
                      ? outgoing
                        ? { sendCheckpoints: true as const }
                        : { receiveCheckpoints: true as const }
                      : {}),
                    sendMoves: outgoing,
                    receiveMoves: !outgoing,
                    projects: "all",
                  },
                },
                actor,
                () => true,
              ),
            ).toMatchObject({ status: "saved" });
          }
          const dials = state === "large" ? vi.spyOn(network.network, "dial") : undefined;
          if (state === "edited") network.stop(right.address);
          else if (state !== "untracked") network.stop("192.168.0.2");
          const withAttachment = state === "committed only";
          const source = await host(sourceDb, laptop, a, "Laptop", left.hostId, withAttachment);
          if (withAttachment)
            vi.spyOn(source.service, "readAttachment").mockResolvedValue(Buffer.from("Draft"));
          const next = { prompt: "Which release?", answer: "The December release." };
          const target = await host(targetDb, devbox, b, "Devbox", right.hostId, false, next);
          const returnSummary = vi.fn<ThreadHandOffProviderPort["complete"]>(
            async () => "Review the December notes.",
          );
          let grantReplaced = false;
          const receiver: PersonalThreadMoves = new PersonalThreadMoves({
            ...target.options,
            ...right.moves,
            admitsCheckpoint: (id) => id === target.windowId,
            threadHandOffProvider: {
              modelRule: () => undefined,
              readiness: () => "ready",
              complete: returnSummary,
            },
            sourceName: right.direct.moveSourceName,
            permissionVersion: (id: string) =>
              right.direct.permissionVersion(id) + (grantReplaced ? 1 : 0),
          });
          const threadId = decodeThreadId(randomUUID());
          const created = await source.service.execute(source.windowId, {
            kind: THREAD_COMMAND.checkout.createManaged,
            threadId,
            projectId: source.projectId,
            bindingRevisionId: source.bindingRevisionId,
            title: "Write release notes",
            providerInstanceId: source.provider.id,
            modelId: source.modelId,
            executionPolicy: "approval-gated",
            permissionPersistence: "current-session",
            deliveryTarget: {
              branchIntent: "feature/notes",
              remoteName: "origin",
              proposedBaseRepository: "owner/project",
              proposedBaseBranch: "main",
              outcomeKind: "local-implementation",
              confirmedAt: clock(),
            },
            sourceBranch: "main",
            startFromOrigin: false,
          });
          if (created.kind !== "managed-thread-created")
            throw new Error("Expected a managed checkout.");
          let dropPart = true;
          const offsets: number[] = [];
          let loseReceipt = !continued;
          let moveId: string | undefined;
          let preparations = 0;
          let editDuringRelease = state === "edited";
          const duringExport = (change: () => Promise<void>) => {
            const exportTurn = source.exporter.codeForMove.bind(source.exporter);
            vi.spyOn(source.exporter, "codeForMove").mockImplementationOnce(async (...args) => {
              const result = await exportTurn(...args);
              await change();
              return result;
            });
          };
          let projectTerminal = state === "untracked";
          let blocking: "debugger" | "provider" | "thread-terminal" | undefined;
          const send = async (peer: string, request: PersonalMoveRequest) => {
            if (peer !== target.id) throw new Error("Wrong destination.");
            if (request.kind === "activate") moveId = request.move.moveId;
            if (state === "untracked" || checkpoint) {
              expect(JSON.stringify(request)).not.toMatch(
                /keep-local|local-cache|[.]env|unselected text|projectTerminal|sourceTerminal/i,
              );
            }
            if (request.kind === "prepare") {
              expect(request.move.digest).toBe(
                createHash("sha256").update(JSON.stringify(request.conversation)).digest("hex"),
              );
              if (continuationOnly) {
                expect(request).not.toHaveProperty("note");
                expect(request.move).not.toHaveProperty("noteDigest");
              } else expect(request.note).toContain("## Last test result\npassed");
              if (projectTerminal) expect(request.note).toContain("2 Project terminals");
            }
            if (request.kind === "prepare-part") {
              if (request.offset === 0) expect(request.note).toContain("## Objective");
              else expect(request).not.toHaveProperty("note");
            }
            const reply = await left.moves.send(peer, request);
            if (editDuringRelease && request.kind === "prepare" && reply?.status === "prepared") {
              editDuringRelease = false;
              duringExport(() => writeFile(notes, "Late local edit.\n"));
            }
            if (state === "untracked" && request.kind === "prepare" && ++preparations === 1)
              return undefined;
            if (request.kind === "prepare-part") {
              offsets.push(request.offset);
              if (request.offset > 0 && dropPart && reply?.status === "receiving") {
                dropPart = false;
                return undefined;
              }
            }
            if (request.kind === "activate" && reply?.status === "active" && !continued)
              expect(reply).not.toHaveProperty("newCheckout");
            if (request.kind === "activate" && loseReceipt && reply?.status === "active") {
              loseReceipt = false;
              return undefined;
            }
            return reply;
          };
          const complete = vi.fn(async () => "Check the release notes.");
          const sender = () =>
            new PersonalThreadMoves({
              threadHandOffProvider: {
                modelRule: () => undefined,
                readiness: () => "ready",
                complete,
              },
              ...source.options,
              ...left.moves,
              permissionVersion: left.direct.permissionVersion,
              activity: () => ({
                projectTerminal,
                projectTerminalCount: projectTerminal ? 2 : 0,
                blocking,
              }),
              send,
            });
          const run = (command: Parameters<PersonalThreadMoves["command"]>[0]) =>
            sender().command(command, actor, () => true, source.windowId);
          const preview = { kind: "preview", threadId, destination: target.id } as const;
          const unsaved = join(devbox, "private-notes.md");
          const localDraft = join(devbox, "notes draft.md");
          const destinationWork = async () => ({
            branch: await git("-C", devbox, "symbolic-ref", "HEAD"),
            head: await git("-C", devbox, "rev-parse", "HEAD"),
            staged: await git("-C", devbox, "diff", "--cached"),
            index: await readFile(join(devbox, ".git", "index")),
            draft: await readFile(localDraft),
            privateNotes: await readFile(unsaved),
          });
          const hasLocalWork = state === "edited" || state === "checkpoint";
          if (hasLocalWork) {
            await writeFile(unsaved, "Private text stays here.");
            await writeFile(localDraft, "Local staged edit.\n");
            await git("-C", devbox, "add", "notes draft.md");
            await writeFile(localDraft, "Local working edit.\n");
          }
          if (state === "edited") {
            const folder = join(devbox, "private folder");
            await mkdir(folder);
            const rules = join(folder, ".gitignore");
            await writeFile(rules, "*.tmp\n");
            const blocked = await run(preview);
            expect(blocked).toMatchObject({
              status: "refused",
              message:
                "On the destination, commit or stash changes to .gitignore first. Other working files stay as they are.",
            });
            expect(JSON.stringify(blocked)).not.toContain("private");
            expect(blocked).not.toHaveProperty("setup");
            expect(threadMoveHeld(sourceDb.journal, threadId)).toBe(false);
            await rm(rules);
          }
          const beforeMove = hasLocalWork ? await destinationWork() : undefined;
          const checkoutRoot = source.folder(created.thread);
          const notes = join(checkoutRoot, "notes draft.md");
          if (checkpoint) {
            const origin = sender();
            returnReceiver = origin;
            if (state === "checkpoint") {
              const release = holdSecretValue("feature/notes");
              const peer = vi.spyOn(left.moves, "send");
              try {
                expect(await run(preview)).toMatchObject({ status: "refused" });
                expect(
                  await origin.sendCheckpoint(threadId, target.id, undefined, () => true),
                ).toBe("skip");
                expect(peer).not.toHaveBeenCalled();
              } finally {
                peer.mockRestore();
                release();
              }
            }
            await writeFile(notes, "Tracked edit.");
            const privateFile = state.endsWith("excluded file") ? ".env" : "keep-local.md";
            const privatePath = join(checkoutRoot, privateFile);
            await writeFile(privatePath, "unselected text");
            blocking = "provider";
            expect(await origin.checkpointFingerprint(threadId)).toBeUndefined();
            blocking = undefined;
            expect(await origin.checkpointFingerprint(threadId)).toBeTruthy();
            const sent = await origin.sendCheckpoint(threadId, target.id, undefined, () => true);
            expect(sent).toHaveProperty("digest");
            expect(complete).not.toHaveBeenCalled();
            expect(threadMoveHeld(sourceDb.journal, threadId)).toBe(false);
            const list = () =>
              receiver.command({ kind: "list-checkpoints" }, actor, () => true, target.windowId);
            expect(await list()).toEqual({ status: "checkpoints", items: [] });
            network.stop(left.address);
            const offline = new PersonalThreadMoves({
              ...target.options,
              ...right.moves,
              admitsCheckpoint: (id) => id === target.windowId,
              sourceName: right.direct.moveSourceName,
              permissionVersion: right.direct.permissionVersion,
            });
            const waiting = await offline.command(
              { kind: "list-checkpoints" },
              actor,
              () => true,
              target.windowId,
            );
            expect(waiting).toMatchObject({
              status: "checkpoints",
              items: [{ from: "Laptop", mode: "code", title: "Write release notes" }],
            });
            if (waiting.status !== "checkpoints" || !waiting.items[0])
              throw Error("Expected a kept checkpoint");
            const resume = {
              kind: "continue-checkpoint",
              moveId: waiting.items[0].moveId,
            } as const;
            network.start(left.address);
            expect(await offline.command(resume, actor, () => true, target.windowId)).toMatchObject(
              { status: "refused", message: "Laptop is awake. Move the thread from there." },
            );
            network.stop(left.address);
            if (state === "checkpoint") {
              const rule = join(devbox, ".gitattributes");
              await writeFile(rule, "*.md text\n");
              expect(await offline.command(resume, actor, () => true, target.windowId)).toEqual({
                status: "refused",
                message:
                  "On the destination, commit or stash changes to .gitattributes first. Other working files stay as they are.",
              });
              await rm(rule);
            }
            const result = await offline.command(resume, actor, () => true, target.windowId);
            expect(result).toMatchObject({ status: "checkpoint-started", mode: "code" });
            if (result.status !== "checkpoint-started") throw Error("Missing destination");
            const id = decodeThreadId(result.threadId);
            const restored = target.folder((await target.service.read(target.windowId, id)).thread);
            if (beforeMove) expect(await destinationWork()).toEqual(beforeMove);
            expect(await readFile(join(restored, "notes draft.md"), "utf8")).toBe("Tracked edit.");
            await expect(stat(join(restored, privateFile))).rejects.toMatchObject({
              code: "ENOENT",
            });
            expect(personalMoveHistory(targetDb).note(id)).toContain("1 new file");
            expect(threadMoveHeld(sourceDb.journal, threadId)).toBe(false);
            const diverged = state !== "checkpoint";
            if (state.endsWith("files")) {
              await rm(privatePath);
              await writeFile(join(checkoutRoot, "another.md"), "also private");
            } else if (state === "checkpoint with a concurrent edit") {
              duringExport(() => writeFile(notes, "An edit during wake reconciliation."));
            } else if (state === "checkpoint with a changed origin") {
              duringExport(async () => {
                await git(
                  "-C",
                  checkoutRoot,
                  "remote",
                  "set-url",
                  "origin",
                  "https://example.invalid/owner/other.git",
                );
              });
            } else if (state === "checkpoint with a new artifact") {
              const version = decodeCanvasVersion({
                schemaVersion: CANVAS_SCHEMA_VERSION,
                canvasId: randomUUID(),
                versionId: randomUUID(),
                sequence: 1,
                createdBy: actor,
                createdAt: clock(),
                definition: {
                  schemaVersion: CANVAS_SCHEMA_VERSION,
                  title: "Release notes",
                  provenance: {
                    mode: "code",
                    hostId: "local",
                    projectId: source.projectId,
                    threadId,
                    actor,
                    providerInstanceId: source.provider.id,
                    modelId: "model-a",
                    createdAt: clock(),
                  },
                  sourceManifest: [],
                  blocks: [
                    {
                      blockId: "title",
                      schemaVersion: CANVAS_SCHEMA_VERSION,
                      kind: "heading",
                      level: 1,
                      text: "Release",
                    },
                  ],
                },
              });
              duringExport(async () => {
                const read = source.options.checkoutMoves.checkpointFingerprint;
                vi.spyOn(
                  source.options.checkoutMoves,
                  "checkpointFingerprint",
                ).mockImplementationOnce(async (...args) => {
                  const state = await read(...args);
                  sourceDb.canvasProjection.applyVersion(version.canvasId, version);
                  return state;
                });
              });
            } else if (diverged) await writeFile(privatePath, "updated private draft");
            network.start(left.address);
            await receiver.reportCheckpoints();
            if (state === "checkpoint with a concurrent edit")
              expect(await readFile(notes, "utf8")).toBe("An edit during wake reconciliation.");
            expect(threadMoveHeld(sourceDb.journal, threadId)).toBe(!diverged);
            if (state === "checkpoint with a new artifact") {
              const entry = sourceDb.canvasProjection.byThread({
                mode: "code",
                projectId: source.projectId,
                threadId,
              })[0];
              if (!entry) throw Error("Missing artifact created during reconciliation.");
              const before = await origin.checkpointFingerprint(threadId);
              sourceDb.canvasProjection.applyVersion(
                entry.canvasId,
                decodeCanvasVersion({
                  ...entry.currentVersion,
                  sequence: 2,
                  versionId: randomUUID(),
                }),
              );
              expect(await origin.checkpointFingerprint(threadId)).not.toBe(before);
            }
            expect(await run({ kind: "inspect", threadId })).toMatchObject(
              diverged
                ? { status: "available", alsoContinuesOn: "Devbox" }
                : { status: "complete", continuedOn: "Devbox", destinationThreadId: id },
            );
            expect(
              await receiver.command(
                { kind: "inspect", threadId: id },
                actor,
                () => true,
                target.windowId,
              ),
            ).toMatchObject({
              status: "available",
              ...(diverged ? { alsoContinuesOn: "Laptop" } : {}),
            });
            expect(threadMoveHeld(targetDb.journal, id)).toBe(false);
            return id;
          }
          if (state === "handover") {
            const remote = join(root, "origin.git");
            await git("clone", "--bare", devbox, remote);
            await git("-C", laptop, "config", "user.name", "Owner");
            await git("-C", laptop, "config", "user.email", "owner@example.invalid");
            const note = "Finish the release notes and verify the references.";
            const command = {
              kind: "preview-handover",
              threadId,
              destination: target.id,
              note,
            } as const;
            const runGit = boundedGit.runBoundedGit;
            let failed = true;
            // Only substitute the fixture transport. Use real Git for every read, commit, push and fetch.
            const transport = vi
              .spyOn(boundedGit, "runBoundedGit")
              .mockImplementation((options) => {
                if (!options.args.includes(origin)) return runGit(options);
                return runGit({
                  ...options,
                  args: options.args.map((arg) =>
                    arg === origin
                      ? failed && options.args.includes("push")
                        ? remote + "-offline"
                        : remote
                      : arg,
                  ),
                  env: { ...options.env, GIT_ALLOW_PROTOCOL: "file" },
                });
              });
            try {
              await writeFile(notes, "Staged version.\n");
              await git("-C", checkoutRoot, "add", "notes draft.md");
              await writeFile(notes, "Reviewed version.\n");
              await writeFile(join(checkoutRoot, ".env"), "Local only");
              await mkdir(join(checkoutRoot, "local-cache"));
              await writeFile(join(checkoutRoot, "local-cache", "private.txt"), "Private data.");
              const refs = () => git("-C", checkoutRoot, "show-ref");
              const before = await refs();
              expect(
                await run({ ...command, note: "Path /Users/owner/private.txt" }),
              ).toMatchObject({ status: "refused" });
              const review = await run(command);
              expect(review).toMatchObject({
                status: "handover-review",
                note,
                paths: ["notes draft.md"],
                excluded: 1,
                origin,
              });
              expect(await refs()).toEqual(before);
              expect(
                transport.mock.calls.some(
                  ([call]) => call.args.includes("push") || call.args.includes("commit-tree"),
                ),
              ).toBe(false);
              if (review.status !== "handover-review") throw Error("No review.");
              const confirm = {
                ...command,
                kind: "publish-handover",
                review: review.review,
              } as const;
              await writeFile(notes, "Later version.\n");
              expect(await run(confirm)).toMatchObject({ status: "refused" });
              expect(await refs()).toEqual(before);
              await writeFile(notes, "Reviewed version.\n");
              expect(await run(confirm)).toMatchObject({
                status: "handover-saved",
                pushed: false,
                notified: false,
              });
              expect(await git("-C", checkoutRoot, "show", ":notes draft.md")).toBe(
                "Staged version.",
              );
              expect(await readFile(notes, "utf8")).toBe("Reviewed version.\n");
              expect(await git("-C", checkoutRoot, "rev-parse", "HEAD")).toBe(head);
              const tip = await git("-C", checkoutRoot, "rev-parse", review.branch);
              failed = false;
              const published = await run(confirm);
              expect(published).toMatchObject({
                status: "handover-saved",
                pushed: true,
                notified: true,
                commit: tip,
              });
              expect(await run(confirm)).toEqual(published);
              expect(await git("-C", remote, "rev-parse", "main")).toBe(head);
              expect(await git("-C", remote, "rev-parse", review.branch)).toBe(tip);
              expect(await git("-C", remote, "ls-tree", "--name-only", tip)).not.toMatch(
                /local-cache|\.env/,
              );
              expect(await git("-C", remote, "show", tip + ":notes draft.md")).toBe(
                "Reviewed version.",
              );
              expect(await git("-C", remote, "show", "-s", "--format=%B", tip)).toContain(note);
              expect(targetDb.readThreadsWithCheckout()).toHaveLength(0);
              const extra = join(root, "second");
              await git("clone", "--local", devbox, extra);
              await git("-C", extra, "remote", "set-url", "origin", origin);
              const duplicate = await host(targetDb, extra, b, "Second", right.hostId);
              const unrelated = join(root, "other");
              await git("clone", "--local", devbox, unrelated);
              await host(targetDb, unrelated, b, "Other", right.hostId);
              const home = (cmd: Parameters<PersonalThreadMoves["command"]>[0]) =>
                receiver.command(cmd, actor, () => true, target.windowId);
              const list = await home({ kind: "list-handovers" });
              if (list.status !== "handovers") throw Error("No handovers.");
              expect(list.items).toHaveLength(1);
              const item = list.items[0];
              expect(item?.projects.map((p) => p.name).sort()).toEqual(["Devbox", "Second"]);
              if (!item) throw Error("Missing notice.");
              const choose = {
                kind: "continue-handover",
                handoverId: item.handoverId,
                projectChoice: {
                  projectId: target.projectId,
                  bindingRevisionId: target.bindingRevisionId,
                },
              } as const;
              expect(
                await home({
                  ...choose,
                  projectChoice: { ...choose.projectChoice, projectId: duplicate.projectId },
                }),
              ).toMatchObject({ status: "refused" });
              grantReplaced = true;
              expect(await home(choose)).toMatchObject({ status: "refused" });
              expect(await home({ kind: "list-handovers" })).toEqual({
                status: "handovers",
                items: [],
              });
              expect(targetDb.readThreadsWithCheckout()).toHaveLength(0);
              grantReplaced = false;
              const continued = await home(choose);
              expect(continued).toMatchObject({ status: "handover-started" });
              if (continued.status !== "handover-started") throw Error("No continuation.");
              expect(await home(choose)).toEqual(continued);
              expect(await home({ kind: "list-handovers" })).toEqual({
                status: "handovers",
                items: [],
              });
              expect(targetDb.readThreadsWithCheckout()).toHaveLength(1);
              const id = decodeThreadId(continued.threadId);
              const { thread } = await target.service.read(target.windowId, id);
              expect(thread).toMatchObject({
                projectId: target.projectId,
                strict: true,
                providerInstanceId: target.provider.id,
              });
              expect(await git("-C", target.folder(thread), "rev-parse", "HEAD")).toBe(tip);
              expect(personalMoveHistory(targetDb).peek(id)?.text).toContain(note);
              expect(targetDb.readCheckoutRuntimeWorks(id)).toEqual([]);
              expect(threadMoveHeld(sourceDb.journal, threadId)).toBe(false);
              return id;
            } finally {
              transport.mockRestore();
            }
          }
          if (state === "untracked") {
            await git(
              "-C",
              devbox,
              "remote",
              "set-url",
              "origin",
              "https://example.invalid/owner/unrelated.git",
            );
            const missing = await run(preview);
            expect(missing).toMatchObject({
              status: "refused",
              message: expect.stringContaining("Devbox needs a Project with the same repository."),
              setup: { projectId: source.projectId, destination: target.id, name: "Devbox" },
            });
            expect(JSON.stringify(missing)).not.toContain("example.invalid");
            expect(threadMoveHeld(sourceDb.journal, threadId)).toBe(false);
            await git("-C", devbox, "remote", "set-url", "origin", origin);
            const path = "drafts/new notes.md";
            const text = "Keep this unstaged.\n";
            const selectedUntracked = [path];
            await mkdir(join(checkoutRoot, "drafts"));
            await mkdir(join(checkoutRoot, "local-cache"));
            await writeFile(join(checkoutRoot, path), text);
            await writeFile(join(checkoutRoot, "keep-local.md"), "unselected text");
            await writeFile(join(checkoutRoot, "local-cache", "ignored.txt"), "ignored text");
            await writeFile(join(checkoutRoot, ".env"), "Local only");
            blocking = "debugger";
            expect(await run(preview)).toMatchObject({
              status: "refused",
              message: expect.stringMatching(/debug/i),
            });
            blocking = "provider";
            expect(await run(preview)).toMatchObject({
              status: "refused",
              message: expect.stringMatching(/background task/i),
            });
            blocking = "thread-terminal";
            expect(await run(preview)).toMatchObject({
              status: "refused",
              message: expect.stringMatching(/thread terminal/i),
            });
            expect(threadMoveHeld(sourceDb.journal, threadId)).toBe(false);
            blocking = undefined;
            const first = await run(preview);
            expect(first).toMatchObject({
              status: "preview",
              sourceProjectTerminal: true,
              untracked: [path, "keep-local.md"],
              selectedUntracked: [],
              excludedUntracked: 1,
            });
            if (first.status !== "preview") throw new Error("Missing new-file review.");
            expect(JSON.stringify(first)).not.toMatch(/local-cache|[.]env|unselected text/);
            expect(await run({ ...preview, kind: "confirm", review: first.review })).toMatchObject({
              status: "refused",
            });
            for (const candidate of [
              "../no.md",
              "local-cache/ignored.txt",
              ".env",
              "notes draft.md",
            ])
              expect(await run({ ...preview, selectedUntracked: [candidate] })).toMatchObject({
                status: "refused",
              });
            const selection = { ...preview, selectedUntracked };
            await writeFile(join(checkoutRoot, path), "Private path /Users/owner/private");
            expect(await run(selection)).toMatchObject({ status: "refused" });
            await writeFile(join(checkoutRoot, path), text);
            olderDestination = true;
            expect(await run(selection)).toMatchObject({ status: "refused" });
            olderDestination = false;
            const reviewed = await run(selection);
            if (reviewed.status !== "preview") throw new Error("Missing selected-file review.");
            expect(reviewed.selectedUntracked).toEqual(selectedUntracked);
            expect(reviewed.bytes).toBeGreaterThan(first.bytes);
            expect(reviewed.review).not.toBe(first.review);
            expect(JSON.stringify(reviewed)).not.toContain("Keep this unstaged");
            const confirm = { ...selection, kind: "confirm", review: reviewed.review } as const;
            projectTerminal = false;
            expect(await run(confirm)).toMatchObject({ status: "refused" });
            projectTerminal = true;
            expect(await run({ ...confirm, selectedUntracked: [] })).toMatchObject({
              status: "refused",
            });
            await writeFile(join(checkoutRoot, path), "Changed");
            expect(await run(confirm)).toMatchObject({ status: "refused" });
            await writeFile(join(checkoutRoot, path), text);
            expect(threadMoveHeld(sourceDb.journal, threadId)).toBe(false);
            // A route preference changes neither endpoint nor the reviewed grant.
            expect(network.dialled.at(-1)).toBe("192.168.0.2");
            const endpoint = right.direct.endpoint();
            if (!endpoint) throw Error("Missing verified routes");
            expect(
              await left.direct.change(
                {
                  kind: "order-routes",
                  id: endpoint.id,
                  expectedVersion: 1,
                  expectedOrderVersion: 0,
                  order: [endpoint.origin, ...(endpoint.routes ?? [])],
                },
                actor,
                () => true,
              ),
            ).toMatchObject({ status: "saved" });
            expect(await run(confirm)).toMatchObject({ status: "pending", canCancel: true });
            expect(network.dialled.at(-1)).toBe(right.address);
            network.stop(right.address);
            projectTerminal = false;
            expect(await run({ kind: "retry", threadId })).toMatchObject({
              status: "pending",
              canCancel: true,
              projectTerminalChanged: true,
            });
            expect(preparations).toBe(1);
            projectTerminal = true;
            const later = join(checkoutRoot, "another.md");
            await writeFile(later, "New after confirmation");
            expect(await run({ kind: "retry", threadId })).toMatchObject({
              status: "pending",
              canCancel: true,
            });
            expect(preparations).toBe(1);
            await rm(later);
            expect(await run({ kind: "retry", threadId })).toMatchObject({
              status: "pending",
              canCancel: false,
            });
            const completed = await run({ kind: "retry", threadId });
            if (completed.status !== "complete") throw new Error("Missing receipt");
            expect(network.dialled.at(-1)).toBe("192.168.0.2");
            network.stop(left.address);
            const id = decodeThreadId(completed.destinationThreadId);
            const { thread } = await target.service.read(target.windowId, id);
            const folder = target.folder(thread);
            expect(await git("-C", folder, "ls-files", "--others", "--exclude-standard")).toBe(
              path,
            );
            for (const root of [checkoutRoot, folder]) {
              expect(await readFile(join(root, path), "utf8")).toBe(text);
              expect(await git("-C", root, "diff", "--cached", "--name-only")).toBe("");
            }
            expect(await readFile(join(checkoutRoot, "keep-local.md"), "utf8")).toBe(
              "unselected text",
            );
            for (const name of ["keep-local.md", "local-cache/ignored.txt", ".env"])
              await expect(stat(join(folder, name))).rejects.toMatchObject({ code: "ENOENT" });
            return id;
          }
          if (state === "clean") {
            olderDestination = true;
            const paused = await run(preview);
            expect(paused).toMatchObject({ status: "preview", canSummarize: false });
            expect(paused).not.toHaveProperty("canStartCheckout");
            if (paused.status !== "preview") throw new Error("Missing compatible preview.");
            expect(
              await run({
                ...preview,
                kind: "confirm",
                review: paused.review,
                continueCheckout: true,
              }),
            ).toMatchObject({ status: "refused" });
            expect(threadMoveHeld(sourceDb.journal, threadId)).toBe(false);
            expect(targetDb.readThreadsWithCheckout()).toHaveLength(0);
            olderDestination = false;
          }
          if (state === "large" && dials) {
            await truncate(notes, 65 * 1024 * 1024);
            expect(await run(preview)).toMatchObject({
              status: "refused",
              message: expect.stringMatching(/64 MiB.*stay/i),
            });
            const megabyte = 1024 * 1024;
            await writeFile(notes, "A paragraph. ".repeat(Math.floor((49 * megabyte) / 13)));
            expect(await run(preview)).toMatchObject({ status: "preview" });
            // A multibyte character crosses both process and wire buffer boundaries.
            const text =
              "a".repeat(65535) +
              "é" +
              "Longer paragraph. ".repeat(Math.floor((51 * megabyte) / 18));
            const sum = createHash("sha256").update(text).digest("hex");
            await writeFile(notes, text);
            await git("-C", checkoutRoot, "add", "--", "notes draft.md");
            const large = await run(preview);
            if (large.status !== "preview") throw new Error("Missing review of the staged file.");
            expect(large.bytes).toBeGreaterThan(50 * megabyte);
            // Besides the incoming data the destination needs its own checkout and transaction log.
            expect(large.estimatedDestinationBytes).toBeGreaterThan(3 * large.bytes + megabyte);
            expect(JSON.stringify(large)).not.toContain("Longer paragraph");
            expect(offsets).toEqual([]);
            expect(await run({ ...preview, kind: "confirm", review: large.review })).toMatchObject({
              status: "pending",
              canCancel: true,
            });
            expect(offsets).toHaveLength(2);
            expect(targetDb.readThreadsWithCheckout()).toHaveLength(0);
            expect(await run({ kind: "retry", threadId })).toMatchObject({
              status: "pending",
              canCancel: false,
            });
            expect(offsets.slice(2, 4)).toEqual([0, 2 * (offsets[1] ?? 0)]);
            const completed = await run({ kind: "retry", threadId });
            if (completed.status !== "complete") throw new Error("No final receipt");
            expect(dials.mock.calls.filter(([address]) => address === "192.168.0.2")).toHaveLength(
              1,
            );
            expect(
              dials.mock.calls.filter(([address]) => address === right.address).length,
            ).toBeGreaterThanOrEqual(offsets.length);
            dials.mockRestore();
            network.stop(left.address);
            const id = decodeThreadId(completed.destinationThreadId);
            const { thread } = await target.service.read(target.windowId, id);
            const folder = target.folder(thread);
            expect(
              createHash("sha256")
                .update(await readFile(join(folder, "notes draft.md")))
                .digest("hex"),
            ).toBe(sum);
            expect(await git("-C", folder, "rev-parse", ":notes draft.md")).toBe(
              await git("-C", checkoutRoot, "rev-parse", ":notes draft.md"),
            );
            expect(targetDb.readThreadsWithCheckout()).toHaveLength(1);
            return id;
          }
          if (state === "edited") {
            expect(threadMoveHeld(sourceDb.journal, threadId)).toBe(false);
            await writeFile(notes, Buffer.from([0, 1, 2]));
            expect(await run(preview)).toMatchObject({ status: "refused" });
            const localSecret = join(checkoutRoot, ".env");
            await writeFile(localSecret, "Local configuration");
            await git("-C", checkoutRoot, "add", "--", ".env");
            await writeFile(notes, "Text now.");
            expect(await run(preview)).toMatchObject({ status: "refused" });
            await git("-C", checkoutRoot, "rm", "--cached", "--", ".env");
            await rm(localSecret);
            await writeFile(notes, "First staged draft.\n");
            await writeFile(join(checkoutRoot, "new.md"), "New chapter.\n");
            await git("-C", checkoutRoot, "add", "--", "notes draft.md", "new.md");
            await rm(join(checkoutRoot, "remove.md"));
            await writeFile(notes, "Contains a local path /Users/owner/notes.\n");
            expect(await run(preview)).toMatchObject({ status: "refused" });
            await writeFile(notes, "Last working edit.\n");
            target.canRestoreFiles.mockResolvedValueOnce(false);
            expect(await run(preview)).toMatchObject({ status: "refused" });
            expect(threadMoveHeld(sourceDb.journal, threadId)).toBe(false);
            expect(targetDb.readThreadsWithCheckout()).toHaveLength(0);
          }
          let tip = head;
          if (withCommits) {
            for (const message of ["Draft a chapter", "Revise the chapter"]) {
              await writeFile(notes, message + "\n");
              await git(
                "-C",
                checkoutRoot,
                "-c",
                "user.name=Test",
                "-c",
                "user.email=test@example.invalid",
                "-c",
                "commit.gpgSign=false",
                "commit",
                "-am",
                message,
              );
            }
            tip = await git("-C", checkoutRoot, "rev-parse", "HEAD");
            if (state === "committed") await writeFile(notes, "Still editing the chapter.\n");
          }
          const review = await run(preview);
          expect(review).toMatchObject({
            status: "preview",
            ...(withAttachment
              ? { attachmentReview: [{ turn: 1, name: "sketch.md", bytes: 5 }] }
              : { canStartCheckout: true }),
            turns: 1,
            provider: target.provider.id,
            checkout: {
              project: { projectId: target.projectId },
              checkout: { branch: "feature/notes", head: tip },
            },
          });
          if (review.status !== "preview") throw new Error("Missing preview.");
          if (continuationOnly) expect(review.canSummarize).toBe(false);
          if (withCommits) {
            expect(review).toMatchObject({
              checkout: { checkout: { commits: { base: head, count: 2 } } },
              commitReview: ["Draft a chapter", "Revise the chapter"].map((subject) => ({
                subject,
                paths: ["notes draft.md"],
              })),
            });
            await expect(git("-C", devbox, "cat-file", "-e", tip)).rejects.toThrow();
          }
          if (state === "edited") {
            expect(review.checkout?.project.versions).toBeDefined();
            expect(review).toMatchObject({
              workingChanges: [
                { path: "new.md", staged: true, unstaged: false },
                { path: "notes draft.md", staged: true, unstaged: true },
                { path: "remove.md", staged: false, unstaged: true },
              ],
            });
            expect(JSON.stringify(review)).not.toContain("First staged draft.");
            await writeFile(notes, "A newer working edit.\n");
            expect(await run({ ...preview, kind: "confirm", review: review.review })).toMatchObject(
              { status: "refused" },
            );
            expect(threadMoveHeld(sourceDb.journal, threadId)).toBe(false);
            await writeFile(notes, "Last working edit.\n");
          }
          const secondRoot = join(root, "private-duplicate-folder");
          await git("clone", "--local", laptop, secondRoot);
          await git("-C", secondRoot, "remote", "set-url", "origin", origin);
          const duplicate = await host(targetDb, secondRoot, b, "Second", right.hostId);
          const projectChoice = {
            projectId: duplicate.projectId,
            bindingRevisionId: duplicate.bindingRevisionId,
          };
          // An unrelated Project with the same origin cannot broaden this offer.
          expect(await run({ ...preview, projectChoice })).toMatchObject({ status: "refused" });
          target.allowed.add(duplicate.projectId);
          const choices = await run(preview);
          expect(choices).toMatchObject({
            status: "projects",
            projects: expect.arrayContaining([
              { ...projectChoice, name: "Second" },
              {
                projectId: target.projectId,
                bindingRevisionId: target.bindingRevisionId,
                name: "Devbox",
              },
            ]),
          });
          expect(JSON.stringify(choices)).not.toContain("private-duplicate-folder");
          const chosen = await run({ ...preview, projectChoice });
          if (chosen.status !== "preview") throw new Error("Missing selected Project preview.");
          expect(chosen.checkout?.project.projectId).toBe(duplicate.projectId);
          target.allowed.delete(duplicate.projectId);
          expect(
            await run({ ...preview, kind: "confirm", projectChoice, review: chosen.review }),
          ).toMatchObject({ status: "refused" });
          expect(threadMoveHeld(sourceDb.journal, threadId)).toBe(false);
          expect(targetDb.readThreadsWithCheckout()).toHaveLength(0);
          const localChange = join(source.folder(created.thread), "local.md");
          await writeFile(localChange, "Still editing.");
          expect(await run({ ...preview, kind: "confirm", review: review.review })).toMatchObject({
            status: "refused",
            message: expect.stringMatching(/working files/i),
          });
          expect(threadMoveHeld(sourceDb.journal, threadId)).toBe(false);
          await rm(localChange);
          if (state === "edited") {
            const create = target.managedThreadCreation.commit;
            vi.spyOn(target.managedThreadCreation, "commit").mockImplementationOnce(
              async (...args) => {
                const prepared = await create(...args);
                if (prepared.status === "created")
                  throw new Error("Interrupted before thread binding.");
                return prepared;
              },
            );
          }
          expect(left.direct.inventory().links[0]?.lastUsedAt).toBeUndefined();
          const selection = withFiles ? { selectedUntracked: ["unpublished.md"] } : {};
          if (withFiles) await writeFile(join(checkoutRoot, "unpublished.md"), "Reviewed.");
          const finalReview = withFiles ? await run({ ...preview, ...selection }) : review;
          if (finalReview.status !== "preview") throw new Error("Missing final review.");
          const confirm = {
            ...selection,
            kind: "confirm",
            threadId,
            destination: target.id,
            review: finalReview.review,
            ...(state !== "clean" && state !== "committed only"
              ? { continueCheckout: true as const }
              : {}),
          } as const;
          expect(await run({ ...confirm, continueFolder: true })).toMatchObject({
            status: "refused",
          });
          // Two windows can have valid offers for the same review. Pause after the
          // paid turn while the final test result is still being read.
          const confirmFromTwoWindows = async () => {
            const local = sender();
            const second = decodeWindowId(randomUUID());
            source.windows.add(second);
            for (const windowId of [source.windowId, second])
              expect(await local.command(preview, actor, () => true, windowId)).toMatchObject({
                status: "preview",
                review: confirm.review,
                canSummarize: true,
              });
            const entered = Promise.withResolvers<void>();
            const release = Promise.withResolvers<void>();
            const verdict = source.options.checkoutMoves.testVerdict;
            vi.spyOn(source.options.checkoutMoves, "testVerdict").mockImplementationOnce(
              async (...args) => {
                entered.resolve();
                await release.promise;
                return verdict(...args);
              },
            );
            const paid = { ...confirm, summarize: true } as const;
            const first = local.command(paid, actor, () => true, source.windowId);
            try {
              await Promise.race([
                entered.promise,
                first.then(() => {
                  throw new Error("No verdict requested.");
                }),
              ]);
              expect(complete).toHaveBeenCalledOnce();
              expect(threadMoveHeld(sourceDb.journal, threadId)).toBe(false);
              expect(await local.command(paid, actor, () => true, second)).toMatchObject({
                status: "refused",
              });
              expect(complete).toHaveBeenCalledOnce();
            } finally {
              release.resolve();
            }
            return first;
          };
          let confirmed = state === "clean" ? await confirmFromTwoWindows() : await run(confirm);
          if (state === "edited") {
            expect(confirmed).toMatchObject({ status: "pending", canCancel: true });
            expect(targetDb.readThreadsWithCheckout()).toHaveLength(0);
            expect(await readFile(notes, "utf8")).toBe("Late local edit.\n");
            await writeFile(notes, "Last working edit.\n");
            confirmed = await run({ kind: "retry", threadId });
          }
          expect(complete).toHaveBeenCalledTimes(state === "clean" ? 1 : 0);
          if (continued) {
            expect(confirmed).toMatchObject({
              status: "complete",
              nextCheckout: {
                submissionId: moveId,
                expectedVersion: 1,
                checkoutId: targetDb.readThreadsWithCheckout()[0]?.checkoutId,
              },
            });
          } else expect(confirmed).toMatchObject({ status: "pending", canCancel: false });
          if (state === "edited") {
            expect(loseReceipt).toBe(true);
            expect(targetDb.readThreadsWithCheckout()).toHaveLength(0);
            const pendingFolder = target.restoredRoot();
            expect(pendingFolder).not.toBe("");
            const pendingNotes = join(pendingFolder, "notes draft.md");
            await writeFile(pendingNotes, "Edited during the interruption.\n");
            expect(await run({ kind: "retry", threadId })).toMatchObject({
              status: "pending",
              canCancel: false,
            });
            expect(await readFile(pendingNotes, "utf8")).toBe("Edited during the interruption.\n");
            expect(targetDb.readThreadsWithCheckout()).toHaveLength(0);
            await writeFile(pendingNotes, "Last working edit.\n");
            expect(await run({ kind: "retry", threadId })).toMatchObject({
              status: "pending",
              canCancel: false,
            });
          }
          expect(loseReceipt).toBe(false);
          expect(network.dialled.at(-1)).toBe(state === "edited" ? "192.168.0.2" : right.address);
          for (const side of [left, right])
            expect(side.reopenLinks().inventory().links[0]?.lastUsedAt).toBeDefined();
          expect(targetDb.readThreadsWithCheckout()).toHaveLength(1);
          await expect(
            source.service.execute(source.windowId, {
              kind: THREAD_COMMAND.checkout.rename,
              threadId,
              expectedVersion: created.thread.version,
              title: "Race",
            }),
          ).rejects.toMatchObject({ failure: { category: "unavailable" } });
          const result = await run({ kind: "retry", threadId });
          if (result.status !== "complete") throw new Error("Retry did not recover the receipt.");
          expect(result).not.toHaveProperty("nextCheckout");
          expect(await run(confirm)).not.toHaveProperty("nextCheckout");
          expect(await run({ kind: "inspect", threadId })).not.toHaveProperty("nextCheckout");
          expect(await run({ kind: "retry", threadId })).toEqual(result);
          const id = decodeThreadId(result.destinationThreadId);
          const workspace = defaultWindowWorkspace(target.windowId);
          const received = {
            persistence: targetDb,
            self: target.id,
            sourceName: (peer: string) => (peer === source.id ? "Laptop" : undefined),
            listsFolderless: () => false,
          };
          expect(receivedMoves({ ...received, workspace })).toEqual([]);
          expect(
            receivedMoves({
              ...received,
              workspace: {
                ...workspace,
                contextByMode: {
                  ...workspace.contextByMode,
                  code: contextKeyForProject("code", LOCAL_HOST_ID, target.projectId, devbox),
                },
              },
            }),
          ).toEqual([{ mode: "code", threadId: id, from: "Laptop" }]);
          const { thread, checkout } = await target.service.read(target.windowId, id);
          expect(thread).toMatchObject({
            strict: true,
            executionPolicy: "approval-gated",
            providerInstanceId: target.provider.id,
            modelId: target.modelId,
            projectId: target.projectId,
          });
          expect(checkout).toMatchObject({ kind: "managed-worktree", head: { oid: tip } });
          expect(await git("-C", target.folder(thread), "rev-parse", "HEAD")).toBe(tip);
          if (withCommits) {
            const retained = targetDb.connection
              .prepare("SELECT body_text FROM text_content_store WHERE thread_id = ?")
              .all(id);
            expect(retained).toHaveLength(2);
            expect(JSON.stringify(retained)).not.toContain("Revise the chapter");
            expect(await git("-C", devbox, "rev-parse", "HEAD")).toBe(head);
            expect(await git("-C", devbox, "status", "--porcelain")).toBe("");
            for (const folder of [checkoutRoot, target.folder(thread)]) {
              expect(await git("-C", folder, "show", "HEAD:notes draft.md")).toBe(
                "Revise the chapter",
              );
              expect(await readFile(join(folder, "notes draft.md"), "utf8")).toBe(
                state === "committed" ? "Still editing the chapter.\n" : "Revise the chapter\n",
              );
            }
          }
          if (continued) {
            const receipts = new ManagedWorktreeReceiptStore({ dataDirectory: b });
            const preparation = new WorktreePreparationService({
              processRecovery: "ready",
              journal: targetDb.journal,
              actor,
              clock,
              uuid: randomUUID,
              loadReceipt: (receiptId) => receipts.load(receiptId),
              execute: vi.fn(),
            });
            const input = {
              thread,
              checkout,
              root: target.folder(thread),
              operationId: decodeCodeOperationId(moveId),
            };
            const persistence = target.options.persistence;
            const inspect = () => inspectMovedCheckoutTurn(persistence, preparation, input);
            expect((await inspect())?.()).toBe(true);
            if (withFiles) {
              const extra = join(input.root, "unrelated.md");
              await writeFile(extra, "Added following activation.");
              expect(await inspect()).toBeUndefined();
              await rm(extra);
              expect((await inspect())?.()).toBe(true);
            }
            // A session-only grant can change the effective level without a new thread version.
            expect(
              await inspectMovedCheckoutTurn(persistence, preparation, {
                ...input,
                thread: { ...thread, executionPolicy: "full-access" },
              }),
            ).toBeUndefined();
            expect(
              await inspectMovedCheckoutTurn(
                {
                  ...persistence,
                  readProviderInstance: () =>
                    decodeProviderInstance({ ...target.provider, version: 2 }),
                },
                preparation,
                input,
              ),
            ).toBeUndefined();
            expect(
              await inspectMovedCheckoutTurn(persistence, preparation, {
                ...input,
                operationId: decodeCodeOperationId(randomUUID()),
              }),
            ).toBeUndefined();
            vi.spyOn(preparation, "inspect").mockResolvedValueOnce({
              status: "refused",
              message: "Worktree setup is pending.",
            });
            expect(await inspect()).toBeUndefined();
            const file = join(input.root, "notes draft.md");
            await writeFile(file, "Work after the move.\n");
            expect(await inspect()).toBeUndefined();
            await writeFile(
              file,
              withCommits ? "Still editing the chapter.\n" : "Starting draft.\n",
            );
            await git("-C", input.root, "switch", "-c", "different-branch");
            expect(await inspect()).toBeUndefined();
          }
          if (state === "edited") {
            for (const folder of [checkoutRoot, target.folder(thread)]) {
              expect(await git("-C", folder, "show", ":notes draft.md")).toBe(
                "First staged draft.",
              );
              expect(await readFile(join(folder, "notes draft.md"), "utf8")).toBe(
                "Last working edit.\n",
              );
              expect(await readFile(join(folder, "new.md"), "utf8")).toBe("New chapter.\n");
              expect(await git("-C", folder, "show", ":remove.md")).toBe("Old.");
              await expect(stat(join(folder, "remove.md"))).rejects.toMatchObject({
                code: "ENOENT",
              });
            }
            expect(await destinationWork()).toEqual(beforeMove);
            await expect(
              stat(join(target.folder(thread), "private-notes.md")),
            ).rejects.toMatchObject({ code: "ENOENT" });
            expect(await git("-C", laptop, "status", "--porcelain")).toBe("");
            // A return uses a fresh worktree. The two earlier checkouts remain evidence
            // of the staged and working versions at their respective handoffs.
            const back = (command: Parameters<PersonalThreadMoves["command"]>[0]) =>
              receiver.command(command, actor, () => true, target.windowId);
            const goBack = { kind: "preview", threadId: id, destination: source.id } as const;
            expect(await back(goBack)).toMatchObject({ status: "refused" });
            network.start(right.address);
            for (const [local, remote] of [
              [left, right],
              [right, left],
            ] as const) {
              const peer = remote.direct.endpoint();
              if (!peer) throw new Error("Missing private endpoint.");
              expect(
                await local.direct.change(
                  {
                    kind: "approve",
                    expectedVersion: 1,
                    peer,
                    access: {
                      incoming: "off",
                      outgoing: true,
                      sendMoves: true,
                      receiveMoves: true,
                      projects: "all",
                    },
                  },
                  actor,
                  () => true,
                ),
              ).toMatchObject({ status: "saved" });
            }
            returnReceiver = new PersonalThreadMoves({
              ...source.options,
              ...left.moves,
              sourceName: left.direct.moveSourceName,
              permissionVersion: left.direct.permissionVersion,
            });
            expect(await back({ kind: "inspect", threadId: id })).toMatchObject({
              status: "available",
              previousComputer: source.id,
            });
            const devboxFile = join(target.folder(thread), "notes draft.md");
            await writeFile(devboxFile, "Edited on the devbox.\n");
            const reviewed = await back(goBack);
            expect(reviewed).toMatchObject({ status: "preview" });
            if (reviewed.status !== "preview") throw new Error("Missing return preview");
            expect(reviewed.canSummarize).toBe(true);
            const returned = await back({
              ...goBack,
              kind: "confirm",
              review: reviewed.review,
              summarize: true,
            });
            expect(returned).toMatchObject({ status: "complete" });
            if (returned.status !== "complete") throw new Error("Return move failed");
            expect(await back({ kind: "retry", threadId: id })).toMatchObject(returned);
            expect(returnSummary).toHaveBeenCalledOnce();
            expect(returnSummary.mock.calls[0]?.[0].prompt.split("--- transcript ---")[1]).toBe(
              `\n\nuser:\n${prompt}\n\nassistant:\n${answer}\n\nuser:\n${next.prompt}\n\nassistant:\n${next.answer}`,
            );
            const again = decodeThreadId(returned.destinationThreadId);
            const current = await source.service.read(source.windowId, again);
            const restored = source.folder(current.thread);
            expect(restored).not.toBe(checkoutRoot);
            expect(await readFile(join(restored, "notes draft.md"), "utf8")).toBe(
              "Edited on the devbox.\n",
            );
            expect(await git("-C", restored, "show", ":notes draft.md")).toBe(
              "First staged draft.",
            );
            expect(await readFile(notes, "utf8")).toBe("Last working edit.\n");
            expect(threadMoveHeld(sourceDb.journal, threadId)).toBe(true);
            expect(threadMoveHeld(targetDb.journal, id)).toBe(true);
            expect(threadMoveHeld(sourceDb.journal, again)).toBe(false);
            expect(sourceDb.readThreadsWithCheckout()).toHaveLength(2);
            expect(personalMoveHistory(sourceDb).entries(again)).toHaveLength(4);
          }
          expect(await git("-C", source.folder(created.thread), "branch", "--show-current")).toBe(
            "feature/notes",
          );
          expect(targetDb.readThreadsWithCheckout()).toHaveLength(1);
          expect(targetDb.readCheckoutRuntimeWorks(id)).toEqual([]);
          expect(
            readThreadExternalContentTaint(targetDb.connection, id).externalContentIngested,
          ).toBe(true);
          return id;
        }),
      );
      await withDatabase(b, async (restored) => {
        expect(restored.readThreadWithCheckout(destinationThreadId)).toMatchObject({
          strict: true,
        });
        const history = personalMoveHistory(restored);
        if (state === "handover") {
          expect(history.peek(destinationThreadId)?.text).toContain("Finish the release notes");
          expect(restored.readThreadsWithCheckout()).toHaveLength(1);
          return;
        }
        expect(history.peek(destinationThreadId)?.text).toContain(prompt);
        if (state === "continued") expect(history.note(destinationThreadId)).toBeUndefined();
        else
          expect(history.peek(destinationThreadId)?.text).toContain("## Last test result\npassed");
        if (state === "clean")
          expect(history.note(destinationThreadId)).toContain("Check the release notes.");
        if (state === "edited" || state === "committed only" || state === "large")
          expect(history.peek(destinationThreadId)?.text).toMatch(
            /## Changed files.*notes draft.md/s,
          );
        if (state === "committed only")
          expect(history.read(destinationThreadId)?.attachments?.[0]).toMatchObject({
            text: "Draft",
          });
        history.consume(destinationThreadId);
        expect(history.peek(destinationThreadId)).toBeUndefined();
        expect(history.entries(destinationThreadId)).toEqual([
          {
            role: "user",
            text: prompt,
            ...(state === "committed only"
              ? {
                  attachments: [
                    { index: 0, name: "sketch.md", mediaType: "text/markdown", bytes: 5 },
                  ],
                }
              : {}),
          },
          { role: "assistant", text: answer },
        ]);
        expect(restored.readCheckoutRuntimeWorks(destinationThreadId)).toEqual([]);
      });
    } finally {
      for (const cleanup of cleanups.reverse()) await cleanup();
      await rm(root, { recursive: true, force: true });
    }
  },
  120_000,
);
