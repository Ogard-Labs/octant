import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, realpath, rm, readFile, writeFile, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  decodeEventActor,
  decodeHostId,
  decodeProjectId,
  decodeProviderInstance,
  decodeWindowId,
  decodeFolderSettingsUpdated,
  decodeThreadId,
  decodeUtcTimestamp,
  decodeFolderTurnState,
  type FolderTurnState,
} from "@octant/contracts";
import {
  decodePersonalMoveRequest,
  encodePersonalMoveRequest,
  encodePersonalMoveReply,
  decodePersonalMoveReply,
  type PersonalMoveRequest,
} from "@octant/contracts/thread-move-requests";
import { Effect } from "effect";
import { expect, it, vi } from "vitest";
import { BindingReceiptStore } from "../bindingReceiptStore";
import { ExternalContentIngestionStore } from "../context/externalContentIngestionStore";
import { readThreadExternalContentTaint } from "../context/externalContentTaintProjection";
import {
  Persistence,
  makePersistenceLive,
  type PersistenceService,
} from "../persistence/persistenceService";
import {
  INCOMING_MOVE,
  moveHead,
  OUTGOING_MOVE,
  threadMoveHeld,
} from "../persistence/threadMoveOwnership";
import { readThread } from "../persistence/threadProjection";
import { JournalPlanStore } from "../plan/journalPlanStore";
import { PlanService } from "../plan/planService";
import { ProjectService } from "../projectService";
import type { ThreadHandOffProviderPort } from "../threadHandOffService";
import { ThreadExportService } from "../threadExportService";
import { FolderThreadProjection } from "../folder/folderThreadProjection";
import { FolderThreadService } from "../folder/folderThreadService";
import { liveWorkFilesystem } from "../folder/workFilesystemPort";
import { MovePhoneApprovals } from "./movePhoneApprovals";
import { PersonalThreadMoves } from "./personalThreadMoves";
import { personalFolderMoves } from "./personalFolderMoves";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import { contextKeyForProject, defaultWindowWorkspace } from "@octant/domain";
import { receivedMoves } from "./receivedMoves";
import { scratchDocuments } from "./scratchDocuments";

const now = "2026-12-14T08:00:00.000Z";
const clock = () => now;
const actor = decodeEventActor({ kind: "local-user", actorId: randomUUID() });
function database<T>(dataDirectory: string, run: (db: PersistenceService) => Promise<T>) {
  return Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const db = yield* Persistence;
        return yield* Effect.promise(() => run(db));
      }).pipe(Effect.provide(makePersistenceLive({ dataDirectory, clock }))),
    ),
  );
}

async function host(db: PersistenceService, root: string, scratch = false) {
  const windowId = decodeWindowId(randomUUID());
  const id = randomUUID();
  const bindingReceiptStore = new BindingReceiptStore();
  const projects = new ProjectService({
    persistence: db,
    bindingReceiptStore,
    scratchFolders: {
      prepare: async () => ({ status: "ready", root, insideGitRepository: false }),
      make: async () => {
        await mkdir(root);
        return { status: "made", path: root };
      },
    },
    projectRootPort: { validate: async (_type, path) => ({ canonicalRoot: path }) },
    clock,
    uuid: randomUUID,
  });
  async function addProject(folder: string, ownFolder = false) {
    const projectId = decodeProjectId(randomUUID());
    if (ownFolder) {
      await projects.executeProject(
        windowId,
        {
          kind: "create-scratch-project",
          projectId,
          expectedVersion: 0,
          hostId: "local",
          title: "Design",
        },
        actor,
      );
    } else {
      await mkdir(folder);
      const { receiptId } = bindingReceiptStore.issue({
        projectType: "work",
        windowId,
        canonicalBinding: { canonicalRoot: folder },
        now: Date.now(),
      });
      await projects.executeProject(windowId, {
        kind: "create-work-project",
        projectId,
        expectedVersion: 0,
        name: "Design",
        receiptId,
        hostId: "local",
      });
    }
    const project = db.readProject(projectId);
    const revision = project?.type === "work" ? project.bindingHistory.at(-1) : undefined;
    if (!revision) throw new Error("Expected a Work Project.");
    return { projectId, bindingRevisionId: revision.revisionId };
  }
  const initial = await addProject(root, scratch);
  const provider = decodeProviderInstance({
    id: randomUUID(),
    displayName: "Personal",
    enabled: true,
    driverKind: "openai-compatible",
    configuration: {
      kind: "openai-compatible-http",
      baseUrl: "https://example.invalid/v1/",
      authentication: "bearer",
      protocol: "responses",
      manualModelIds: ["model-a"],
    },
    environmentPolicy: "inherit-host",
    createdAt: now,
    updatedAt: now,
    version: 1,
  });
  const persistence: PersistenceService = {
    ...db,
    readProviderInstance: (candidate) => (candidate === provider.id ? provider : undefined),
  };
  const projection = new FolderThreadProjection();
  projection.applySettings(
    decodeFolderSettingsUpdated({
      kind: "settings-updated",
      settings: {
        defaultProviderInstanceId: provider.id,
        defaultModelId: "model-a",
        defaultAccess: "ask-first",
        version: 1,
        updatedAt: now,
      },
    }),
  );
  const turns: FolderTurnState[] = [];
  const turnProjection = { listForThread: () => turns.slice() };
  const store = new ExternalContentIngestionStore({
    journal: db.journal,
    connection: db.connection,
    clock,
    actor,
    uuid: randomUUID,
  });
  let issuePending = false;
  const service = new FolderThreadService({
    issueContext: {
      prepare: vi.fn(),
      bindCreatedThread: vi.fn(),
      consumeFramedForFirstTurn: vi.fn(),
      takeFramedForFirstTurn: vi.fn(),
      peekFramedForFirstTurn: () =>
        issuePending ? { section: "conversation", text: "Unsent issue context" } : undefined,
    },
    persistence,
    projects,
    projection,
    turnProjection,
    uuid: randomUUID,
    clock,
    moveHeld: (threadId) => threadMoveHeld(db.journal, threadId),
    recordExternalContentIngestion: (input) => store.record(input),
    workingDirectories: { resolve: async (path) => path },
    onWorkingDirectoryChanged: async () => undefined,
  });
  const exporter = new ThreadExportService({
    hostId: decodeHostId("local"),
    clock,
    chat: { read: () => undefined },
    canvases: { byThread: () => [] },
    code: { readThread: vi.fn(), conversation: vi.fn(), readEvidence: vi.fn() },
    work: {
      read: async (window, threadId) => {
        const thread = await service.read(window, decodeThreadId(threadId));
        return thread ? { thread, turns } : undefined;
      },
    },
  });
  const readAttachment = vi.fn(async () => Buffer.from("Agenda"));
  const folderMoves = personalFolderMoves({
    persistence,
    service,
    projection,
    turnProjection,
    readAttachment,
    exporter,
    busy: () => false,
  });
  const options = {
    persistence,
    folderMoves,
    self: () => id,
    childWorkGoing: () => false,
    textThreads: {
      read: vi.fn(),
      idleForMove: vi.fn(),
      providerForMove: vi.fn(),
      importMovedThread: vi.fn(),
      readAttachmentWithMetadata: vi.fn(),
    },
  };
  return {
    service,
    exporter,
    readAttachment,
    projection,
    turns,
    windowId,
    ...initial,
    addProject,
    id,
    provider,
    options,
    setIssuePending: (value: boolean) => {
      issuePending = value;
    },
  };
}

