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
  decodeCodeConversationPage,
  decodeCodeFileId,
  decodeCodeOperationId,
  decodeCodeSettings,
  decodeCodeThreadId,
  decodeEventActor,
  decodeHostId,
  decodeProjectId,
  decodeProviderInstance,
  decodeWindowId,
  type CodeThread,
} from "@octant/contracts";
import {
  decodePersonalMoveRequest,
  decodePersonalMoveReply,
  type PersonalMoveRequest,
} from "@octant/contracts/thread-move-requests";
import { Effect } from "effect";
import { expect, it, vi } from "vitest";
import { BindingReceiptStore } from "../bindingReceiptStore";
import * as boundedGit from "../code/boundedGit";
import { CodeContentStore } from "../code/codeContentStore";
import { CodeService } from "../code/codeService";
import { GitMutationPort } from "../code/gitMutationPort";
import {
  createManagedCodeThreadCreationPort,
  managedThreadFolder,
} from "../code/managedCodeThreadCreation";
import { ManagedRootGrantStore } from "../code/managedRootGrantStore";
import { createManagedWorktreeNodePorts } from "../code/managedWorktreeNodePorts";
import { ManagedWorktreeReceiptStore } from "../code/managedWorktreeReceiptStore";
import { ManagedWorktreeService } from "../code/managedWorktreeService";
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
import { inspectMovedCodeTurn, personalCodeMoves } from "./personalCodeMoves";
import { WorktreePreparationService } from "../code/worktreePreparationService";
import { personalMoveHistory } from "./personalMoveHistory";
import { PersonalThreadMoves } from "./personalThreadMoves";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import { contextKeyForProject, defaultWindowWorkspace } from "@octant/domain";
import { receivedMoves } from "./receivedMoves";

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
function transcript(service: CodeService, file = false) {
  const user = evidence(prompt);
  const assistant = evidence(answer);
  return new ThreadExportService({
    hostId: decodeHostId("local"),
    clock,
    chat: { read: () => undefined },
    work: { read: async () => undefined },
    canvases: { byThread: () => [] },
    code: {
      readThread: async (windowId, id) => {
        const { thread, lastSequence } = await service.read(windowId, decodeCodeThreadId(id));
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
        return { bytes: Buffer.from(id === user.contentId ? prompt : answer) };
      },
    },
  });
}

