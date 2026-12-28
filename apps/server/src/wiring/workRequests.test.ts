import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { Effect, Schema } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import {
  decodeThreadId,
  decodeProjectId,
  decodeStableHostId,
  decodeWindowId,
  decodeThreadWithFolderGrant,
  DeviceId,
  RemoteSessionId,
  ServiceOffer,
  type WindowId,
} from "@octant/contracts";
import { PENDING_REQUEST_SERVICE_OFFERS_MEDIA_TYPE } from "@octant/contracts/pending-requests";
import { defaultWindowWorkspace } from "@octant/domain";
import { windowAdmitsProject } from "@octant/domain/shell-policy";
import { assertReadableThreadWithoutFolder } from "../folderless/folderlessThreadService";
import {
  createRemoteDevicePrincipal,
  principalActsAsHostPerson,
  type ClientPrincipal,
} from "../clientPrincipal";
import { createHubActScopeSlot } from "../hub/hubActScope";
import { folderlessImageScopeAllowedForWindow } from "../image/imageScopeAuthority";
import { ServiceOfferService } from "../offers/serviceOfferService";
import { makePersistenceLive, Persistence } from "../persistence/persistenceService";
import { bindPrincipalRouteContext } from "../principalRouteContext";
import { WindowAuthorityStore } from "../windowAuthorityStore";
import { createActiveWorkProjects } from "../activeWork/activeWorkProjects";
import { wireWorkRequests, type WorkRequestsDependencies } from "./workRequests";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
});