it("retires a stored Work checkpoint when a planned move activates the same thread", () =>
  moveWork(false, "planned"));
it("keeps only the latest 32 Work checkpoints and removes staged text and notes after seven days", () =>
  moveWork(false, "retention"));
it("settles a report under a renewed grant without locking the original", () =>
  moveWork(false, "renewed"));
it("keeps both copies writable when only the source plan changed after the checkpoint", () =>
  moveWork(false, "plan-changed"));
it("keeps the later folder turn after a clock correction without a thread edit", () =>
  moveWork(false, "clock"));
it("keeps both copies writable after a Work rewind during the wake attachment read", () =>
  moveWork(false, "rewind"));
it("retires a retried checkpoint when the original becomes read-only after reconnecting", () =>
  moveWork(false, "retry-before-report"));
it("reconciles an offline Work continuation while the source is busy without waiting or holding either copy", () =>
  moveWork(false, "busy"));
it("moves text-only Work once, refusing file edits and a Git destination before locking the source", () =>
  moveWork(true));
it("offers one first Work message on activation and can summarize inherited turns on the return move", () =>
  moveWork(false));

it("requires a fresh review of the chosen non-Git folder Project and never switches to a sibling", () =>
  moveWork(true, "choose"));

it("waits for the selected phone, refusing changed work, a denial, expiry or revocation before sending any content", () =>
  moveWork(false, "phone"));