async function host(
  db: PersistenceService,
  repository: string,
  dataDirectory: string,
  name: string,
) {
  const windowId = decodeWindowId(randomUUID());
  const projectId = decodeProjectId(randomUUID());
  const id = randomUUID();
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
  const settings = decodeCodeSettings({
    defaultModel: { providerInstanceId: provider.id, modelId },
    defaultExecutionPolicy: "approval-gated",
    defaultPermissionPersistence: "current-session",
    version: 1,
    updatedAt: clock(),
  });
  const persistence: PersistenceService = {
    ...db,
    readProviderInstance: (instanceId) => (instanceId === provider.id ? provider : undefined),
    readCodeSettings: () => ({ settings, aggregateVersion: 1, lastSequence: 1 }),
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
  const folder = (thread: CodeThread) =>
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
  const managedThreadCreation = createManagedCodeThreadCreationPort({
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
  const service = new CodeService({
    persistence,
    clock,
    uuid: randomUUID,
    moveHeld: (threadId) => threadMoveHeld(db.journal, threadId),
    access: {
      canBrowseProject: (candidate) => allowed.has(candidate),
      canAccessProject: (scope, candidate) =>
        allowed.has(candidate) && (scope === windowId || isRoutineHostScope(scope)),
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
  const options = {
    code: personalCodeMoves({
      fileWriter: writer,
      persistence,
      service,
      exporter: transcript(service, file),
      busy: () => false,
    }),
    chat: {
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
    canRestoreFiles,
    managedThreadCreation,
    restoredRoot: () => restoredRoot,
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

it("moves Code once across two local clones, even if the destination receipt is lost", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "octant-code-move-")));
  const laptop = join(root, "laptop");
  const devbox = join(root, "devbox");
  const a = join(root, "source-data");
  const b = join(root, "target-data");
  try {
    await git("init", "-b", "main", laptop);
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
        const source = await host(sourceDb, laptop, a, "Laptop");
        const target = await host(targetDb, devbox, b, "Devbox");
        const threadId = decodeCodeThreadId(randomUUID());
        const created = await source.service.execute(source.windowId, {
          kind: "create-managed-code-thread",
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
        let loseReceipt = true;
        const send = async (peer: string, request: PersonalMoveRequest) => {
          if (peer !== target.id) throw new Error("Wrong destination.");
          const receiver = new PersonalThreadMoves({
            ...target.options,
            permissionVersion: () => 2,
            targets: () => [],
            permitted: (sender, direction) => sender === source.id && direction === "receive",
            send: async () => undefined,
          });
          const reply = decodePersonalMoveReply(
            await receiver.receive(
              source.id,
              decodePersonalMoveRequest(JSON.parse(JSON.stringify(request))),
            ),
          );
          if (request.kind === "activate" && loseReceipt && reply.status === "active") {
            loseReceipt = false;
            return undefined;
          }
          return reply;
        };
        const sender = () =>
          new PersonalThreadMoves({
            ...source.options,
            permissionVersion: () => 1,
            targets: () => [{ memberId: target.id, name: "Devbox" }],
            permitted: (peer, direction) => peer === target.id && direction === "send",
            send,
          });
        const run = (command: Parameters<PersonalThreadMoves["command"]>[0]) =>
          sender().command(command, actor, () => true, source.windowId);
        const preview = { kind: "preview", threadId, destination: target.id } as const;
        const unsaved = join(devbox, "private-notes.md");
        await writeFile(unsaved, "Private text stays here.");
        const blocked = await run(preview);
        expect(blocked).toMatchObject({
          status: "refused",
          message: expect.stringMatching(/destination.*working files/i),
        });
        expect(JSON.stringify(blocked)).not.toContain("private-notes");
        expect(threadMoveHeld(sourceDb.journal, threadId)).toBe(false);
        await rm(unsaved);
        const review = await run(preview);
        expect(review).toMatchObject({
          status: "preview",
          turns: 1,
          provider: target.provider.id,
          code: {
            project: { projectId: target.projectId },
            checkout: { branch: "feature/notes", head },
          },
        });
        if (review.status !== "preview") throw new Error("Missing preview.");
        expect(
          await run({ kind: "confirm", threadId, destination: target.id, review: review.review }),
        ).toMatchObject({ status: "pending", canCancel: false });
        expect(loseReceipt).toBe(false);
        expect(targetDb.readCodeThreads()).toHaveLength(1);
        await expect(
          source.service.execute(source.windowId, {
            kind: "rename-code-thread",
            threadId,
            expectedVersion: created.thread.version,
            title: "Race",
          }),
        ).rejects.toMatchObject({ failure: { category: "unavailable" } });
        const result = await run({ kind: "retry", threadId });
        if (result.status !== "complete") throw new Error("Retry did not recover the receipt.");
        expect(await run({ kind: "retry", threadId })).toEqual(result);
        const id = decodeCodeThreadId(result.destinationThreadId);
        const workspace = defaultWindowWorkspace(target.windowId);
        const received = {
          persistence: targetDb,
          self: target.id,
          sourceName: (peer: string) => (peer === source.id ? "Laptop" : undefined),
          listsChat: () => false,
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
        expect(checkout).toMatchObject({ kind: "managed-worktree", head: { oid: head } });
        expect(await git("-C", target.folder(thread), "rev-parse", "HEAD")).toBe(head);
        expect(await git("-C", source.folder(created.thread), "branch", "--show-current")).toBe(
          "feature/notes",
        );
        expect(targetDb.readCodeThreads()).toHaveLength(1);
        expect(targetDb.readCodeRuntimeWorks(id)).toEqual([]);
        expect(
          readThreadExternalContentTaint(targetDb.connection, id).externalContentIngested,
        ).toBe(true);
        return id;
      }),
    );
    await withDatabase(b, async (restored) => {
      expect(restored.readCodeThread(destinationThreadId)).toMatchObject({ strict: true });
      const history = personalMoveHistory(restored);
      expect(history.peek(destinationThreadId)?.text).toContain(prompt);
      history.consume(destinationThreadId);
      expect(history.peek(destinationThreadId)).toBeUndefined();
      expect(history.entries(destinationThreadId)).toEqual([
        { role: "user", text: prompt },
        { role: "assistant", text: answer },
      ]);
      expect(restored.readCodeRuntimeWorks(destinationThreadId)).toEqual([]);
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