describe("wireWorkRequests service offers", () => {
  it("lists a person-paired device's waiting Chat offer and gives the menu bar each saved window's offers that window can still open", async () => {
    const dataDirectory = mkdtempSync(join(tmpdir(), "octant-work-requests-"));
    tempDirs.push(dataDirectory);

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const persistence = yield* Persistence;
          const now = new Date().toISOString();
          const actor = { kind: "local-user" as const, actorId: randomUUID() };

          const pairedThreadId = randomUUID();
          const localThreadId = randomUUID();
          const projectThreadId = randomUUID();
          const otherProjectId = randomUUID();
          for (const [id, title, projectId] of [
            [pairedThreadId, "Phone chat", undefined],
            [localThreadId, "Desktop chat", undefined],
            [projectThreadId, "Project chat", otherProjectId],
          ] as const) {
            persistence.journal.append({
              aggregate: { aggregateType: "thread.text", aggregateId: id },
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
                      id,
                      title,
                      ...(projectId === undefined ? {} : { projectId }),
                      lifecycle: "active",
                      providerInstanceId: randomUUID(),
                      modelId: "fixture",
                      researchEnabled: false,
                      researchRouting: "automatic",
                      personalityInstructions: "Be concise.",
                      version: 1,
                      createdAt: now,
                      updatedAt: now,
                    },
                  },
                },
              ],
            });
          }

          const localWindowId = decodeWindowId(randomUUID());
          // A second saved window whose offer waits on a text thread in a
          // Project its own layout does not reach, so it cannot open that thread.
          const refusedWindowId = decodeWindowId(randomUUID());
          const menuBarWindowId = decodeWindowId(randomUUID());
          const menuBarCapability = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
          for (const windowId of [localWindowId, refusedWindowId]) {
            persistence.journal.append({
              aggregate: { aggregateType: "window-workspace", aggregateId: String(windowId) },
              expectedVersion: 0,
              events: [
                {
                  eventId: randomUUID(),
                  eventName: "workspace.layout-replaced",
                  eventVersion: 1,
                  correlationId: randomUUID(),
                  actor,
                  occurredAt: now,
                  payload: { workspace: { ...defaultWindowWorkspace(windowId), version: 1 } },
                },
              ],
            });
          }

          const deviceId = Schema.decodeUnknownSync(DeviceId)(randomUUID());
          const deviceScope = decodeWindowId(String(deviceId));
          const pairedPrincipal = createRemoteDevicePrincipal({
            hostId: decodeStableHostId(randomUUID()),
            deviceId,
            credentialGeneration: 1,
            origin: "https://octant.example",
            protocolVersion: 1,
            capabilityDigest: "a".repeat(64),
            sessionId: Schema.decodeUnknownSync(RemoteSessionId)(randomUUID()),
            admittedBy: "host-person",
          });

          const windowAuthorityStore = new WindowAuthorityStore();
          windowAuthorityStore.register({
            windowId: menuBarWindowId,
            capability: menuBarCapability,
            now: Date.now(),
          });

          const serviceOffers = new ServiceOfferService<ServiceOffer, unknown>(8, {
            uuid: randomUUID,
            now: Date.now,
          });
          const profileId = randomUUID();
          const makeOffer = (
            scopeId: string,
            prompt: string,
            offerId: string,
            requestedAt: string,
          ): ServiceOffer =>
            Schema.decodeUnknownSync(ServiceOffer)({
              kind: "generate",
              offerId,
              threadKind: "thread.text",
              scopeId,
              prompt,
              variantCount: 1,
              revision: false,
              suggested: { profileInstanceId: profileId, modelId: "fixture" },
              requestedAt,
            });
          const pairedWait = serviceOffers.wait({
            windowId: deviceScope,
            stamp: (offerId, requestedAt) =>
              makeOffer(pairedThreadId, "Paired sunset", offerId, requestedAt),
          });
          const localWait = serviceOffers.wait({
            windowId: localWindowId,
            stamp: (offerId, requestedAt) =>
              makeOffer(localThreadId, "Desktop skyline", offerId, requestedAt),
          });
          const refusedWait = serviceOffers.wait({
            windowId: refusedWindowId,
            stamp: (offerId, requestedAt) =>
              makeOffer(projectThreadId, "Project harbour", offerId, requestedAt),
          });

          // Mirrors wireContext's Chat access rule: paired devices have no desktop
          // workspace row and depend on `principal` being threaded from the route.
          const windowCanOpenThread = async (
            windowId: WindowId,
            threadKind: "thread.text" | "thread.folder" | "thread.checkout",
            threadId: string,
            principal?: ClientPrincipal,
          ): Promise<boolean> => {
            if (threadKind !== "thread.text") return false;
            if (principal?.kind === "remote-device") {
              if (
                !principalActsAsHostPerson(principal) ||
                String(principal.deviceId) !== String(windowId)
              ) {
                return false;
              }
              return (
                assertReadableThreadWithoutFolder(persistence, decodeThreadId(threadId)) !==
                undefined
              );
            }
            const thread = persistence.readThreadWithoutFolder(decodeThreadId(threadId));
            const workspace = persistence.readWindowWorkspace(windowId)?.workspace;
            return folderlessImageScopeAllowedForWindow({
              admitsFolderlessThread:
                workspace === undefined
                  ? undefined
                  : (projectId) =>
                      windowAdmitsProject(
                        workspace,
                        "chat",
                        projectId === null ? null : decodeProjectId(projectId),
                      ),
              thread,
            });
          };

          const emptyList = () => [];
          const emptyAsync = async () => [];
          const workerThreadId = randomUUID();
          const workerRequest = {
            mode: "code",
            kind: "question",
            projectId: otherProjectId,
            threadId: workerThreadId,
            threadTitle: "Drop the old table",
            requestedAt: now,
            text: "Drop the staging table?",
            options: [{ label: "Drop it" }, { label: "Keep it" }],
            answer: {
              threadId: workerThreadId,
              checkoutId: randomUUID(),
              requestId: randomUUID(),
            },
          };
          const wired = wireWorkRequests({
            hubActScopeSlot: createHubActScopeSlot(),
            persistence,
            windowAuthorityStore,
            serviceOffers,
            windowCanOpenThread,
            providerDataDirectory: dataDirectory,
            isProjectPolicyTargetAllowed: () => false,
            decisionReviewModelPort: {
              chosenModel: () => undefined,
              accountUnavailable: () => false,
              keptOutOfMemory: () => false,
              providerIdentity: () => undefined,
              redact: (text: string) => text,
              complete: async () => "",
              recordUsage: () => undefined,
            },
            agentRunPersistence: { getById: () => undefined },
            agentRunInteractions: { mayAnswerFromDevice: () => false },
            extensionToolApprovalService: { list: emptyList },
            routineProposalService: { list: emptyList },
            threadSecrets: { waiting: emptyList },
            browserToolApprovalService: { list: emptyList },
            workRequestService: {
              interruptProject: () => undefined,
              listForThread: emptyList,
              listPendingForProject: emptyList,
            },
            gitObservationPort: {},
            goalService: { read: () => ({ goal: undefined }) },
            projectMemoryAccess: { proposals: { list: emptyList } },
            projectService: {
              onWorkProjectArchived: () => () => undefined,
              onAccessLimitChanged: () => () => undefined,
              hasActiveProject: () => false,
              bootstrap: async () => ({ active: [], archived: [] }),
            },
            workProjectStatusReader: {},
            codeActiveWorkForWindow: emptyAsync,
            baseRouteCheckoutThreadService: {
              navigation: async () => ({ threads: [], runtime: [] }),
            },
            codeOperationRuntime: { pendingRequests: emptyAsync },
            checkoutTurnDecisions: { listForWindow: emptyAsync },
            listCodeWorkerRequests: async (windowId: WindowId) =>
              String(windowId) === String(deviceScope) ? [workerRequest] : [],
            routeCheckoutThreadService: {},
            nativeHarnessApprovals: { listAll: emptyList, waiting: emptyList },
            nativeHarnessQuestions: { listAll: emptyList, waiting: emptyList },
            nativeHarnessSessions: {
              read: () => undefined,
              threadsWithPendingLeadApprovals: emptyList,
            },
            folderlessThreadService: {
              listPendingQuestions: emptyList,
              listsActiveThread: () => false,
              navigation: () => ({ threads: [] }),
              listSearchableThreads: emptyList,
            },
            observeFolderThreadRuntime: () => undefined,
            workflowService: {},
            folderThreadService: {
              bootstrap: async () => ({ threads: [] }),
              listSearchableThreads: emptyList,
            },
            folderThreadServiceWithWorkflows: {
              navigation: async () => ({ threads: [], runtime: [] }),
            },
            workResearchProjection: { snapshot: () => new Map() },
            finishedReceipts: { boardMark: () => undefined },
            workArtifactProjection: { snapshot: () => new Map() },
            workCoordinatorProjection: { readDesignation: () => undefined },
            folderThreadProjection: { read: () => undefined, list: emptyList },
            folderTurnProjection: { listForThread: emptyList },
          } as unknown as WorkRequestsDependencies);

          try {
            // 1. Person-paired device sees its own Chat offer in /api/pending-requests
            // and /api/fleet-activity, and does not see the local desktop window's offer.
            const pairedPendingRequest = new Request("http://127.0.0.1/api/pending-requests", {
              headers: { accept: PENDING_REQUEST_SERVICE_OFFERS_MEDIA_TYPE },
            });
            bindPrincipalRouteContext(pairedPendingRequest, {
              principal: pairedPrincipal,
              scopeId: deviceScope,
            });
            const pairedPendingResponse = yield* Effect.promise(() =>
              wired.pendingRequestRoutes(pairedPendingRequest),
            );
            expect(pairedPendingResponse?.status).toBe(200);
            const pairedPendingBody = yield* Effect.promise(
              async () =>
                (await pairedPendingResponse?.json()) as {
                  requests: ReadonlyArray<unknown>;
                  asks?: ReadonlyArray<{
                    kind: string;
                    mode: string;
                    threadId: string;
                    threadTitle: string;
                  }>;
                },
            );
            expect(pairedPendingBody.requests).toEqual([workerRequest]);
            expect(pairedPendingBody.asks).toEqual([
              expect.objectContaining({
                kind: "service-offer",
                mode: "chat",
                threadId: pairedThreadId,
                threadTitle: "Phone chat",
              }),
            ]);

            const pairedFleetRequest = new Request("http://127.0.0.1/api/fleet-activity");
            bindPrincipalRouteContext(pairedFleetRequest, {
              principal: pairedPrincipal,
              scopeId: deviceScope,
            });
            const pairedFleetResponse = yield* Effect.promise(() =>
              wired.fleetActivityRoutes(pairedFleetRequest),
            );
            expect(pairedFleetResponse?.status).toBe(200);
            const pairedFleetBody = yield* Effect.promise(
              async () =>
                (await pairedFleetResponse?.json()) as {
                  threads: ReadonlyArray<{
                    mode: string;
                    threadId: string;
                    title: string;
                    state: string;
                  }>;
                },
            );
            expect(pairedFleetBody.threads).toHaveLength(2);
            expect(pairedFleetBody.threads).toContainEqual(
              expect.objectContaining({
                mode: "chat",
                threadId: pairedThreadId,
                title: "Phone chat",
                state: "needs-you",
              }),
            );
            // A coordinator's worker that asked for a decision counts the same.
            expect(pairedFleetBody.threads).toContainEqual(
              expect.objectContaining({
                mode: "code",
                threadId: workerThreadId,
                state: "needs-you",
              }),
            );

            // 2. Menu bar (a separate local window with no offers of its own) sees the
            // local desktop window's waiting offer in /api/fleet-activity, not the paired
            // device's, and not the offer whose thread its own window can no longer open.
            const menuBarFleetRequest = new Request("http://127.0.0.1/api/fleet-activity", {
              headers: { "x-octant-window-capability": menuBarCapability },
            });
            const menuBarFleetResponse = yield* Effect.promise(() =>
              wired.fleetActivityRoutes(menuBarFleetRequest),
            );
            expect(menuBarFleetResponse?.status).toBe(200);
            const menuBarFleetBody = yield* Effect.promise(
              async () =>
                (await menuBarFleetResponse?.json()) as {
                  threads: ReadonlyArray<{
                    mode: string;
                    threadId: string;
                    title: string;
                    state: string;
                  }>;
                },
            );
            expect(menuBarFleetBody.threads).toEqual([
              expect.objectContaining({
                mode: "chat",
                threadId: localThreadId,
                title: "Desktop chat",
                state: "needs-you",
              }),
            ]);
          } finally {
            serviceOffers.close();
            yield* Effect.promise(() => Promise.all([pairedWait, localWait, refusedWait]));
          }
        }).pipe(Effect.provide(makePersistenceLive({ dataDirectory }))),
      ),
    );
  });
});