it.each(["agenda.md", "new.md", "notes/new.md"])(
  "refuses the scratch inventory if %s changes while a later document is being read",
  async (path) => {
    const root = await realpath(await mkdtemp(join(tmpdir(), "octant-scratch-move-")));
    const open = liveWorkFilesystem.openFile;
    const last = join(root, "z.csv");
    const changed = join(root, path);
    const read = vi.spyOn(liveWorkFilesystem, "openFile");
    try {
      await mkdir(join(root, "notes"));
      await writeFile(join(root, "notes", "intro.md"), "Intro");
      await writeFile(join(root, "agenda.md"), "Draft");
      await writeFile(last, "price,quantity");
      expect((await scratchDocuments(root))?.files).toHaveLength(3);
      read.mockImplementation(async (name) => {
        if (name === last) await writeFile(changed, "An intervening edit");
        return open(name);
      });
      expect(await scratchDocuments(root)).toBeUndefined();
      expect(await readFile(changed, "utf8")).toBe("An intervening edit");
    } finally {
      read.mockRestore();
      await rm(root, { recursive: true, force: true });
    }
  },
);
it("resolves the stored thread before a move and refuses ambiguous or restricted records", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "octant-move-source-")));
  try {
    await database(join(root, "a"), async (db) => {
      const source = await host(db, join(root, "source"));
      const { folderMoves, ...options } = source.options;
      const destination = randomUUID();
      const transport = {
        ...options,
        targets: () => [{ name: "Office", memberId: destination }],
        permissionVersion: () => 1,
        permitted: () => true,
        send: vi.fn(),
      };
      const moves = new PersonalThreadMoves({ ...transport, folderMoves });
      const inspect = (threadId: string, client = moves) =>
        client.command({ kind: "inspect", threadId }, actor, () => true, source.windowId);
      const request = (threadId: string, mode: "chat" | "work") => ({
        thread: { threadId, mode },
        reason: "Continue elsewhere",
        fromDevice: true as const,
      });
      const threadId = decodeThreadId(randomUUID());
      expect(await inspect(threadId)).toMatchObject({ status: "refused" });
      expect(moves.propose(request(threadId, "chat"))).toBe(false);
      await source.service.execute(source.windowId, {
        kind: THREAD_COMMAND.folder.create,
        threadId,
        hostId: "local",
        projectId: source.projectId,
        bindingRevisionId: source.bindingRevisionId,
        workingDirectory: ".",
        providerInstanceId: source.provider.id,
        modelId: "model-a",
        title: "Project work",
        access: "plan",
      });
      expect(await inspect(threadId, new PersonalThreadMoves(transport))).toMatchObject({
        status: "refused",
      });
      expect(await inspect(threadId)).toMatchObject({ status: "available" });
      expect(moves.propose(request(threadId, "chat"))).toBe(false);
      const proposal = request(threadId, "work");
      expect(moves.propose(proposal)).toBe(true);
      expect(moves.suggestion(proposal.thread)).toBeDefined();

      const restricted = randomUUID();
      db.journal.append({
        aggregate: { aggregateType: "thread.text", aggregateId: restricted },
        expectedVersion: 0,
        events: [
          {
            eventId: randomUUID(),
            eventName: "thread.created@1",
            eventVersion: 1,
            correlationId: randomUUID(),
            actor,
            occurredAt: now,
            payload: {
              kind: "thread-created",
              thread: {
                id: restricted,
                title: "Text only",
                providerInstanceId: source.provider.id,
                modelId: "model-a",
                lifecycle: "active",
                version: 1,
                createdAt: now,
                updatedAt: now,
                researchEnabled: false,
                researchRouting: "automatic",
                personalityInstructions: "Be direct.",
                toolsOff: true,
                restartContinuationOff: true,
              },
            },
          },
        ],
      });
      expect(moves.propose(request(restricted, "chat"))).toBe(false);
      expect(await inspect(restricted)).toMatchObject({ status: "refused" });

      // Simulate an old competing stream becoming visible during the permission check.
      // It has no projection row and must still stop the current request and any retry.
      const authorize = folderMoves.authorized;
      vi.spyOn(folderMoves, "authorized").mockImplementationOnce(async (...args) => {
        await authorize(...args);
        db.connection
          .prepare(`
          INSERT INTO event_journal (
            event_id, stream, aggregate_id, aggregate_version, event_name, event_version,
            correlation_id, actor_kind, actor_id, occurred_at, payload_json, host_id
          ) SELECT ?, stream, ?, aggregate_version, event_name, event_version,
            correlation_id, actor_kind, actor_id, occurred_at, json_set(payload_json, '$.thread.id', ?), host_id
          FROM event_journal WHERE stream='thread.text' AND aggregate_id=?
        `)
          .run(randomUUID(), threadId, threadId, restricted);
      });
      expect(await inspect(threadId)).toMatchObject({ status: "refused" });
      expect(await inspect(threadId)).toMatchObject({ status: "refused" });
      expect(folderMoves.authorized).toHaveBeenCalledTimes(1);
      expect(moves.suggestion(proposal.thread)).toBeUndefined();
      expect(moves.propose(proposal)).toBe(false);
      expect(await moves.checkpointFingerprint(threadId)).toBeUndefined();
      expect(options.textThreads.read).not.toHaveBeenCalled();
      expect(transport.send).not.toHaveBeenCalled();
      expect(threadMoveHeld(db.journal, threadId)).toBe(false);
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it("moves a message another sender wrote as the host stored it, with the frame that says so", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "octant-work-move-")));
  try {
    await database(join(root, "a"), async (db) => {
      const source = await host(db, join(root, "source"));
      const threadId = decodeThreadId(randomUUID());
      const authority = {
        hostId: "local",
        projectId: source.projectId,
        bindingRevisionId: source.bindingRevisionId,
        workingDirectory: ".",
        providerInstanceId: source.provider.id,
        modelId: "model-a",
      };
      await source.service.execute(source.windowId, {
        ...authority,
        kind: THREAD_COMMAND.folder.create,
        threadId,
        title: "Plan the launch",
        access: "plan",
      });
      const prompt = "Message from another thread. Its agent wrote it.\n\nBook the venue.";
      source.turns.push(
        decodeFolderTurnState({
          requestId: randomUUID(),
          turnId: randomUUID(),
          threadId,
          projectId: source.projectId,
          authority: { ...authority, confinementPosture: "project-root-confined" },
          status: "completed",
          prompt,
          sender: {
            kind: "thread",
            textAt: { start: prompt.indexOf("Book"), end: prompt.length },
          },
          response: "Booked.",
          transcript: [],
          capabilities: {
            workspace: "project-backed",
            confinement: "project-root-confined",
            shell: "denied",
            git: "denied",
            code: "denied",
            worktree: "denied",
            pullRequest: "denied",
          },
          version: 2,
          acceptedAt: now,
          updatedAt: now,
        }),
      );
      const thread = readThread(db.connection, threadId);
      if (!thread) throw new Error("Missing thread.");
      const review = await source.options.folderMoves.snapshot(thread, source.windowId);
      if (review.error !== undefined) throw new Error(review.error);
      expect(review.conversation.turns.map((turn) => turn.userText)).toEqual([prompt]);
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
it("moves reviewed documents into the selected empty scratch folder and refuses a named Project", () =>
  moveWork(false, "scratch"));
it("keeps an intervening document and resumes the reviewed copy from its durable preparation", () =>
  moveWork(true, "scratch"));
it("keeps a long conversation readable while providing one intact recent excerpt to the destination", () =>
  moveWork(true, "long"));
it("moves without a note or a summary offer when the peer does not support notes", () =>
  moveWork(false, "legacy"));
it("drops a mismatched note without losing the conversation", () => moveWork(false, "tampered"));
it("reuses the same checked note after a lost preparation receipt and never repeats a paid turn", () =>
  moveWork(false, "recover", "added"));
it("removes both staged notes after cancellation without running another turn", () =>
  moveWork(false, "cancel", "added"));
it.each(["added", "failed", "timed-out", "unavailable", "changed", "revoked"] as const)(
  "runs at most one explicitly confirmed source turn and checks the snapshot and authority again (%s)",
  async (result) => moveWork(false, undefined, result),
);
async function moveWork(
  loseReceipt: boolean,
  scenario?:
    | "renewed"
    | "plan-changed"
    | "clock"
    | "rewind"
    | "retry-before-report"
    | "planned"
    | "retention"
    | "busy"
    | "choose"
    | "phone"
    | "scratch"
    | "long"
    | "legacy"
    | "tampered"
    | "recover"
    | "cancel",
  summary?: "added" | "failed" | "timed-out" | "unavailable" | "changed" | "revoked",
) {
  const choose = scenario === "choose";
  const requirePhone = scenario === "phone";
  const scratch = scenario === "scratch";
  const root = await realpath(await mkdtemp(join(tmpdir(), "octant-work-move-")));
  try {
    await database(join(root, "a"), (a) =>
      database(join(root, "b"), async (b) => {
        const source = await host(a, join(root, "source"), scratch);
        const target = await host(b, join(root, "target"), scratch);
        const threadId = decodeThreadId(randomUUID());
        const authority = {
          hostId: "local",
          projectId: source.projectId,
          bindingRevisionId: source.bindingRevisionId,
          workingDirectory: ".",
          providerInstanceId: source.provider.id,
          modelId: "model-a",
        };
        await source.service.execute(source.windowId, {
          ...authority,
          kind: THREAD_COMMAND.folder.create,
          threadId,
          title: "Plan the launch",
          access: "plan",
        });
        const planService = new PlanService({
          store: new JournalPlanStore({ journal: a.journal }),
          clock,
        });
        const { plan } = await planService.execute({
          kind: "propose-thread-plan",
          threadId,
          expectedVersion: 0,
          planId: randomUUID(),
          revisionId: randomUUID(),
          title: "Launch checklist",
          steps: [
            { stepId: randomUUID(), title: "Book the venue" },
            { stepId: randomUUID(), title: "Review /Users/local-user/private-info" },
          ],
        });
        const approvePlan = () =>
          planService.execute({
            kind: "approve-thread-plan",
            threadId,
            expectedVersion: plan.version,
            planId: plan.id,
            revisionId: plan.revisionId,
          });
        const providerSessionId = randomUUID();
        const turn = decodeFolderTurnState({
          providerSessionId,
          requestId: randomUUID(),
          turnId: randomUUID(),
          threadId,
          projectId: source.projectId,
          authority: { ...authority, confinementPosture: "project-root-confined" },
          status: "completed",
          ...(choose || scenario === "rewind"
            ? {
                attachments: [
                  {
                    attachmentId: randomUUID(),
                    displayName: "agenda.txt",
                    mediaType: "text/plain",
                    byteLength: 6,
                    digest: createHash("sha256").update("Agenda").digest("hex"),
                  },
                ],
              }
            : {}),
          prompt: "Which day?",
          response: "Wednesday.",
          transcript: [],
          capabilities: {
            workspace: "project-backed",
            confinement: "project-root-confined",
            shell: "denied",
            git: "denied",
            code: "denied",
            worktree: "denied",
            pullRequest: "denied",
          },
          version: 2,
          acceptedAt: now,
          updatedAt: now,
        });
        source.turns.push({ ...turn, wroteFiles: { paths: ["agenda.md"], truncated: false } });
        let phoneNow = Date.now();
        let receiveVersion = 1;
        let active = true;
        const phoneId = randomUUID();
        const phones = new MovePhoneApprovals({
          selected: () => (requirePhone ? phoneId : undefined),
          registration: (id) => (active && id === phoneId ? "registered" : undefined),
          sourceName: () => "Laptop",
          destinationName: () => "Desktop",
          now: () => phoneNow,
          version: () => receiveVersion,
        });
        if (
          scenario === "retention" ||
          scenario === "plan-changed" ||
          scenario === "clock" ||
          scenario === "rewind" ||
          scenario === "retry-before-report" ||
          scenario === "busy" ||
          scenario === "planned" ||
          scenario === "renewed"
        ) {
          source.turns[0] = turn;
          const event = (eventName: string, payload: unknown) => ({
            eventName,
            payload,
            eventVersion: 1,
            eventId: randomUUID(),
            correlationId: randomUUID(),
            actor,
            occurredAt: now,
          });
          const journalTurn = (completed: FolderTurnState) => {
            const {
              status,
              response,
              transcript,
              version: _version,
              updatedAt,
              ...accepted
            } = completed;
            const { requestId, turnId } = completed;
            a.journal.append({
              aggregate: { aggregateType: "work-turn", aggregateId: requestId },
              expectedVersion: 0,
              events: [
                event("thread.folder.turn-accepted@1", { ...accepted, kind: "turn-accepted" }),
                event("thread.folder.turn-updated@1", {
                  kind: "turn-updated",
                  threadId,
                  requestId,
                  turnId,
                  status,
                  response,
                  transcript,
                  updatedAt,
                }),
              ],
            });
          };
          journalTurn(turn);
          let receive = false;
          let sendVersion = 1;
          let busy = false;
          let phone = false;
          let allowed = true;
          let offline = true;
          const messages: Extract<PersonalMoveRequest, { kind: "prepare" }>[] = [];
          const complete = vi.fn(async () => "Summary");
          const origin: PersonalThreadMoves = new PersonalThreadMoves({
            ...source.options,
            threadHandOffProvider: {
              modelRule: () => undefined,
              readiness: () => "ready",
              complete,
            },
            canCheckpoint: (id, direction) => allowed && id === target.id && direction === "send",
            targets: () => [{ memberId: target.id, name: "Desktop" }],
            permissionVersion: () => sendVersion,
            permitted: (id, dir) => allowed && id === target.id && dir === "send",
            childWorkGoing: () => busy,
            send: async (_id, request) => {
              if (request.kind === "prepare") messages.push(request);
              return destination.receive(source.id, request);
            },
          });
          const probe = vi.fn(async (_id: string, request: PersonalMoveRequest) =>
            offline ? undefined : origin.receive(target.id, request),
          );
          const destination: PersonalThreadMoves = new PersonalThreadMoves({
            ...target.options,
            targets: () => [],
            permissionVersion: () => 1,
            sourceName: () => "Laptop",
            phones: new MovePhoneApprovals({
              selected: () => (phone ? phoneId : undefined),
              registration: () => undefined,
              sourceName: () => "Laptop",
              destinationName: () => "Desktop",
              now: Date.now,
              version: () => 1,
            }),
            canCheckpoint: (id, dir) => receive && id === source.id && dir === "receive",
            permitted: (id, dir) => id === source.id && dir === "receive",
            admitsCheckpoint: () => allowed,
            send: async () => undefined,
            sendCheckpointRequest: probe,
          });
          const checkpoint = (previous?: string) =>
            origin.sendCheckpoint(threadId, target.id, previous, () => true);
          const list = () =>
            destination.command({ kind: "list-checkpoints" }, actor, () => true, target.windowId);
          await checkpoint();
          expect(messages).toHaveLength(0);
          receive = true;
          phone = true;
          await checkpoint();
          expect(messages).toHaveLength(0);
          phone = false;
          const sent = await checkpoint();
          expect(complete).not.toHaveBeenCalled();
          expect(messages).toHaveLength(1);
          const first = messages[0];
          if (!first) throw Error("Expected Work checkpoint.");
          expect(JSON.stringify(first)).not.toContain(providerSessionId);
          const { move } = first;
          expect(moveHead(a.journal, OUTGOING_MOVE, threadId)).toBeUndefined();
          const staged = moveHead(b.journal, INCOMING_MOVE, move.moveId)?.record;
          expect(staged).toMatchObject({ phase: "kept" });
          if (!staged?.destinationThreadId) throw Error("Missing stage.");
          expect(
            await destination.receive(source.id, {
              kind: "activate",
              move,
              destinationThreadId: staged.destinationThreadId,
            }),
          ).toEqual({ status: "refused" });
          expect(await destination.receive(source.id, { kind: "cancel", move })).toEqual({
            status: "refused",
          });
          const { checkpoint: _checkpoint, ...plain } = move;
          expect(
            await destination.receive(source.id, {
              kind: "activate",
              move: plain,
              destinationThreadId: staged.destinationThreadId,
            }),
          ).toEqual({ status: "refused" });
          allowed = false;
          expect(await list()).toEqual({ status: "checkpoints", items: [] });
          allowed = true;
          expect(await list()).toMatchObject({
            status: "checkpoints",
            items: [{ moveId: move.moveId, mode: "work" }],
          });
          const resume = { kind: "continue-checkpoint", moveId: move.moveId } as const;
          const sendLaterTurn = async () => {
            const next = decodeFolderTurnState({
              ...turn,
              requestId: randomUUID(),
              turnId: randomUUID(),
              prompt: "What time?",
              response: "Noon.",
            });
            journalTurn(next);
            source.turns.push(next);
            expect(source.projection.read(threadId)?.version).toBe(1);
            vi.useFakeTimers({ toFake: ["Date"] });
            try {
              vi.setSystemTime(Date.now() - 90_000);
              expect(await checkpoint()).toHaveProperty("digest");
            } finally {
              vi.useRealTimers();
            }
            const later = messages[1];
            if (!later) throw Error("Missing the later conversation.");
            expect(later.move.checkpoint?.takenAt).toBeDefined();
            expect(later.conversation.turns.at(-1)?.userText).toBe("What time?");
            expect(moveHead(b.journal, INCOMING_MOVE, later.move.moveId)?.record.phase).toBe(
              "kept",
            );
            return later;
          };
          if (scenario === "clock") {
            const later = await sendLaterTurn();
            expect(moveHead(b.journal, INCOMING_MOVE, move.moveId)?.record.phase).toBe("cancelled");
            expect(
              await destination.receive(source.id, {
                ...first,
                move: { ...move, moveId: randomUUID() },
              }),
            ).toEqual({ status: "refused" });
            const started = await destination.command(
              { ...resume, moveId: later.move.moveId },
              actor,
              () => true,
              target.windowId,
            );
            expect(started).toMatchObject({ status: "checkpoint-started" });
            offline = false;
            await destination.reportCheckpoints();
            expect(threadMoveHeld(a.journal, threadId)).toBe(true);
            return;
          }
          if (scenario === "planned") {
            const planned = { ...plain, moveId: randomUUID() };
            const prepared = await destination.receive(source.id, { ...first, move: planned });
            if (prepared.status !== "prepared") throw Error("Expected a planned move.");
            expect(await list()).toMatchObject({ items: [{ moveId: move.moveId }] });
            expect(
              await destination.receive(source.id, {
                kind: "activate",
                move: planned,
                destinationThreadId: prepared.destinationThreadId,
              }),
            ).toMatchObject({ status: "active" });
            expect(await list()).toEqual({ status: "checkpoints", items: [] });
            expect(moveHead(b.journal, INCOMING_MOVE, move.moveId)?.record.phase).toBe("cancelled");
            expect(
              b.connection
                .prepare("SELECT count(*) AS n FROM text_content_store WHERE thread_id=?")
                .get(staged.destinationThreadId),
            ).toEqual({ n: 0 });
            expect(
              await destination.command(resume, actor, () => true, target.windowId),
            ).toMatchObject({ status: "refused" });
            // Another preparation was already in flight when the planned move activated.
            const delayed = { ...first, move: { ...move, moveId: randomUUID() } };
            expect(await destination.receive(source.id, delayed)).toEqual({ status: "refused" });
            expect(await list()).toEqual({ status: "checkpoints", items: [] });
            return;
          }
          if (scenario !== "retention") {
            const resumed = await destination.command(resume, actor, () => true, target.windowId);
            expect(resumed).toEqual({
              status: "checkpoint-started",
              projectId: target.projectId,
              mode: "work",
              threadId: staged.destinationThreadId,
            });
            expect(await destination.command(resume, actor, () => true, target.windowId)).toEqual(
              resumed,
            );
            expect(
              target.options.folderMoves.history.peek(staged.destinationThreadId)?.text,
            ).toMatch(/Launch checklist.*Which day.*Wednesday/s);
            if (scenario === "retry-before-report") {
              // The sender lost its first receipt and retries before it hears the outcome.
              offline = false;
              expect(await checkpoint()).toHaveProperty("digest");
              const retry = messages[1];
              if (!retry) throw Error("Missing retry.");
              const retried = () =>
                moveHead(b.journal, INCOMING_MOVE, retry.move.moveId)?.record.phase;
              expect(retried()).toBe("kept");
              await destination.reportCheckpoints();
              expect(threadMoveHeld(a.journal, threadId)).toBe(true);
              await expect(approvePlan()).rejects.toMatchObject({ category: "failed" });
              expect(planService.read(threadId).plan).toEqual(plan);
              expect(retried()).toBe("cancelled");
              offline = true;
              expect(await list()).toEqual({ status: "checkpoints", items: [] });
              return;
            }
            if (scenario === "plan-changed") {
              const before = await origin.checkpointFingerprint(threadId);
              await approvePlan();
              expect(await origin.checkpointFingerprint(threadId)).not.toBe(before);
            } else if (scenario === "rewind") {
              source.readAttachment.mockImplementationOnce(async () => {
                const rewindId = randomUUID();
                a.journal.append({
                  aggregate: { aggregateType: "work-turn", aggregateId: rewindId },
                  expectedVersion: 0,
                  events: [
                    event("thread.folder-rewound@1", {
                      kind: "thread-rewound",
                      threadId,
                      rewindId,
                      fromRequestId: turn.requestId,
                      removedRequestIds: [turn.requestId],
                      rewoundAt: now,
                    }),
                  ],
                });
                source.turns.pop();
                return Buffer.from("Agenda");
              });
            } else if (scenario === "renewed") sendVersion++;
            else busy = true;
            offline = false;
            await destination.reportCheckpoints();
            expect(moveHead(b.journal, INCOMING_MOVE, move.moveId)?.record.checkpointOutcome).toBe(
              "both-continue",
            );
            const recorded = moveHead(a.journal, OUTGOING_MOVE, threadId);
            expect(recorded?.record).toMatchObject({
              phase: "cancelled",
              checkpointOutcome: "both-continue",
              destinationThreadId: staged.destinationThreadId,
              move: { moveId: move.moveId },
            });
            expect(
              await origin.command(
                { kind: "inspect", threadId },
                actor,
                () => true,
                source.windowId,
              ),
            ).toMatchObject({ status: "available", alsoContinuesOn: "Desktop" });
            busy = false;
            expect(await origin.receive(target.id, { kind: "checkpoint-continued", move })).toEqual(
              { status: "checkpoint-settled", outcome: "both-continue" },
            );
            expect(moveHead(a.journal, OUTGOING_MOVE, threadId)?.version).toBe(recorded?.version);
            expect(threadMoveHeld(a.journal, threadId)).toBe(false);
            expect(threadMoveHeld(b.journal, staged.destinationThreadId)).toBe(false);
            if (scenario === "plan-changed") {
              if (!sent || sent === "skip") throw Error("Expected an initial checkpoint.");
              await checkpoint(sent.digest);
              expect(messages[1]?.note).toContain("Launch checklist (approved)");
            } else {
              if (scenario === "rewind") expect(source.turns).toHaveLength(0);
              else await sendLaterTurn();
              allowed = false;
              expect(origin.checkpointDestination()).toBeUndefined();
              await expect(approvePlan()).resolves.toMatchObject({ plan: { status: "approved" } });
            }
            return;
          }
          const count = () =>
            b.connection.prepare("SELECT count(*) AS n FROM text_content_store").get();
          const start = Date.now();
          const keep = async (id: string, index: number, revision = move.revision) =>
            destination.receive(source.id, {
              ...first,
              move: {
                ...move,
                moveId: randomUUID(),
                threadId: id,
                revision,
                checkpoint: { takenAt: decodeUtcTimestamp(new Date(start + index).toISOString()) },
              },
            });
          expect(await keep(threadId, 1)).toMatchObject({ status: "prepared" });
          expect(moveHead(b.journal, INCOMING_MOVE, move.moveId)?.record.phase).toBe("cancelled");
          expect(await keep(threadId, 0)).toEqual({ status: "refused" });
          // Correcting a fast clock must not lose a later turn or restore the earlier one.
          expect(await keep(threadId, 90_000)).toMatchObject({ status: "prepared" });
          expect(await keep(threadId, 2, move.revision + 1)).toMatchObject({ status: "prepared" });
          expect(await keep(threadId, 91_000)).toEqual({ status: "refused" });
          expect(
            await destination.command(resume, actor, () => true, target.windowId),
          ).toMatchObject({ status: "refused" });
          expect(count()).toEqual({ n: 2 });
          for (let index = 2; index <= 34; index++)
            expect(await keep(randomUUID(), index)).toMatchObject({ status: "prepared" });
          const kept = await list();
          expect(kept.status === "checkpoints" && kept.items.length).toBe(32);
          expect(count()).toEqual({ n: 64 });
          expect(probe).toHaveBeenCalledOnce();
          const time = vi.spyOn(Date, "now").mockReturnValue(start + 7 * 86_400_000 + 100);
          try {
            expect(await list()).toEqual({ status: "checkpoints", items: [] });
            expect(count()).toEqual({ n: 0 });
          } finally {
            time.mockRestore();
          }
          expect(await keep(threadId, 35)).toMatchObject({ status: "prepared" });
          phone = true;
          destination.sweepCheckpoints();
          expect(count()).toEqual({ n: 0 });
          return;
        }
        const receiver = () =>
          new PersonalThreadMoves({
            ...target.options,
            phones,
            targets: () => [],
            permissionVersion: () => receiveVersion,
            permitted: (id, dir) => id === source.id && dir === "receive",
            send: async () => undefined,
          });
        let lost = false;
        let moveId: string | undefined;
        let sent = 0;
        let firstNote: string | undefined;
        const send = async (_id: string, request: PersonalMoveRequest) => {
          if (request.kind === "prepare" || request.kind === "prepare-part") {
            sent++;
            expect(JSON.stringify(request)).not.toMatch(
              /providerSessionId|resumeId|providerResume/i,
            );
            expect(JSON.stringify(request)).not.toContain(providerSessionId);
            if (scenario === "legacy") {
              expect(request).not.toHaveProperty("note");
              expect(request.move).not.toHaveProperty("noteDigest");
            } else {
              expect(request.note).toContain("## Objective");
              expect(request.note).toMatch(/## Plan.*Launch checklist.*Book the venue/s);
              expect(request.note).not.toContain("private-info");
              expect(request.move.noteDigest).toBe(
                createHash("sha256")
                  .update(request.note ?? "")
                  .digest("hex"),
              );
            }
            if (scenario === "tampered") request = { ...request, note: "changed" };
          }
          if (request.kind === "check" && scenario === "legacy") {
            const { withNote, ...legacy } = request;
            expect(withNote).toBe(true);
            request = legacy;
          }
          if (request.kind === "prepare" && requirePhone) {
            const wrong = { ...request.move, moveId: randomUUID() };
            expect(await receiver().receive(source.id, { ...request, move: wrong })).toMatchObject({
              status: "refused",
            });
          }
          if (request.kind === "activate" && scratch && loseReceipt && !moveId)
            await writeFile(join(root, "target", "agenda.md"), "Someone else’s draft");
          if (request.kind === "activate") moveId = request.move.moveId;
          const reply = decodePersonalMoveReply(
            encodePersonalMoveReply(
              await receiver().receive(
                source.id,
                decodePersonalMoveRequest(
                  JSON.parse(JSON.stringify(encodePersonalMoveRequest(request))),
                ),
              ),
            ),
          );
          if (
            scratch &&
            loseReceipt &&
            sent === 1 &&
            request.kind === "prepare" &&
            reply.status === "prepared"
          ) {
            const exportThread = source.exporter.exportThread.bind(source.exporter);
            vi.spyOn(source.exporter, "exportThread").mockImplementationOnce(async (...args) => {
              const result = await exportThread(...args);
              await writeFile(join(root, "source", "agenda.md"), "Late draft");
              return result;
            });
          }
          if (
            (scenario === "recover" || scenario === "cancel") &&
            request.kind === "prepare" &&
            reply.status === "prepared"
          ) {
            if (sent === 1) {
              firstNote = request.note;
              return undefined;
            }
            expect(request.note).toEqual(firstNote);
          }
          if (loseReceipt && reply.status === "active" && !lost) {
            lost = true;
            return undefined;
          }
          return reply;
        };
        let version = 1;
        let ready = true;
        const complete = vi.fn<ThreadHandOffProviderPort["complete"]>(async () => {
          expect(threadMoveHeld(a.journal, threadId)).toBe(false);
          if (summary === "failed") throw Error("provider diagnostic");
          if (summary === "timed-out") return new Promise(() => {});
          if (summary === "changed") source.turns[0] = { ...turn, response: "Another answer" };
          if (summary === "revoked") version++;
          return "Start Wednesday. /Users/private-name/work\n" + "漢".repeat(4000);
        });
        const sender = () =>
          new PersonalThreadMoves({
            threadHandOffProvider: {
              modelRule: () => undefined,
              readiness: () => (ready ? "ready" : undefined),
              complete,
            },
            ...(summary === "timed-out" ? { summaryTimeoutMs: 10 } : {}),
            ...source.options,
            targets: () => [{ name: "Desktop", memberId: target.id }],
            permissionVersion: () => version,
            permitted: (id, dir) => id === target.id && dir === "send",
            send,
          });
        const local = sender();
        const run = (command: Parameters<PersonalThreadMoves["command"]>[0]) =>
          local.command(command, actor, () => true, source.windowId);
        const proposals = sender();
        const thread = { mode: "work", threadId } as const;
        const request = { thread, memberId: target.id, reason: "Work there." };
        expect(proposals.propose({ ...request, memberId: source.id })).toBe(false);
        expect(proposals.propose(request)).toBe(true);
        const first = proposals.suggestion(thread);
        if (!first) throw Error("Expected a proposal.");
        expect(first).toMatchObject({
          name: "Desktop",
          destination: target.id,
          reason: request.reason,
        });
        const named = {
          thread,
          reason: "Restarting.",
          computerName: "desktop",
          suggestContinuation: true,
        } as const;
        expect(proposals.propose({ ...named, computerName: "Desk" })).toBe(false);
        expect(proposals.propose(named)).toBe(true);
        expect(proposals.suggestion(thread)).toMatchObject({
          name: "Desktop",
          destination: target.id,
          suggestContinuation: true,
        });
        expect(sent).toBe(0);
        expect(complete).not.toHaveBeenCalled();
        expect(proposals.propose(request)).toBe(true);
        expect(proposals.dismiss(thread, first.requestId)).toBe(false);
        version++;
        expect(proposals.suggestion(thread)).toBeUndefined();
        expect(proposals.propose(request)).toBe(true);
        const fresh = proposals.suggestion(thread);
        if (!fresh) throw Error("Expected the new proposal.");
        expect(proposals.dismiss(thread, fresh.requestId)).toBe(true);
        expect(proposals.suggestion(thread)).toBeUndefined();
        expect(threadMoveHeld(a.journal, threadId)).toBe(false);
        expect(moveId).toBeUndefined();
        const preview = { kind: "preview", threadId, destination: target.id } as const;
        expect(await run(preview)).toMatchObject({ status: "refused" });
        source.turns[0] = turn;
        if (scenario === "long") {
          for (let i = 1; i <= 50; i++) {
            // The last answer puts a two-unit character across the excerpt boundary.
            source.turns.push(
              decodeFolderTurnState({
                ...turn,
                turnId: randomUUID(),
                requestId: randomUUID(),
                prompt: "Review item " + i,
                response:
                  i === 50
                    ? "📋" + "Detail. ".repeat(1498) + "Next Wednesday."
                    : "Item " + i + " is complete.",
              }),
            );
          }
        }
        source.setIssuePending(true);
        expect(await run(preview)).toMatchObject({ status: "refused" });
        source.setIssuePending(false);
        const projectChoice = {
          projectId: target.projectId,
          bindingRevisionId: target.bindingRevisionId,
        };
        if (scratch) {
          const ordinary = await target.addProject(join(root, "unrelated"));
          expect(await run(preview)).toEqual({
            status: "scratch",
            destination: target.id,
            name: "Desktop",
          });
          expect(await run({ ...preview, projectChoice: ordinary })).toMatchObject({
            status: "refused",
          });
          const other = join(root, "source", "private");
          await mkdir(other);
          expect(await run({ ...preview, projectChoice })).toMatchObject({ status: "refused" });
          await rm(other, { recursive: true });
          const path = join(root, "source", "agenda.md");
          await symlink(join(root, "target"), path);
          expect(await run({ ...preview, projectChoice })).toMatchObject({ status: "refused" });
          await rm(path);
          await writeFile(path, "Draft");
          source.turns[0] = { ...turn, wroteFiles: { paths: ["agenda.md"], truncated: false } };
          const stale = await run({ ...preview, projectChoice });
          expect(stale).toMatchObject({
            status: "preview",
            scratchDocuments: [{ path: "agenda.md", bytes: 5 }],
          });
          if (stale.status !== "preview") throw Error("Missing document review");
          await writeFile(path, "Revised draft");
          expect(
            await run({ ...preview, kind: "confirm", projectChoice, review: stale.review }),
          ).toMatchObject({ status: "refused" });
          expect(sent).toBe(0);
          expect(threadMoveHeld(a.journal, threadId)).toBe(false);
          const privatePath = join(root, "source", ".env");
          await writeFile(privatePath, "private");
          expect(await run({ ...preview, projectChoice })).toMatchObject({ status: "refused" });
          await rm(privatePath);
          await mkdir(join(root, "source", "Notes"));
          await writeFile(join(root, "source", "Notes", "intro.txt"), "Hello");
        }
        const git = join(root, "target", scratch ? "occupied" : ".git");
        await mkdir(git);
        expect(await run(scratch ? { ...preview, projectChoice } : preview)).toMatchObject({
          status: "refused",
        });
        expect(threadMoveHeld(a.journal, threadId)).toBe(false);
        await rm(git, { recursive: true });
        if (choose) {
          const other = await target.addProject(join(root, "private-sibling"));
          const projects = await run(preview);
          expect(projects).toMatchObject({
            status: "projects",
            projects: expect.arrayContaining([
              { ...projectChoice, name: "Design" },
              {
                projectId: other.projectId,
                bindingRevisionId: other.bindingRevisionId,
                name: "Design",
              },
            ]),
          });
          expect(JSON.stringify(projects)).not.toContain("private-sibling");
          expect(
            await run({
              ...preview,
              projectChoice: { ...projectChoice, bindingRevisionId: other.bindingRevisionId },
            }),
          ).toMatchObject({ status: "refused" });
          expect(threadMoveHeld(a.journal, threadId)).toBe(false);
        }
        const result = await run(choose || scratch ? { ...preview, projectChoice } : preview);
        expect(result).toMatchObject({
          status: "preview",
          turns: source.turns.length,
          ...(choose ? { attachmentReview: [{ turn: 1, name: "agenda.txt", bytes: 6 }] } : {}),
          folder: { project: { projectId: target.projectId, name: "Design" } },
        });
        if (result.status !== "preview") throw new Error("Expected Work preview");
        const command = {
          ...preview,
          ...(choose || scratch ? { projectChoice } : {}),
          kind: "confirm",
          review: result.review,
          ...(!choose ? { continueFolder: true as const } : {}),
        } as const;
        expect(await run({ ...command, continueText: true })).toMatchObject({ status: "refused" });
        let phoneRequestId: string | undefined;
        if (requirePhone) {
          expect(result.phoneRequired).toBe(true);
          expect(await run(command)).toMatchObject({ status: "refused" });
          const ask = async () => {
            const waiting = await run({ ...preview, askPhone: result.review });
            if (waiting.status !== "preview" || !waiting.phoneRequestId)
              throw Error("Expected phone request");
            expect(phones.list(randomUUID())).toEqual([]);
            const [card] = phones.list(phoneId);
            if (!card) throw Error("Missing phone request.");
            expect(card).toMatchObject({
              source: "Laptop",
              destination: "Desktop",
              mode: "work",
              threadId,
            });
            expect(phones.answer(randomUUID(), card.requestId, true)).toBe(false);
            return { card, confirm: { ...command, phoneRequestId: waiting.phoneRequestId } };
          };
          const denied = await ask();
          expect(phones.answer(phoneId, denied.card.requestId, false)).toBe(true);
          expect(phones.answer(phoneId, denied.card.requestId, true)).toBe(false);
          expect(await run(denied.confirm)).toMatchObject({ status: "refused" });
          await ask();
          receiveVersion++;
          expect(phones.list(phoneId)).toEqual([]);
          receiveVersion--;
          const expired = await ask();
          phoneNow += 600000;
          expect(phones.answer(phoneId, expired.card.requestId, true)).toBe(false);
          expect(await run(expired.confirm)).toMatchObject({ status: "refused" });
          const approved = await ask();
          expect(phones.answer(phoneId, approved.card.requestId, true)).toBe(true);
          active = false;
          expect(await run(approved.confirm)).toMatchObject({ status: "refused" });
          active = true;
          const changed = await ask();
          expect(phones.answer(phoneId, changed.card.requestId, true)).toBe(true);
          version++;
          expect(await run(changed.confirm)).toMatchObject({ status: "refused" });
          version--;
          expect(threadMoveHeld(a.journal, threadId)).toBe(false);
          expect(sent).toBe(0);
          const latest = await ask();
          expect(await run({ ...latest.confirm, summarize: true })).toMatchObject({
            status: "preview",
            phoneRequired: true,
          });
          expect(phones.answer(phoneId, latest.card.requestId, true)).toBe(true);
          phoneRequestId = latest.confirm.phoneRequestId;
        }
        expect(complete).not.toHaveBeenCalled();
        if (scenario === "legacy") expect(result.canSummarize).toBe(false);
        else
          expect(result).toMatchObject({
            canSummarize: true,
            summaryProvider: "Personal",
            summaryModel: "model-a",
          });
        if (summary === "unavailable") ready = false;
        const confirm = {
          ...command,
          ...(phoneRequestId ? { phoneRequestId } : {}),
          ...(summary ? { summarize: true as const } : {}),
        };
        if (summary === "added") {
          expect(await sender().command(confirm, actor, () => true, source.windowId)).toMatchObject(
            { status: "refused" },
          );
          expect(await local.command(confirm, actor, () => false, source.windowId)).toMatchObject({
            status: "refused",
          });
          expect(await run({ ...confirm, review: "a".repeat(64) })).toMatchObject({
            status: "refused",
          });
          expect(complete).not.toHaveBeenCalled();
        }
        let receipt = await run(confirm);
        if (scratch && loseReceipt) {
          expect(receipt).toMatchObject({ status: "pending", canCancel: true });
          expect(target.projection.list()).toHaveLength(0);
          expect(await readFile(join(root, "source", "agenda.md"), "utf8")).toBe("Late draft");
          await writeFile(join(root, "source", "agenda.md"), "Revised draft");
          receipt = await run({ kind: "retry", threadId });
        }
        if (scenario === "recover" || scenario === "cancel") {
          expect(receipt).toMatchObject({ status: "pending", canCancel: true });
          const count = (db: PersistenceService) =>
            db.connection
              .prepare("SELECT content_id FROM text_content_store WHERE content_role='move-note'")
              .all().length;
          expect([count(a), count(b)]).toEqual([1, 1]);
          const restarted = sender();
          if (scenario === "cancel") {
            expect(
              await restarted.command(
                { kind: "cancel", threadId },
                actor,
                () => true,
                source.windowId,
              ),
            ).toMatchObject({ status: "available" });
            expect([count(a), count(b)]).toEqual([0, 0]);
            expect(threadMoveHeld(a.journal, threadId)).toBe(false);
            expect(complete).toHaveBeenCalledTimes(1);
            return;
          }
          receipt = await restarted.command(
            { kind: "retry", threadId },
            actor,
            () => true,
            source.windowId,
          );
          expect(receipt).not.toHaveProperty("nextFolder");
          expect(sent).toBe(2);
          expect([count(a), count(b)]).toEqual([1, 1]);
        }
        if (summary === "changed" || summary === "revoked") {
          expect(receipt).toMatchObject({ status: "refused" });
          if (summary === "changed")
            expect(receipt).toMatchObject({
              message: "The thread changed while the agent was summarizing. Review the move again.",
            });
          expect(sent).toBe(0);
          expect(threadMoveHeld(a.journal, threadId)).toBe(false);
          expect(await run(confirm)).toMatchObject({ status: "refused" });
          expect(complete).toHaveBeenCalledTimes(1);
          return;
        }
        if (summary && summary !== "unavailable") {
          expect(complete).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({
              providerInstanceId: source.provider.id,
              modelId: "model-a",
              mode: "work",
              prompt: expect.stringMatching(/moving to another computer.*Which day/s),
            }),
          );
          expect(complete.mock.calls[0]?.[0].signal.aborted).toBe(summary === "timed-out");
        } else expect(complete).not.toHaveBeenCalled();
        if (summary)
          expect(moveHead(a.journal, OUTGOING_MOVE, threadId)?.record.note?.summary).toBe(summary);
        if (scenario === "recover") expect(receipt).toMatchObject({ status: "complete" });
        else if (loseReceipt)
          expect(receipt).toMatchObject({ status: "pending", canCancel: false });
        else
          expect(receipt).toMatchObject({
            status: "complete",
            nextFolder: { submissionId: moveId, expectedVersion: 1 },
          });
        if (scratch && loseReceipt) {
          expect(target.projection.list()).toHaveLength(0);
          expect(await readFile(join(root, "target", "agenda.md"), "utf8")).toBe(
            "Someone else’s draft",
          );
          await rm(join(root, "target", "agenda.md"));
          await writeFile(join(root, "target", "agenda.md"), "Revised draft");
          // A crash can leave the reviewed directory in place before its first file.
          await mkdir(join(root, "target", "Notes"));
          const unexpected = join(root, "target", "Notes", "unrelated");
          await mkdir(unexpected);
          expect(await run({ kind: "retry", threadId })).toMatchObject({ status: "pending" });
          expect(target.projection.list()).toHaveLength(0);
          await rm(unexpected, { recursive: true });
          expect(await run({ kind: "retry", threadId })).toMatchObject({
            status: "pending",
            canCancel: false,
          });
        }
        expect(lost).toBe(loseReceipt);
        expect(target.projection.list()).toHaveLength(1);
        await expect(
          source.service.execute(source.windowId, {
            kind: THREAD_COMMAND.folder.rename,
            threadId,
            expectedVersion: 1,
            title: "Later",
          }),
        ).rejects.toThrow();
        expect(
          await source.service.settleInactiveThread(threadId, {
            afterDays: 1,
            now: "2026-12-31T00:00:00.000Z",
            readLastActivityAt: clock,
          }),
        ).toEqual({ status: "skipped", reason: "busy" });
        const recovered = await run({ kind: "retry", threadId });
        expect(recovered).toMatchObject({ status: "complete" });
        expect(recovered).not.toHaveProperty("nextFolder");
        expect(await run(command)).not.toHaveProperty("nextFolder");
        expect(await run({ kind: "inspect", threadId })).not.toHaveProperty("nextFolder");
        expect(target.projection.list()).toHaveLength(1);
        const [moved] = target.projection.list();
        if (!moved) throw new Error("Expected a thread");
        const workspace = defaultWindowWorkspace(target.windowId);
        const received = {
          persistence: b,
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
                work: contextKeyForProject(
                  "work",
                  LOCAL_HOST_ID,
                  target.projectId,
                  join(root, "target"),
                ),
              },
            },
          }),
        ).toEqual([{ mode: "work", threadId: moved.id, from: "Laptop" }]);
        expect(moved).toMatchObject({
          access: "plan",
          strict: true,
          providerInstanceId: target.provider.id,
          projectId: target.projectId,
        });
        expect(readThreadExternalContentTaint(b.connection, moved.id).externalContentIngested).toBe(
          true,
        );
        expect(target.turns).toEqual([]);
        const history = target.options.folderMoves.history;
        const context = history.peek(moved.id)?.text;
        expect(context).toContain("Wednesday.");
        const inspected = await receiver().command(
          { kind: "inspect", threadId: moved.id },
          actor,
          () => true,
          target.windowId,
        );
        if (scenario === "legacy" || scenario === "tampered") {
          expect(context).not.toContain("agent-note");
          expect(inspected).not.toHaveProperty("note");
        } else {
          expect(context).toMatch(
            /agent-note.*## Objective.*Plan the launch.*Earlier conversation.*Wednesday/s,
          );
          expect(context).not.toMatch(/private-name|provider diagnostic/);
          expect(inspected).toMatchObject({ note: expect.stringContaining("## Objective") });
          if (summary === "added") {
            expect(context).toMatch(/## The agent's summary.*Start Wednesday.*## Objective/s);
            const excerpt = history
              .note(moved.id)
              ?.split("## Objective")[0]
              ?.replace("## The agent's summary\n", "")
              .trim();
            expect(Buffer.byteLength(excerpt ?? "")).toBeLessThanOrEqual(8192);
            expect(excerpt).not.toContain("�");
          } else expect(context).not.toContain("## The agent's summary");
        }
        expect(complete).toHaveBeenCalledTimes(summary && summary !== "unavailable" ? 1 : 0);
        if (scenario === "long") {
          const excerpt = history.peek(moved.id)?.text;
          expect(excerpt).toContain("Earlier text omitted.");
          expect(excerpt).not.toContain("Which day?");
          expect(excerpt).toContain("Next Wednesday.");
          expect(excerpt?.isWellFormed()).toBe(true);
          history.consume(moved.id);
          expect(history.peek(moved.id)).toBeUndefined();
          expect(history.entries(moved.id)).toEqual(
            source.turns.flatMap((t) => [
              { role: "user", text: t.prompt },
              { role: "assistant", text: t.response },
            ]),
          );
          return;
        }
        if (scratch) {
          for (const dir of ["source", "target"]) {
            expect(await readFile(join(root, dir, "agenda.md"), "utf8")).toBe("Revised draft");
            expect(await readFile(join(root, dir, "Notes", "intro.txt"), "utf8")).toBe("Hello");
          }
          expect(history.peek(moved.id)?.text).not.toContain("Revised draft");
        }
        if (choose) {
          expect(history.peek(moved.id)?.text).not.toContain("Agenda");
          const file = { kind: "read-attachment", threadId: moved.id, index: 0 } as const;
          const fetch = (index: number, allowed = true) =>
            receiver().command({ ...file, index }, actor, () => allowed, target.windowId);
          expect(await fetch(0, false)).toMatchObject({ status: "refused" });
          expect(await fetch(1)).toMatchObject({ status: "refused" });
          expect(await fetch(0)).toEqual({
            status: "attachment",
            file: { name: "agenda.txt", mediaType: "text/plain", text: "Agenda" },
          });
        }
        history.consume(moved.id);
        expect(history.peek(moved.id)).toBeUndefined();
        if (scenario !== "legacy" && scenario !== "tampered")
          expect(history.note(moved.id)).toContain("## Objective");
        expect(history.entries(moved.id)).toEqual([
          {
            role: "user",
            text: "Which day?",
            ...(choose
              ? {
                  attachments: [
                    { name: "agenda.txt", mediaType: "text/plain", index: 0, bytes: 6 },
                  ],
                }
              : {}),
          },
          { role: "assistant", text: "Wednesday." },
        ]);
        if (!loseReceipt && !scenario && !summary) {
          const laptop = new PersonalThreadMoves({
            ...source.options,
            targets: () => [],
            permissionVersion: () => 1,
            permitted: (id, dir) => id === target.id && dir === "receive",
            send: async () => undefined,
          });
          const desktop = new PersonalThreadMoves({
            ...target.options,
            threadHandOffProvider: {
              modelRule: () => undefined,
              readiness: () => "ready",
              complete,
            },
            targets: () => [{ name: "Laptop", memberId: source.id }],
            permissionVersion: () => 1,
            permitted: (id, dir) => id === source.id && dir === "send",
            send: (_, request) => laptop.receive(target.id, request),
          });
          const back = await desktop.command(
            { kind: "preview", threadId: moved.id, destination: source.id },
            actor,
            () => true,
            target.windowId,
          );
          expect(back).toMatchObject({ status: "preview", turns: 1, canSummarize: true });
          expect(complete).not.toHaveBeenCalled();
        }
      }),
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