describe("wireWorkRequests active work", () => {
  it("says each folder thread's board state, under the sidebar's own list, and none that is Done or put away", async () => {
    const dataDirectory = mkdtempSync(join(tmpdir(), "octant-active-work-"));
    tempDirs.push(dataDirectory);
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const persistence = yield* Persistence;
          const now = new Date().toISOString();
          const projectId = decodeProjectId(randomUUID());
          const directedProjectId = decodeProjectId(randomUUID());
          const bindingRevisionId = randomUUID();
          const thread = (title: string, extra: Record<string, unknown> = {}) =>
            decodeThreadWithFolderGrant({
              id: randomUUID(),
              projectId,
              bindingRevisionId,
              title,
              lifecycle: "active",
              providerInstanceId: randomUUID(),
              modelId: "fixture",
              workingDirectory: ".",
              version: 1,
              createdAt: now,
              updatedAt: now,
              ...extra,
            });
          const threads = [
            thread("Idle"),
            thread("Ended"),
            thread("Directing", { projectId: directedProjectId }),
            thread("Running"),
            thread("Asking"),
            thread("Stopped"),
            thread("Rebound", { bindingRevisionId: randomUUID() }),
            thread("Done", { completionConfirmed: true }),
            thread("Settled", { completedAt: now }),
          ];
          // A turn that moved after every thread record, as a running turn's
          // progress does, dates its thread as the board dates its card.
          const lastTurn = new Date(Date.parse(now) + 60_000).toISOString();
          const lastGoal = new Date(Date.parse(now) + 120_000).toISOString();
          const titleOf = (threadId: unknown) =>
            threads.find((entry) => String(entry.id) === String(threadId))?.title;
          const windowId = decodeWindowId(randomUUID());
          const capability = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
          const windowAuthorityStore = new WindowAuthorityStore();
          windowAuthorityStore.register({ windowId, capability, now: Date.now() });
          const emptyList = () => [];
          const wired = wireWorkRequests({
            hubActScopeSlot: createHubActScopeSlot(),
            persistence,
            windowAuthorityStore,
            providerDataDirectory: dataDirectory,
            agentRunPersistence: { listCenterCandidates: emptyList },
            agentRunOrchestration: { waitsOnItsOwn: () => () => false },
            decisionReviewModelPort: {},
            workRequestService: { listForThread: emptyList },
            goalService: {
              read: (threadId: string) => ({
                goal:
                  titleOf(threadId) === "Asking"
                    ? { status: "active", objective: "Ship it", updatedAt: lastGoal }
                    : null,
              }),
            },
            projectService: {
              onWorkProjectArchived: () => () => undefined,
              onAccessLimitChanged: () => () => undefined,
              bootstrap: async () => ({
                active: [
                  { id: projectId, type: "work", name: "Reports", bindingRevisionId },
                  { id: directedProjectId, type: "work", name: "Directed", bindingRevisionId },
                ],
              }),
            },
            workProjectStatusReader: { hasDueItems: async () => false },
            codeActiveWorkForWindow: async () => [],
            activeWorkProjects: createActiveWorkProjects({
              readProjects: () => [
                {
                  id: projectId,
                  type: "work",
                  name: "Reports",
                  lifecycle: "active",
                  bindingRevisionId,
                },
                {
                  id: directedProjectId,
                  type: "work",
                  name: "Directed",
                  lifecycle: "active",
                  bindingRevisionId,
                },
              ],
              bootstrap: async () => ({ active: [] }),
            }),
            checkoutTurnDecisions: {},
            baseRouteCheckoutThreadService: {},
            routeCheckoutThreadService: {},
            folderlessThreadService: { navigation: () => ({ threads: [] }) },
            observeFolderThreadRuntime: (threadId: unknown) => ({
              executing: titleOf(threadId) === "Running",
              awaitingInput: titleOf(threadId) === "Asking",
              interrupted: titleOf(threadId) === "Stopped",
              ...(["Ended", "Directing"].includes(titleOf(threadId) ?? "")
                ? { latestTurnEnded: true }
                : {}),
            }),
            workflowService: {},
            folderThreadService: {},
            folderThreadServiceWithWorkflows: {
              navigation: async () => ({ threads, runtime: [] }),
              bootstrap: async () => ({ threads, runtime: [] }),
            },
            workResearchProjection: { snapshot: () => new Map() },
            finishedReceipts: { boardMark: () => undefined },
            workArtifactProjection: { snapshot: () => new Map() },
            workCoordinatorProjection: {
              readDesignation: (project: unknown) =>
                String(project) === String(directedProjectId)
                  ? {
                      kind: "designated",
                      coordinatorThreadId: threads.find((entry) => entry.title === "Directing")?.id,
                    }
                  : undefined,
            },
            folderThreadProjection: { read: () => undefined, list: emptyList },
            folderTurnProjection: {
              listForThread: (threadId: unknown) =>
                titleOf(threadId) === "Idle" ? [{ updatedAt: lastTurn }] : [],
            },
          } as unknown as WorkRequestsDependencies);
          const headers = { "x-octant-window-capability": capability };
          const answer = yield* Effect.promise(async () => {
            const response = await wired.activeWorkRoutes(
              new Request("http://127.0.0.1/api/active-work", { headers }),
            );
            expect(response?.status).toBe(200);
            return (await response?.json()) as {
              rows: ReadonlyArray<{
                title: string;
                projectName: string;
                board: { status: string };
                updatedAt: string;
              }>;
            };
          });
          const board = yield* Effect.promise(async () => {
            const response = await wired.folderThreadRoutes(
              new Request("http://127.0.0.1/api/work/board", {
                method: "POST",
                headers: { ...headers, "content-type": "application/json" },
                body: JSON.stringify({ version: 1 }),
              }),
            );
            expect(response?.status).toBe(200);
            return (await response?.json()) as {
              cards: ReadonlyArray<{ title: string; status: string; statusReason: string }>;
            };
          });
          expect(Object.fromEntries(answer.rows.map((row) => [row.title, row.board]))).toEqual(
            Object.fromEntries(
              board.cards
                .filter((card) => card.status !== "done")
                .map((card) => [card.title, { status: card.status, reason: card.statusReason }]),
            ),
          );
          expect(answer.rows.map((row) => row.title).toSorted()).toEqual([
            "Asking",
            "Directing",
            "Ended",
            "Idle",
            "Rebound",
            "Running",
            "Stopped",
          ]);
          expect(answer.rows[0]?.projectName).toBe("Reports");
          // A turn that ended waits on the person's mark; a coordinator has nothing to mark.
          expect(answer.rows.find((row) => row.title === "Ended")?.board).toEqual({
            status: "waiting",
            reason: "delivery-waiting",
          });
          const ready = answer.rows.filter((row) => row.board.status === "ready");
          expect(ready.map((row) => row.title).toSorted()).toEqual(["Directing", "Idle"]);
          expect(ready.find((row) => row.title === "Idle")?.updatedAt).toBe(lastTurn);
          expect(answer.rows.find((row) => row.title === "Asking")?.updatedAt).toBe(lastGoal);
        }).pipe(Effect.provide(makePersistenceLive({ dataDirectory }))),
      ),
    );
  });
});

describe("wireWorkRequests archived threads", () => {
  it("answers the archived folder threads page through the wired service instead of reporting it unavailable", async () => {
    const dataDirectory = mkdtempSync(join(tmpdir(), "octant-archived-work-"));
    tempDirs.push(dataDirectory);
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const persistence = yield* Persistence;
          const windowId = decodeWindowId(randomUUID());
          const capability = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
          const windowAuthorityStore = new WindowAuthorityStore();
          windowAuthorityStore.register({ windowId, capability, now: Date.now() });
          const requests: Array<unknown> = [];
          const emptyList = () => [];
          const wired = wireWorkRequests({
            hubActScopeSlot: createHubActScopeSlot(),
            persistence,
            windowAuthorityStore,
            providerDataDirectory: dataDirectory,
            agentRunPersistence: { listCenterCandidates: emptyList },
            agentRunOrchestration: { waitsOnItsOwn: () => () => false },
            decisionReviewModelPort: {},
            workRequestService: { listForThread: emptyList },
            goalService: {},
            projectService: {
              onWorkProjectArchived: () => () => undefined,
              onAccessLimitChanged: () => () => undefined,
            },
            workProjectStatusReader: {},
            codeActiveWorkForWindow: async () => [],
            activeWorkProjects: {},
            checkoutTurnDecisions: {},
            baseRouteCheckoutThreadService: {},
            routeCheckoutThreadService: {},
            folderlessThreadService: {},
            observeFolderThreadRuntime: () => undefined,
            workflowService: {},
            folderThreadService: {},
            folderThreadServiceWithWorkflows: {
              archivedThreads: async (_windowId: unknown, request: unknown) => {
                requests.push(request);
                return { threads: [] };
              },
            },
            workResearchProjection: {},
            finishedReceipts: {},
            workArtifactProjection: {},
            workCoordinatorProjection: { readDesignation: () => undefined },
            folderThreadProjection: { read: () => undefined, list: emptyList },
            folderTurnProjection: {},
          } as unknown as WorkRequestsDependencies);
          const response = yield* Effect.promise(async () =>
            wired.folderThreadRoutes(
              new Request("http://127.0.0.1/api/work/threads/archived?limit=10", {
                headers: { "x-octant-window-capability": capability },
              }),
            ),
          );
          expect(response?.status).toBe(200);
          expect(requests).toEqual([{ limit: 10 }]);
        }).pipe(Effect.provide(makePersistenceLive({ dataDirectory }))),
      ),
    );
  });
});

describe("wireWorkRequests Work settings", () => {
  it("answers Work settings through the wired service", async () => {
    const dataDirectory = mkdtempSync(join(tmpdir(), "octant-archived-work-"));
    tempDirs.push(dataDirectory);
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const persistence = yield* Persistence;
          const windowId = decodeWindowId(randomUUID());
          const capability = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
          const windowAuthorityStore = new WindowAuthorityStore();
          windowAuthorityStore.register({ windowId, capability, now: Date.now() });
          const emptyList = () => [];
          const wired = wireWorkRequests({
            hubActScopeSlot: createHubActScopeSlot(),
            persistence,
            windowAuthorityStore,
            providerDataDirectory: dataDirectory,
            agentRunPersistence: { listCenterCandidates: emptyList },
            agentRunOrchestration: { waitsOnItsOwn: () => () => false },
            decisionReviewModelPort: {},
            workRequestService: { listForThread: emptyList },
            goalService: {},
            projectService: {
              onWorkProjectArchived: () => () => undefined,
              onAccessLimitChanged: () => () => undefined,
            },
            workProjectStatusReader: {},
            codeActiveWorkForWindow: async () => [],
            activeWorkProjects: {},
            checkoutTurnDecisions: {},
            baseRouteCheckoutThreadService: {},
            routeCheckoutThreadService: {},
            folderlessThreadService: {},
            observeFolderThreadRuntime: () => undefined,
            workflowService: {},
            folderThreadService: {},
            folderThreadServiceWithWorkflows: {
              settings: () => ({
                defaultAccess: "ask-first",
                version: 1,
                updatedAt: "2026-07-19T12:00:00.000Z",
              }),
            },
            workResearchProjection: {},
            finishedReceipts: {},
            workArtifactProjection: {},
            workCoordinatorProjection: { readDesignation: () => undefined },
            folderThreadProjection: { read: () => undefined, list: emptyList },
            folderTurnProjection: {},
          } as unknown as WorkRequestsDependencies);
          const response = yield* Effect.promise(async () =>
            wired.folderThreadRoutes(
              new Request("http://127.0.0.1/api/work/settings", {
                headers: { "x-octant-window-capability": capability },
              }),
            ),
          );
          expect(response?.status).toBe(200);
        }).pipe(Effect.provide(makePersistenceLive({ dataDirectory }))),
      ),
    );
  });
});
