import type { ThreadRoute } from "@octant/contracts/thread-route";
import { ServerPreviewTunnels } from "./serverProjects/serverPreviewTunnel";
import { createPrivateKey, randomBytes, randomUUID } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Cause, Effect, Fiber, Schema, Stream } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_HOST_RESOURCE_POLICY,
  decodeCheckoutThreadBootstrap,
  decodeCodeOperationResult,
  decodeThreadWithCheckout,
  decodeFolderThreadBootstrap,
  decodeProviderInstance,
  decodeProviderSessionId,
  decodeStableHostId,
  DeviceId,
  RemoteSessionId,
  decodeServiceOffersResponse,
  type ProviderDriverKind,
  MAX_AGENT_RUN_ADMITTED_CONTEXT_BLOCKS,
} from "@octant/contracts";
import { decodeChangeReviewFlows } from "@octant/contracts/review-flows";
import { builtInModelRoleName } from "@octant/domain/model-role-names";
import { reviewFlowsBlockLength } from "@octant/domain/review-flows-policy";
import {
  Persistence,
  PersistenceStartupFailed,
  makePersistenceLive,
} from "./persistence/persistenceService";
import { applyMigrations, MIGRATIONS } from "./persistence/migrations";
import { Journal } from "./persistence/journal";
import { createPhase1RuntimeRegistries } from "./persistence/runtimeRegistry";
import { openSqlite } from "./persistence/sqlitePort";
import {
  PRIVATE_LISTENER_TEST_CERT,
  PRIVATE_LISTENER_TEST_KEY,
} from "./privateListener.test-certs";
import { listenerTlsPin } from "./remote/selfMadeListenerCertificate";
import {
  admittedParentFolderlessContext,
  fatalStartupOutput,
  makeConfiguredProviderDriver,
  MAX_FOLDERLESS_ATTACHMENT_BYTES,
  MAX_CODE_FILE_BODY_SIZE,
  MAX_JSON_REQUEST_BODY_SIZE,
  createExistingWorktreeCodeCheckoutObservation,
  createExistingWorktreeCodeFileRootAuthority,
  deriveExistingWorktreeCheckoutId,
  pathIsProjectConfined,
  plainFolderCheckoutIdentity,
  sameCanvasSkillScope,
  startOctantServer,
} from "./server";
import { ProviderRuntimeRegistry } from "./providers/providerRuntimeRegistry";
import { NativeHarnessEndpointRegistry } from "./harness/nativeHarnessEndpointRegistry";
import type { ClaudeAgentSdkPort } from "./providers/claudeAgentSdkPort";
import type { ClaudeProcessPort } from "./providers/claudeProcess";
import type { AcpProcessPort } from "./providers/acpProcess";
import { ClaudeResumeIdentityStore } from "./providers/claudeResumeIdentityStore";
import { FolderlessThreadService } from "./folderless/folderlessThreadService";
import { FolderThreadService } from "./folder/folderThreadService";
import { AgentRunPersistenceService } from "./agentRun/agentRunPersistenceService";
import { createAuthenticatedProductDispatch } from "./authenticatedProductRoutes";
import { createRemoteDevicePrincipal } from "./clientPrincipal";
import { ThreadMessageQueueService } from "./messageQueue/threadMessageQueueService";
import * as contextWiring from "./wiring/context";
import { ServerProjectStore } from "./serverProjects/serverProjectStore";
import { ProjectTerminalService } from "./checkout/projectTerminalService";
import { CodeSessionAuthorityStore } from "./checkout/codeSessionAuthorityStore";
import { GhAuthenticationPort } from "./github/ghAuthenticationPort";

import * as foundationsWiringModule from "./wiring/foundations";
import * as automationWiringModule from "./wiring/automation";
import * as agentRunsWiringModule from "./wiring/agentRuns";
import * as harnessWiringModule from "./wiring/harness";
import { readAutomationFileSourceActivity } from "./automation/automationFileSourceActivity";

const directories: Array<string> = [];

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("startOctantServer", () => {
  it("serves both paid-offer routes from the running host", async () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-server-service-offers-"));
    directories.push(directory);
    let route: ((request: Request) => Response | Promise<Response>) | undefined;
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          yield* startOctantServer({
            hostname: "127.0.0.1",
            port: 0,
            desktopBridgeSecret: "desktop-secret",
            serve: (options) => {
              route = options.fetch;
              return { url: new URL("http://127.0.0.1:13773"), stop: () => undefined };
            },
          });
          const call = async (path: string, init?: RequestInit) =>
            assertResponse(await route?.(new Request(`http://127.0.0.1:13773${path}`, init)));
          const capability = "A".repeat(43);
          const registered = yield* Effect.promise(() =>
            call("/api/desktop/window-authorities", {
              method: "POST",
              headers: { "x-octant-desktop-secret": "desktop-secret" },
              body: JSON.stringify({ windowId: randomUUID(), capability }),
            }),
          );
          expect(registered.status).toBe(204);
          const headers = {
            "x-octant-window-capability": capability,
            "content-type": "application/json",
          };
          const paired = createAuthenticatedProductDispatch({
            dispatch: async (request) => assertResponse(await route?.(request)),
          });
          const origin = "https://octant.example";
          const principal = createRemoteDevicePrincipal({
            deviceId: Schema.decodeUnknownSync(DeviceId)(randomUUID()),
            hostId: decodeStableHostId(randomUUID()),
            sessionId: Schema.decodeUnknownSync(RemoteSessionId)(randomUUID()),
            origin,
            protocolVersion: 1,
            capabilityDigest: "a".repeat(64),
            credentialGeneration: 1,
            admittedBy: "host-person",
          });
          const fromPaired = (path: string) =>
            paired({
              request: new Request(origin + path),
              principal,
              abortSignal: new AbortController().signal,
            });
          const threadId = randomUUID();
          const now = new Date().toISOString();
          (yield* Persistence).journal.append({
            aggregate: { aggregateType: "thread.text", aggregateId: threadId },
            expectedVersion: 0,
            events: [
              {
                eventId: randomUUID(),
                eventName: "thread.created@1",
                eventVersion: 1,
                correlationId: randomUUID(),
                actor: { kind: "system", actorId: randomUUID() },
                occurredAt: now,
                payload: {
                  kind: "thread-created",
                  thread: {
                    id: threadId,
                    title: "Paired thread",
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
          const offersPath = (id: string) => `/api/offers?threadKind=thread.text&scopeId=${id}`;
          const list = yield* Effect.promise(() => fromPaired(offersPath(threadId)));
          expect(list?.status).toBe(200);
          expect(
            yield* Effect.promise(
              async () => decodeServiceOffersResponse(await list?.json()).offers,
            ),
          ).toEqual([]);
          expect((yield* Effect.promise(() => fromPaired(offersPath(randomUUID()))))?.status).toBe(
            404,
          );
          for (const base of ["/api/offers", "/api/image/offers"]) {
            const read = yield* Effect.promise(() => call(base, { headers }));
            expect(read.status).toBe(400);
            const answer = yield* Effect.promise(() =>
              call(`${base}/decide`, {
                method: "POST",
                headers,
                body: JSON.stringify({ offerId: randomUUID(), decision: "cancel" }),
              }),
            );
            expect(answer.status).toBe(200);
            expect(yield* Effect.promise(() => answer.json())).toEqual({
              kind: base === "/api/offers" ? "offer-gone" : "image-offer-gone",
            });
          }
        }),
      ).pipe(Effect.provide(makePersistenceLive({ dataDirectory: directory }))),
    );
  });

  it("serves persisted resource limits through the authenticated host routes", async () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-server-resources-"));
    directories.push(directory);
    let route: ((request: Request) => Response | Promise<Response>) | undefined;
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          yield* startOctantServer({
            hostname: "127.0.0.1",
            port: 0,
            desktopBridgeSecret: "desktop-secret",
            serve: (options) => {
              route = options.fetch;
              return { url: new URL("http://127.0.0.1:13773"), stop: () => undefined };
            },
          });
          const call = async (path: string, init?: RequestInit) =>
            assertResponse(await route?.(new Request(`http://127.0.0.1:13773${path}`, init)));
          const denied = yield* Effect.promise(() => call("/api/agent-run-settings/resources"));
          expect([401, 403]).toContain(denied.status);
          const registered = yield* Effect.promise(() =>
            call("/api/desktop/window-authorities", {
              method: "POST",
              headers: { "x-octant-desktop-secret": "desktop-secret" },
              body: JSON.stringify({ windowId: randomUUID(), capability: "A".repeat(43) }),
            }),
          );
          expect(registered.status).toBe(204);
          const headers = {
            "x-octant-window-capability": "A".repeat(43),
            "content-type": "application/json",
          };
          const saved = yield* Effect.promise(() =>
            call("/api/agent-run-settings", {
              method: "PUT",
              headers,
              body: JSON.stringify({
                expectedVersion: 0,
                creationPosture: "automatic",
                resourcePolicy: { ...DEFAULT_HOST_RESOURCE_POLICY, mode: "paused", maxWorkers: 1 },
              }),
            }),
          );
          expect(saved.status).toBe(200);
          const read = yield* Effect.promise(() =>
            call("/api/agent-run-settings/resources", { headers }),
          );
          expect(read.status).toBe(200);
          const body = yield* Effect.promise(() => read.json());
          expect(body).toMatchObject({
            policy: { mode: "paused", maxWorkers: 1 },
            commands: 0,
            agents: 0,
            reason: "paused",
          });
        }),
      ).pipe(Effect.provide(makePersistenceLive({ dataDirectory: directory }))),
    );
  });

  it("measures a review flows save with the names the host's model roles carry at that save", async () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-server-review-flows-"));
    directories.push(directory);
    let route: ((request: Request) => Response | Promise<Response>) | undefined;
    const headers = {
      "x-octant-window-capability": "A".repeat(43),
      "content-type": "application/json",
    };
    const call = async (path: string, init?: RequestInit) =>
      assertResponse(await route?.(new Request(`http://127.0.0.1:13773${path}`, init)));
    const put = (path: string, body: unknown) =>
      Effect.promise(() => call(path, { method: "PUT", headers, body: JSON.stringify(body) }));
    const liveQa = {
      id: "live-qa",
      candidates: [{ hostId: randomUUID(), providerInstanceId: randomUUID(), modelId: "model-a" }],
    };
    const checkedLive = {
      flows: [
        {
          name: "Normal",
          when: "Most changes.",
          steps: [
            [{ kind: "build", modelRole: "default" }],
            [{ kind: "role-check", name: "Live", modelRole: "live-qa" }],
          ],
        },
      ],
      otherChecks: [],
    };
    const underItsId = reviewFlowsBlockLength(
      decodeChangeReviewFlows({ expectedVersion: 0, document: checkedLive }).document,
      (modelRole) => builtInModelRoleName(modelRole) ?? modelRole,
    );
    const fitsUnderItsId = {
      expectedVersion: 0,
      document: { ...checkedLive, bounds: { blockCharacters: underItsId } },
    };
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          yield* startOctantServer({
            hostname: "127.0.0.1",
            port: 0,
            desktopBridgeSecret: "desktop-secret",
            serve: (options) => {
              route = options.fetch;
              return { url: new URL("http://127.0.0.1:13773"), stop: () => undefined };
            },
          });
          const registered = yield* Effect.promise(() =>
            call("/api/desktop/window-authorities", {
              method: "POST",
              headers: { "x-octant-desktop-secret": "desktop-secret" },
              body: JSON.stringify({ windowId: randomUUID(), capability: "A".repeat(43) }),
            }),
          );
          expect(registered.status).toBe(204);
          const named = yield* put("/api/native-harness/routing", {
            expectedVersion: 0,
            configuration: {
              slots: [{ ...liveQa, label: "Live QA in a real browser window" }],
              jobSlots: [],
            },
          });
          expect(named.status).toBe(200);

          // The block prints the role's name, which is longer than its id.
          const refused = yield* put("/api/review-flows", fitsUnderItsId);
          expect(refused.status).toBe(409);
          expect(yield* Effect.promise(() => refused.json())).toMatchObject({
            reason: "bound-exceeded",
            bound: "blockCharacters",
          });

          // Once the role reads under its id again, the same save fits.
          const unnamed = yield* put("/api/native-harness/routing", {
            expectedVersion: 1,
            configuration: { slots: [liveQa], jobSlots: [] },
          });
          expect(unnamed.status).toBe(200);
          const saved = yield* put("/api/review-flows", fitsUnderItsId);
          expect(saved.status).toBe(200);
          expect(yield* Effect.promise(() => saved.json())).toMatchObject({
            kind: "review-flows",
            version: 1,
          });
        }),
      ).pipe(Effect.provide(makePersistenceLive({ dataDirectory: directory }))),
    );
  });

  it("retires saved action authority when a window closes without a journal commit", async () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-server-action-window-"));
    directories.push(directory);
    let routeHandler: ((request: Request) => Response | Promise<Response>) | undefined;
    const settle = vi.spyOn(ProjectTerminalService.prototype, "settleAuthorities");
    const append = vi.spyOn(Journal.prototype, "append");
    try {
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            yield* startOctantServer({
              hostname: "127.0.0.1",
              port: 0,
              desktopBridgeSecret: "desktop-secret",
              serve: (options) => {
                routeHandler = options.fetch;
                return { url: new URL("http://127.0.0.1:13773"), stop: () => undefined };
              },
            });
            const windowId = randomUUID();
            const registered = yield* Effect.promise(() =>
              Promise.resolve(
                routeHandler?.(
                  new Request("http://127.0.0.1:13773/api/desktop/window-authorities", {
                    method: "POST",
                    headers: { "x-octant-desktop-secret": "desktop-secret" },
                    body: JSON.stringify({ windowId, capability: "A".repeat(43) }),
                  }),
                ),
              ).then(assertResponse),
            );
            expect(registered.status).toBe(204);
            settle.mockClear();
            append.mockClear();
            const revoked = yield* Effect.promise(() =>
              Promise.resolve(
                routeHandler?.(
                  new Request("http://127.0.0.1:13773/api/desktop/window-authorities", {
                    method: "DELETE",
                    headers: { "x-octant-desktop-secret": "desktop-secret" },
                    body: JSON.stringify({ windowId }),
                  }),
                ),
              ).then(assertResponse),
            );
            expect(revoked.status).toBe(204);
            expect(append).not.toHaveBeenCalled();
            expect(settle).toHaveBeenCalledOnce();
          }),
        ).pipe(Effect.provide(makePersistenceLive({ dataDirectory: directory }))),
      );
    } finally {
      append.mockRestore();
      settle.mockRestore();
    }
  });

  it("finishes server cleanup before persistence when its owning program is interrupted", async () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-server-cloud-interrupted-"));
    directories.push(directory);
    const stop = vi.fn();
    const exit = await Effect.runPromiseExit(
      Effect.scoped(
        Effect.gen(function* () {
          yield* startOctantServer({
            hostname: "127.0.0.1",
            port: 0,
            serve: () => ({ url: new URL("http://127.0.0.1:13773"), stop }),
          });
          return yield* Effect.interrupt;
        }),
      ).pipe(Effect.provide(makePersistenceLive({ dataDirectory: directory }))),
    );
    expect(exit._tag).toBe("Failure");
    if (exit._tag === "Failure") expect(Cause.hasInterruptsOnly(exit.cause)).toBe(true);
    expect(stop).toHaveBeenCalledOnce();
  });

  it("releases cloud job custody before persistence when HTTP acquisition fails", async () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-server-cloud-startup-"));
    directories.push(directory);
    const exit = await Effect.runPromiseExit(
      Effect.scoped(
        startOctantServer({
          hostname: "127.0.0.1",
          port: 0,
          serve: () => {
            throw new Error("synthetic bind refusal");
          },
        }),
      ).pipe(Effect.provide(makePersistenceLive({ dataDirectory: directory }))),
    );
    expect(exit._tag).toBe("Failure");
    if (exit._tag === "Failure") {
      expect(exit.cause.reasons.filter(Cause.isDieReason)).toEqual([]);
      expect(
        exit.cause.reasons.filter(Cause.isFailReason).map((reason) => reason.error),
      ).toMatchObject([{ category: "server-unavailable" }]);
    }
  });

  it("composes file-routine activity and external-data ownership from the actual earlier startup owners", async () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-routine-source-composition-"));
    directories.push(directory);
    const originalFoundations = foundationsWiringModule.wireFoundations;
    let foundations: ReturnType<typeof originalFoundations> | undefined;
    const foundationsSpy = vi
      .spyOn(foundationsWiringModule, "wireFoundations")
      .mockImplementation((input) => {
        foundations = originalFoundations(input);
        return foundations;
      });
    const originalAgentRuns = agentRunsWiringModule.wireAgentRuns;
    const originalHarness = harnessWiringModule.wireHarness;
    const originalAutomation = automationWiringModule.wireAutomation;
    let agents: ReturnType<typeof originalAgentRuns> | undefined;
    let harness: ReturnType<typeof originalHarness> | undefined;
    let activity: Promise<"quiet" | "busy" | "unknown"> | undefined;
    const agentSpy = vi
      .spyOn(agentRunsWiringModule, "wireAgentRuns")
      .mockImplementation((input) => {
        agents = originalAgentRuns(input);
        return agents;
      });
    const harnessSpy = vi.spyOn(harnessWiringModule, "wireHarness").mockImplementation((input) => {
      harness = originalHarness(input);
      return harness;
    });
    const automationSpy = vi
      .spyOn(automationWiringModule, "wireAutomation")
      .mockImplementation((input) => {
        expect(foundations).toBeDefined();
        expect(input.folderTurnProjection).toBeDefined();
        expect(input.folderTurnProjection).toBe(foundations?.folderTurnProjection);
        expect(agents).toBeDefined();
        expect(harness).toBeDefined();
        expect(input.agentRunOrchestration).toBeDefined();
        expect(input.agentRunOrchestration).toBe(agents?.agentRunOrchestration);
        expect(input.externalContentIngestionStore).toBeDefined();
        expect(input.externalContentIngestionStore).toBe(agents?.externalContentIngestionStore);
        expect(input.readHarnessProcessReceipts).toBeDefined();
        expect(input.readHarnessProcessReceipts).toBe(harness?.readHarnessProcessReceipts);
        const result = originalAutomation(input);
        activity = readAutomationFileSourceActivity({
          canonicalRoot: directory,
          activityWindow: [],
          activeRun: undefined,
          ports: {
            readRun: () => undefined,
            readChildren: () => [],
            readProcessReceipts: input.readHarnessProcessReceipts,
          },
        });
        return result;
      });
    let serving = false;
    try {
      await Effect.runPromise(
        Effect.scoped(
          startOctantServer({
            hostname: "127.0.0.1",
            port: 0,
            serve: () => {
              serving = true;
              return { url: new URL("http://127.0.0.1:13773"), stop: () => undefined };
            },
          }),
        ).pipe(Effect.provide(makePersistenceLive({ dataDirectory: directory }))),
      );
      expect(serving).toBe(true);
      expect(automationSpy).toHaveBeenCalledOnce();
      expect(await activity).toBe("quiet");
    } finally {
      automationSpy.mockRestore();
      harnessSpy.mockRestore();
      agentSpy.mockRestore();
      foundationsSpy.mockRestore();
    }
  });

  it("composes task-access reads with real session authority and the host reviewer before serving", async () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-server-task-access-"));
    directories.push(directory);
    const wire = vi.spyOn(contextWiring, "wireContext");
    const serve = vi.fn(() => ({ url: new URL("http://127.0.0.1:13773"), stop: () => undefined }));
    try {
      await Effect.runPromise(
        Effect.scoped(
          startOctantServer({
            hostname: "127.0.0.1",
            port: 0,
            extensionSkillRoots: { resolve: async () => [] },
            serve,
          }),
        ).pipe(Effect.provide(makePersistenceLive({ dataDirectory: directory }))),
      );
      expect(serve).toHaveBeenCalledOnce();
      expect(wire).toHaveBeenCalledOnce();
      const dependencies = wire.mock.calls[0]?.[0];
      expect(dependencies?.codeSessionAuthority).toBeInstanceOf(CodeSessionAuthorityStore);
      expect(dependencies?.hostShield.describe).toBeTypeOf("function");
      expect(dependencies?.serverProjectStore).toBeInstanceOf(ServerProjectStore);
    } finally {
      wire.mockRestore();
    }
  });

  it("recovers Chat sessions, attachments, and pending deletions before accepting requests", async () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-server-chat-recovery-"));
    directories.push(directory);
    let queueResponse: Response | Promise<Response> | undefined;
    const reconcile = vi.spyOn(AgentRunPersistenceService.prototype, "reconcileAfterRestart");
    const recoverQueue = vi.spyOn(ThreadMessageQueueService.prototype, "recover");
    const recover = vi
      .spyOn(FolderlessThreadService.prototype, "recoverPendingDeletions")
      .mockResolvedValue();
    const recoverAttachments = vi
      .spyOn(FolderlessThreadService.prototype, "recoverManagedAttachments")
      .mockResolvedValue();
    const reapSessions = vi
      .spyOn(FolderlessThreadService.prototype, "reapStaleProviderSessions")
      .mockResolvedValue({ reaped: 0, resumable: 0, cutOff: [] });

    await Effect.runPromise(
      Effect.scoped(
        startOctantServer({
          hostname: "127.0.0.1",
          port: 0,
          serve: (options) => {
            expect(reapSessions).toHaveBeenCalledOnce();
            expect(recoverAttachments).toHaveBeenCalledOnce();
            expect(recoverQueue).toHaveBeenCalledOnce();
            expect(recoverQueue.mock.invocationCallOrder[0]).toBeLessThan(
              recoverAttachments.mock.invocationCallOrder[0] ?? 0,
            );
            expect(recover).toHaveBeenCalledOnce();
            expect(reconcile).toHaveBeenCalledOnce();
            queueResponse = options.fetch(
              new Request(
                "http://127.0.0.1:13773/api/thread-message-queue?mode=chat&threadId=92000000-0000-4000-8000-000000000001",
              ),
            );
            return {
              url: new URL("http://127.0.0.1:13773"),
              stop: () => undefined,
            };
          },
        }),
      ).pipe(Effect.provide(makePersistenceLive({ dataDirectory: directory }))),
    );
    expect((await queueResponse)?.status).toBe(401);
    recover.mockRestore();
    recoverAttachments.mockRestore();
    reapSessions.mockRestore();
    reconcile.mockRestore();
    recoverQueue.mockRestore();
  });

  it("releases server-owned GitHub authentication children during shutdown", async () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-server-github-auth-shutdown-"));
    directories.push(directory);
    const close = vi.fn();
    const githubAuthenticationPort = new GhAuthenticationPort({
      command: {
        run: async () => ({ exitCode: 0, stdout: JSON.stringify({ hosts: {} }) }),
        close,
      },
      inheritedEnvironment: {},
    });

    await Effect.runPromise(
      Effect.scoped(
        startOctantServer({
          hostname: "127.0.0.1",
          port: 0,
          githubAuthenticationPort,
          serve: () => ({
            url: new URL("http://127.0.0.1:13773"),
            stop: () => undefined,
          }),
        }),
      ).pipe(Effect.provide(makePersistenceLive({ dataDirectory: directory }))),
    );

    expect(close).toHaveBeenCalledOnce();
  });

  it("registers local device administration routes and fails closed when the gateway is disabled", async () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-server-local-devices-"));
    directories.push(directory);
    let fetchHandler:
      | ((
          request: Request,
          facts?: import("./server").RequestTransportFacts,
        ) => Response | Promise<Response>)
      | undefined;
    await Effect.runPromise(
      Effect.scoped(
        startOctantServer({
          hostname: "127.0.0.1",
          port: 0,
          desktopBridgeSecret: "desktop-secret",
          serve: (options) => {
            fetchHandler = options.fetch;
            return {
              url: new URL("http://127.0.0.1:13774"),
              stop: () => undefined,
            };
          },
        }),
      ).pipe(Effect.provide(makePersistenceLive({ dataDirectory: directory }))),
    );
    expect(fetchHandler).toBeTypeOf("function");
    const response = await fetchHandler!(
      new Request("http://127.0.0.1:13774/api/desktop/remote/devices", {
        headers: {
          "x-octant-desktop-secret": "desktop-secret",
          "x-octant-window-capability": "C".repeat(43),
        },
      }),
    );
    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toMatchObject({ category: "unavailable" });
  });

  it("serves owner-mediated verified backups and honest platform capabilities", async () => {
    const directory = realpathSync(mkdtempSync(join(tmpdir(), "octant-server-owner-backup-")));
    directories.push(directory);
    const started = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const server = yield* startOctantServer({
            hostname: "127.0.0.1",
            port: 0,
            platformCapabilities: ["platform:process-inspection"],
            serve: () => ({
              url: new URL("http://127.0.0.1:13775"),
              stop: () => undefined,
            }),
          });
          expect(server.backup).toBeTypeOf("function");
          const backup = server.backup!;
          const receipt = yield* Effect.promise(() => backup("owner-routed"));
          expect(receipt).toMatchObject({
            path: join(directory, "octant.sqlite3.backup-owner-routed"),
            migrationVersion: MIGRATIONS.at(-1)!.version,
          });
          expect(server.diagnostics?.().capabilities).toContain("platform:process-inspection");
          return receipt;
        }),
      ).pipe(Effect.provide(makePersistenceLive({ dataDirectory: directory }))),
    );
    expect(started.byteLength).toBeGreaterThan(0);
  });

  it("rejects disabled provider instances before constructing a driver", () => {
    const instance = decodeProviderInstance({
      id: "80000000-0000-4000-8000-000000000400",
      displayName: "Disabled provider",
      driverKind: "openai-compatible",
      configuration: {
        kind: "openai-compatible-http",
        baseUrl: "https://gateway.example/v1/",
        authentication: "none",
        protocol: "auto",
        manualModelIds: [],
      },
      enabled: false,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: "2026-07-15T10:00:00.000Z",
      updatedAt: "2026-07-15T10:00:00.000Z",
    });

    expect(() =>
      makeConfiguredProviderDriver(instance, {
        openCodeProcess: { start: () => Effect.die("must not start OpenCode") },
        codexProcess: { start: () => Effect.die("must not start Codex") },
        runtimeRegistry: new ProviderRuntimeRegistry(),
        permissionPersistence: () => "current-session",
      }),
    ).toThrow(/disabled/i);
  });

  it("rejects constructing a driver when its provider-driver plugin is not effective", () => {
    const instance = decodeProviderInstance({
      id: "80000000-0000-4000-8000-000000000410",
      displayName: "Codex local",
      driverKind: "codex",
      configuration: { kind: "codex-cli", binaryPath: "/missing/codex" },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: "2026-07-15T10:00:00.000Z",
      updatedAt: "2026-07-15T10:00:00.000Z",
    });

    expect(() =>
      makeConfiguredProviderDriver(instance, {
        openCodeProcess: { start: () => Effect.die("must not start OpenCode") },
        codexProcess: { start: () => Effect.die("must not start Codex") },
        runtimeRegistry: new ProviderRuntimeRegistry(),
        permissionPersistence: () => "current-session",
        admittedDriverKinds: new Set<ProviderDriverKind>(),
      }),
    ).toThrow(/not effective/i);
  });

  it("refuses to construct a retired driver even when its kind is admitted", () => {
    const instance = decodeProviderInstance({
      id: "80000000-0000-4000-8000-000000000411",
      displayName: "Local chat server",
      driverKind: "outside-harness-endpoint",
      configuration: {
        kind: "outside-harness-endpoint",
        driver: {
          extensionId: "00000000-0000-4000-8000-000000000911",
          packageId: "00000000-0000-4000-8000-000000000912",
          componentId: "provider-driver",
          version: "1.2.0",
          digest: `sha256:${"a".repeat(64)}`,
        },
        baseUrl: "http://127.0.0.1:8080/",
        modelIds: ["local-model"],
      },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: "2026-07-15T10:00:00.000Z",
      updatedAt: "2026-07-15T10:00:00.000Z",
    });

    expect(() =>
      makeConfiguredProviderDriver(instance, {
        openCodeProcess: { start: () => Effect.die("must not start OpenCode") },
        codexProcess: { start: () => Effect.die("must not start Codex") },
        runtimeRegistry: new ProviderRuntimeRegistry(),
        permissionPersistence: () => "current-session",
      }),
    ).toThrow(/not effective/i);
    expect(() =>
      makeConfiguredProviderDriver(instance, {
        openCodeProcess: { start: () => Effect.die("must not start OpenCode") },
        codexProcess: { start: () => Effect.die("must not start Codex") },
        runtimeRegistry: new ProviderRuntimeRegistry(),
        permissionPersistence: () => "current-session",
        admittedDriverKinds: new Set<ProviderDriverKind>(["outside-harness-endpoint"]),
      }),
    ).toThrow(/not effective/i);
  });

  it.each(["openai-image", "gemini-native-image"] as const)(
    "refuses to construct a turn driver for an %s image profile",
    (driverKind) => {
      const instance = decodeProviderInstance({
        id: "80000000-0000-4000-8000-000000000441",
        displayName: driverKind === "openai-image" ? "GPT Image" : "Gemini Image",
        driverKind,
        configuration:
          driverKind === "openai-image"
            ? {
                kind: "openai-image-http",
                modelAllowlist: ["gpt-image-2"],
                defaultModel: "gpt-image-2",
              }
            : {
                kind: "gemini-native-image-http",
                modelAllowlist: ["gemini-3.1-flash-image"],
                defaultModel: "gemini-3.1-flash-image",
              },
        enabled: true,
        environmentPolicy: "inherit-host",
        version: 1,
        createdAt: "2026-08-28T10:00:00.000Z",
        updatedAt: "2026-08-28T10:00:00.000Z",
      });

      expect(() =>
        makeConfiguredProviderDriver(instance, {
          openCodeProcess: { start: () => Effect.die("must not start OpenCode") },
          codexProcess: { start: () => Effect.die("must not start Codex") },
          runtimeRegistry: new ProviderRuntimeRegistry(),
          permissionPersistence: () => "current-session",
        }),
      ).toThrow(/invalid/i);
    },
  );

  it("rejects existing and future paths that escape through a Project symlink", () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-server-paths-"));
    directories.push(directory);
    const projectRoot = join(directory, "project");
    const outside = join(directory, "outside");
    mkdirSync(projectRoot);
    mkdirSync(outside);
    symlinkSync(outside, join(projectRoot, "escape"));
    const canonicalRoot = realpathSync(projectRoot);

    expect(pathIsProjectConfined(canonicalRoot, join(canonicalRoot, "escape"))).toBe(false);
    expect(pathIsProjectConfined(canonicalRoot, join(canonicalRoot, "escape", "future.txt"))).toBe(
      false,
    );
    expect(pathIsProjectConfined(canonicalRoot, join(canonicalRoot, "future.txt"))).toBe(true);
  });

  it("dispatches HTTP providers onto the host's harness without starting an OpenCode process", () => {
    const instance = decodeProviderInstance({
      id: "80000000-0000-4000-8000-000000000401",
      displayName: "Private gateway",
      driverKind: "openai-compatible",
      configuration: {
        kind: "openai-compatible-http",
        baseUrl: "https://gateway.example/v1/",
        authentication: "bearer",
        protocol: "auto",
        manualModelIds: [],
      },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: "2026-07-15T10:00:00.000Z",
      updatedAt: "2026-07-15T10:00:00.000Z",
    });

    const fetch = vi.fn(async () => Response.json({ data: [] }));
    const endpoints = new NativeHarnessEndpointRegistry();
    const driver = makeConfiguredProviderDriver(instance, {
      openCodeProcess: { start: () => Effect.die("must not start OpenCode") },
      codexProcess: { start: () => Effect.die("must not start Codex") },
      runtimeRegistry: new ProviderRuntimeRegistry(),
      permissionPersistence: () => "current-session",
      credentialResolver: { has: async () => true, resolve: async () => "private-key" },
      fetch,
      nativeHarness: { endpoints },
    });
    expect(driver.kind).toBe("openai-compatible");
    // A Chat or Work follow-up continues the journaled harness session, and
    // another instance's lead can fall back onto this endpoint.
    expect(driver.conversationOwnership).toBe("host-resumable");
    expect(endpoints.get(instance.id)).toBeDefined();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("runs an endpoint's turn without the tools blocked for Octant Harness, at the price set for its model", async () => {
    const instance = decodeProviderInstance({
      id: "80000000-0000-4000-8000-000000000403",
      displayName: "Private gateway",
      driverKind: "openai-compatible",
      configuration: {
        kind: "openai-compatible-http",
        baseUrl: "https://gateway.example/v1/",
        authentication: "bearer",
        protocol: "chat-completions",
        manualModelIds: ["house-model"],
      },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: "2026-07-15T10:00:00.000Z",
      updatedAt: "2026-07-15T10:00:00.000Z",
    });
    const requested: Array<{ readonly tools?: ReadonlyArray<unknown> }> = [];
    const fetch = vi.fn(async (_url: unknown, init?: RequestInit) => {
      if (init?.method !== "POST") return Response.json({ data: [] });
      requested.push(JSON.parse(String(init.body)));
      const chunk = (body: object) =>
        `data: ${JSON.stringify({ id: "c", object: "chat.completion.chunk", ...body })}\n\n`;
      return new Response(
        [
          chunk({ choices: [{ index: 0, delta: { content: "Done." }, finish_reason: null }] }),
          chunk({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }] }),
          chunk({
            choices: [],
            usage: { prompt_tokens: 1_000, completion_tokens: 100, total_tokens: 1_100 },
          }),
          "data: [DONE]\n\n",
        ].join(""),
        { headers: { "content-type": "text/event-stream" } },
      );
    });
    const runtimeRegistry = new ProviderRuntimeRegistry();
    const blockedTools = vi.fn(() => ["bash"]);
    const driver = makeConfiguredProviderDriver(instance, {
      openCodeProcess: { start: () => Effect.die("must not start OpenCode") },
      codexProcess: { start: () => Effect.die("must not start Codex") },
      runtimeRegistry,
      permissionPersistence: () => "current-session",
      credentialResolver: { has: async () => true, resolve: async () => "private-key" },
      fetch,
      nativeHarness: { endpoints: new NativeHarnessEndpointRegistry() },
      blockedTools,
    });
    const observed = await Effect.runPromise(
      Effect.scoped(driver.probe({ instanceId: instance.id })),
    );
    const [model] = observed.models;
    if (model === undefined) throw new Error("The probe lists the model the person named");
    runtimeRegistry.setObservedState({
      ...observed,
      models: [{ ...model, priceOverride: { input: 10, output: 50 } }],
    });
    runtimeRegistry.setVerifiedToolModels(instance.id, [model.id]);
    const sessionId = decodeProviderSessionId("80000000-0000-4000-8000-000000000404");
    const tools = ["bash", "goal-check", "read"].map((name) => ({
      name,
      description: name,
      inputSchema: { type: "object", properties: {} },
    }));
    const events = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* driver.acquire({
            instanceId: instance.id,
            projectRoot: "/tmp/octant-blocked-harness-tools",
            mode: "chat",
          });
          yield* connection.start({
            sessionId,
            modelId: model.id,
            executionPolicy: "approval-gated",
            tools,
          });
          const collected = yield* Effect.forkChild(
            Stream.runCollect(
              (yield* connection.subscribe).pipe(
                Stream.takeUntil((event) => event.kind === "completed" || event.kind === "failed"),
              ),
            ),
          );
          yield* connection.send({ sessionId, prompt: "look", attachments: [], tools });
          return Array.from(yield* Fiber.join(collected));
        }),
      ),
    );
    expect(blockedTools).toHaveBeenCalledWith("octant-harness");
    const offered = JSON.stringify(requested.at(-1)?.tools);
    expect(offered).toContain('"read"');
    expect(offered).not.toContain('"bash"');
    expect(offered).not.toContain('"goal-check"');
    const usage = events.find((event) => event.kind === "usage");
    // 1,000 tokens in at 10 dollars a million and 100 out at 50.
    expect(usage).toMatchObject({ inputTokens: 1_000, outputTokens: 100 });
    expect(usage?.kind === "usage" ? usage.estimatedCostUsd : undefined).toBeCloseTo(0.015, 9);
  });

  it("dispatches Claude with only the injected Claude runtime ports", async () => {
    const instance = decodeProviderInstance({
      id: "80000000-0000-4000-8000-000000000402",
      displayName: "Claude local",
      driverKind: "claude",
      configuration: {
        kind: "claude-agent-sdk",
        binaryPath: "/missing/claude",
        authentication: "subscription",
      },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: "2026-07-16T10:00:00.000Z",
      updatedAt: "2026-07-16T10:00:00.000Z",
    });
    const probeVersion = vi.fn(() =>
      Effect.fail({ category: "unavailable" as const, message: "Claude process selected." }),
    );
    const driver = makeConfiguredProviderDriver(instance, {
      openCodeProcess: { start: () => Effect.die("must not start OpenCode") },
      codexProcess: { start: () => Effect.die("must not start Codex") },
      claudeProcess: { probeVersion, forget: () => undefined } as unknown as ClaudeProcessPort,
      claudeSdk: {} as ClaudeAgentSdkPort,
      claudeResumeIdentityPort: {
        lookup: async () => undefined,
        put: async () => undefined,
        remove: async () => undefined,
      },
      isProjectConfinedPath: () => false,
      claudeInstances: [instance],
      runtimeRegistry: new ProviderRuntimeRegistry(),
      permissionPersistence: () => "current-session",
    });

    await expect(
      Effect.runPromise(Effect.scoped(driver.probe({ instanceId: instance.id }))),
    ).rejects.toThrow(/Claude process selected/);
    expect(probeVersion).toHaveBeenCalledOnce();
  });

  it("refuses to construct a Claude driver without the account snapshot", () => {
    const instance = decodeProviderInstance({
      id: "80000000-0000-4000-8000-000000000402",
      displayName: "Claude local",
      driverKind: "claude",
      configuration: {
        kind: "claude-agent-sdk",
        binaryPath: "/missing/claude",
        authentication: "subscription",
      },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: "2026-07-16T10:00:00.000Z",
      updatedAt: "2026-07-16T10:00:00.000Z",
    });

    expect(() =>
      makeConfiguredProviderDriver(instance, {
        openCodeProcess: { start: () => Effect.die("must not start OpenCode") },
        codexProcess: { start: () => Effect.die("must not start Codex") },
        claudeProcess: {
          probeVersion: () => Effect.die("must not probe"),
        } as unknown as ClaudeProcessPort,
        claudeSdk: {} as ClaudeAgentSdkPort,
        claudeResumeIdentityPort: {
          lookup: async () => undefined,
          put: async () => undefined,
          remove: async () => undefined,
        },
        isProjectConfinedPath: () => false,
        runtimeRegistry: new ProviderRuntimeRegistry(),
        permissionPersistence: () => "current-session",
      }),
    ).toThrow(/invalid/i);
  });

  it.each([
    {
      id: "80000000-0000-4000-8000-000000000403",
      displayName: "Kimi local",
      driverKind: "kimi-code",
      configuration: { kind: "kimi-code-acp", binaryPath: "/missing/kimi" },
    },
    {
      id: "80000000-0000-4000-8000-000000000404",
      displayName: "Mistral Vibe local",
      driverKind: "mistral-vibe",
      configuration: {
        kind: "mistral-vibe-acp",
        binaryPath: "/missing/vibe-acp",
        authentication: "subscription",
      },
    },
    {
      id: "80000000-0000-4000-8000-000000000405",
      displayName: "Devin local",
      driverKind: "devin",
      configuration: {
        kind: "devin-acp",
        binaryPath: "/missing/devin",
        authentication: "subscription",
      },
    },
    {
      id: "80000000-0000-4000-8000-000000000406",
      displayName: "Kilo local",
      driverKind: "kilo",
      configuration: { kind: "kilo-acp", binaryPath: "/missing/kilo" },
    },
  ] as const)(
    "dispatches $driverKind through the shared ACP runtime port and per-kind managed home",
    async (candidate) => {
      const instance = decodeProviderInstance({
        ...candidate,
        enabled: true,
        environmentPolicy: "inherit-host",
        version: 1,
        createdAt: "2026-07-17T10:00:00.000Z",
        updatedAt: "2026-07-17T10:00:00.000Z",
      });
      const start = vi.fn(() =>
        Effect.fail({ category: "unavailable" as const, message: "ACP process selected." }),
      );
      const acpHome = vi.fn((kind: string, instanceId: string) => `/managed/${kind}/${instanceId}`);
      const driver = makeConfiguredProviderDriver(instance, {
        openCodeProcess: { start: () => Effect.die("must not start OpenCode") },
        codexProcess: { start: () => Effect.die("must not start Codex") },
        acpProcess: { start } as unknown as AcpProcessPort,
        acpHome,
        runtimeRegistry: new ProviderRuntimeRegistry(),
        permissionPersistence: () => "current-session",
      });

      await expect(
        Effect.runPromise(Effect.scoped(driver.probe({ instanceId: instance.id }))),
      ).rejects.toThrow(/ACP process selected/);
      expect(start).toHaveBeenCalledOnce();
      expect(start).toHaveBeenCalledWith(
        expect.objectContaining({
          profile: expect.objectContaining({ kind: candidate.driverKind }),
          managedHome: `/managed/${candidate.driverKind}/${instance.id}`,
        }),
      );
      expect(acpHome).toHaveBeenCalledWith(candidate.driverKind, instance.id);
    },
  );

  it("returns Octant storage readiness and keeps unknown routes at 404", async () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-server-"));
    directories.push(directory);
    const windowId = "00000000-0000-4000-8000-000000000401";
    const capability = "A".repeat(43);
    const rendererIdentity = `${"C".repeat(42)}A`;
    const desktopSecret = `${"B".repeat(42)}A`;
    const shellHeaders = {
      "content-type": "application/json",
      "x-octant-window-capability": capability,
      "x-octant-renderer-identity": rendererIdentity,
    };
    let stoppedWithActiveConnections = false;
    let maxRequestBodySize: number | undefined;
    let routeHandler: ((request: Request) => Response | Promise<Response>) | undefined;

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const server = yield* startOctantServer({
            hostname: "127.0.0.1",
            port: 0,
            instanceId: "managed-instance",
            desktopBridgeSecret: desktopSecret,
            allowedRendererHttpOrigin: "http://127.0.0.1:5181",
            serve: (options) => {
              routeHandler = options.fetch;
              maxRequestBodySize = options.maxRequestBodySize;
              return {
                url: new URL("http://127.0.0.1:13773"),
                stop: (closeActiveConnections) => {
                  stoppedWithActiveConnections = closeActiveConnections === true;
                },
              };
            },
          });
          const health = yield* Effect.promise(() =>
            Promise.resolve(routeHandler?.(new Request(new URL("/health", server.url)))).then(
              assertResponse,
            ),
          );
          const healthBody = yield* Effect.promise(() => health.json());
          expect(healthBody).toEqual({
            product: "Octant",
            status: "ok",
            storage: "ready",
            version: "0.0.0-dev",
            instanceId: "managed-instance",
            activeAgentCount: 0,
            attentionRequired: false,
            // Depends on whether this checkout has a built preview page.
            canvasPreviewPage: expect.any(Boolean),
          });

          const rendererOrigin = "http://127.0.0.1:5181";
          const hosts = yield* Effect.promise(() =>
            Promise.resolve(
              routeHandler?.(
                new Request(new URL("/api/hosts", server.url), {
                  headers: { origin: rendererOrigin },
                }),
              ),
            ).then(assertResponse),
          );
          expect(hosts.status).toBe(200);
          expect(hosts.headers.get("access-control-allow-origin")).toBe(rendererOrigin);
          expect(hosts.headers.get("vary")).toBe("Origin");
          // The renderer names the host's computer from this, not from its own
          // window: a browser on a Mac can drive a Linux host.
          const hostsBody = yield* Effect.promise(() => hosts.json());
          expect(hostsBody).toMatchObject({
            hosts: [{ hostId: "local", platform: process.platform }],
          });

          for (const path of ["/api/hosts", "/api/shell/local-session"]) {
            const foreign = yield* Effect.promise(() =>
              Promise.resolve(
                routeHandler?.(
                  new Request(new URL(path, server.url), {
                    method: "POST",
                    headers: {
                      origin: "http://127.0.0.1:5182",
                      "content-type": "application/json",
                    },
                    body: "{}",
                  }),
                ),
              ).then(assertResponse),
            );
            expect(foreign.status).toBe(403);
            expect(foreign.headers.get("access-control-allow-origin")).toBeNull();
          }

          const authority = yield* Effect.promise(() =>
            Promise.resolve(
              routeHandler?.(
                new Request(new URL("/api/desktop/window-authorities", server.url), {
                  method: "POST",
                  headers: { "x-octant-desktop-secret": desktopSecret },
                  body: JSON.stringify({ windowId, capability, rendererIdentity }),
                }),
              ),
            ).then(assertResponse),
          );
          expect(authority.status).toBe(204);

          const bootstrap = yield* Effect.promise(() =>
            Promise.resolve(
              routeHandler?.(
                new Request(new URL("/api/shell/bootstrap", server.url), {
                  method: "POST",
                  headers: {
                    "x-octant-window-capability": capability,
                    "x-octant-renderer-identity": rendererIdentity,
                  },
                }),
              ),
            ).then(assertResponse),
          );
          expect(bootstrap.status).toBe(200);
          // A store with no saved settings journals its thread settle rules once
          // at start-up, so a new store's settings open at version 1.
          expect(yield* Effect.promise(() => bootstrap.json())).toMatchObject({
            connectionStatus: "connected",
            settingsVersion: 1,
            workspaceVersion: 0,
          });

          const switchToCode = yield* Effect.promise(() =>
            Promise.resolve(
              routeHandler?.(
                new Request(new URL("/api/shell/commands", server.url), {
                  method: "POST",
                  headers: shellHeaders,
                  body: JSON.stringify({
                    kind: "apply-workspace-operation",
                    windowId,
                    expectedVersion: 0,
                    operation: { kind: "set-active-mode", mode: "code" },
                  }),
                }),
              ),
            ).then(assertResponse),
          );
          expect(switchToCode.status).toBe(200);

          const command = yield* Effect.promise(() =>
            Promise.resolve(
              routeHandler?.(
                new Request(new URL("/api/shell/commands", server.url), {
                  method: "POST",
                  headers: shellHeaders,
                  body: JSON.stringify({
                    kind: "replace-settings",
                    windowId,
                    expectedVersion: 1,
                    settings: {
                      textThreadsEnabled: false,
                      folderThreadsEnabled: false,
                      sidebarWidth: 320,
                      contextSidebarWidth: 360,
                      lastContextSurface: "project-memory",
                      sidebarMaterial: "opaque",
                      modeSwitcherPresentation: "dropdown",
                    },
                  }),
                }),
              ),
            ).then(assertResponse),
          );
          expect(command.status).toBe(200);
          expect(yield* Effect.promise(() => command.json())).toMatchObject({
            kind: "settings-replaced",
            version: 2,
          });

          const committedBootstrap = yield* Effect.promise(() =>
            Promise.resolve(
              routeHandler?.(
                new Request(new URL("/api/shell/bootstrap", server.url), {
                  headers: {
                    "x-octant-window-capability": capability,
                    "x-octant-renderer-identity": rendererIdentity,
                  },
                }),
              ),
            ).then(assertResponse),
          );
          expect(yield* Effect.promise(() => committedBootstrap.json())).toMatchObject({
            settings: {
              textThreadsEnabled: false,
              folderThreadsEnabled: false,
              sidebarWidth: 320,
              contextSidebarWidth: 360,
              lastContextSurface: "project-memory",
              modeSwitcherPresentation: "dropdown",
            },
            settingsVersion: 2,
            workspaceVersion: 1,
          });

          for (const operation of [
            { kind: "set-active-mode", mode: "chat" },
            { kind: "reset-mode", mode: "work" },
          ]) {
            const rejected = yield* Effect.promise(() =>
              Promise.resolve(
                routeHandler?.(
                  new Request(new URL("/api/shell/commands", server.url), {
                    method: "POST",
                    headers: shellHeaders,
                    body: JSON.stringify({
                      kind: "apply-workspace-operation",
                      windowId,
                      expectedVersion: 1,
                      operation,
                    }),
                  }),
                ),
              ).then(assertResponse),
            );
            expect(rejected.status).toBe(400);
            expect(yield* Effect.promise(() => rejected.json())).toMatchObject({
              category: "unsupported",
            });
          }

          const afterRejection = yield* Effect.promise(() =>
            Promise.resolve(
              routeHandler?.(
                new Request(new URL("/api/shell/bootstrap", server.url), {
                  headers: {
                    "x-octant-window-capability": capability,
                    "x-octant-renderer-identity": rendererIdentity,
                  },
                }),
              ),
            ).then(assertResponse),
          );
          expect(yield* Effect.promise(() => afterRejection.json())).toMatchObject({
            workspace: { activeMode: "code", version: 1 },
            workspaceVersion: 1,
          });

          const checkoutThreadCommand = yield* Effect.promise(() =>
            Promise.resolve(
              routeHandler?.(
                new Request(new URL("/api/shell/commands", server.url), {
                  method: "POST",
                  headers: shellHeaders,
                  body: JSON.stringify({
                    kind: "apply-workspace-operation",
                    windowId,
                    expectedVersion: 1,
                    operation: { kind: "reset-mode", mode: "code" },
                  }),
                }),
              ),
            ).then(assertResponse),
          );
          expect(checkoutThreadCommand.status).toBe(200);
          expect(yield* Effect.promise(() => checkoutThreadCommand.json())).toMatchObject({
            kind: "workspace-replaced",
            version: 2,
            workspace: { activeMode: "code", version: 2 },
          });

          const missing = yield* Effect.promise(() =>
            Promise.resolve(routeHandler?.(new Request(new URL("/api/missing", server.url)))).then(
              assertResponse,
            ),
          );
          expect(missing.status).toBe(404);
        }),
      ).pipe(Effect.provide(makePersistenceLive({ dataDirectory: directory }))),
    );

    expect(stoppedWithActiveConnections).toBe(true);
    expect(maxRequestBodySize).toBe(MAX_FOLDERLESS_ATTACHMENT_BYTES);
    expect(MAX_JSON_REQUEST_BODY_SIZE).toBe(1_048_576);
  });

  it("lets a freshly launched browser reach Navigator after workspace registration, and refuses a denied principal", async () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-server-navigator-local-session-"));
    directories.push(directory);
    const desktopSecret = `${"B".repeat(42)}A`;
    const rendererOrigin = "http://127.0.0.1:5173";
    let routeHandler: ((request: Request) => Response | Promise<Response>) | undefined;

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const server = yield* startOctantServer({
            hostname: "127.0.0.1",
            port: 0,
            desktopBridgeSecret: desktopSecret,
            allowedRendererHttpOrigin: rendererOrigin,
            serve: (options) => {
              routeHandler = options.fetch;
              return {
                url: new URL("http://127.0.0.1:13773"),
                stop: () => undefined,
              };
            },
          });

          const fetchRoute = (request: Request) =>
            Effect.promise(() => Promise.resolve(routeHandler?.(request)).then(assertResponse));

          // A browser session starts from a one-time launch token the launcher
          // mints with the bridge secret for this renderer's origin.
          const launchBrowserSession = () =>
            Effect.gen(function* () {
              const minted = {
                windowId: randomUUID(),
                capability: randomBytes(32).toString("base64url"),
              };
              const created = yield* fetchRoute(
                new Request(new URL("/api/desktop/launch-sessions", server.url), {
                  method: "POST",
                  headers: {
                    "content-type": "application/json",
                    "x-octant-desktop-secret": desktopSecret,
                  },
                  body: JSON.stringify({ ...minted, origin: rendererOrigin }),
                }),
              );
              expect(created.status).toBe(201);
              const receipt = (yield* Effect.promise(() => created.json())) as {
                readonly launchToken: string;
              };
              const exchanged = yield* fetchRoute(
                new Request(new URL("/api/shell/launch-session", server.url), {
                  method: "POST",
                  headers: { "content-type": "application/json", origin: rendererOrigin },
                  body: JSON.stringify({ launchToken: receipt.launchToken }),
                }),
              );
              expect(exchanged.status).toBe(200);
              return (yield* Effect.promise(() => exchanged.json())) as {
                readonly windowId: string;
                readonly capability: string;
              };
            });
          const authority = yield* launchBrowserSession();
          const capabilityHeaders = {
            origin: rendererOrigin,
            "x-octant-window-capability": authority.capability,
          };

          const unauthenticated = yield* fetchRoute(
            new Request(new URL("/api/navigator-assistant/snapshot", server.url), {
              headers: { origin: rendererOrigin },
            }),
          );
          expect(unauthenticated.status).toBe(401);

          const remote = yield* fetchRoute(
            new Request("http://10.0.0.1:13773/api/navigator-assistant/snapshot", {
              headers: capabilityHeaders,
            }),
          );
          expect(remote.status).toBe(400);

          const beforeBootstrap = yield* fetchRoute(
            new Request(new URL("/api/navigator-assistant/snapshot", server.url), {
              headers: capabilityHeaders,
            }),
          );
          expect(beforeBootstrap.status).toBe(403);
          expect(yield* Effect.promise(() => beforeBootstrap.json())).toMatchObject({
            error: "Navigator is not authorized for this window.",
          });

          const bootstrap = yield* fetchRoute(
            new Request(new URL("/api/shell/bootstrap", server.url), {
              method: "POST",
              headers: capabilityHeaders,
            }),
          );
          expect(bootstrap.status).toBe(200);
          expect(yield* Effect.promise(() => bootstrap.json())).toMatchObject({
            connectionStatus: "connected",
            workspaceVersion: 0,
          });

          const live = yield* fetchRoute(
            new Request(new URL("/api/navigator-assistant/snapshot", server.url), {
              headers: capabilityHeaders,
            }),
          );
          expect(live.status).toBe(200);
          expect(yield* Effect.promise(() => live.json())).toMatchObject({
            status: "unconfigured",
          });

          const denied = yield* launchBrowserSession();
          const deniedSnapshot = yield* fetchRoute(
            new Request(new URL("/api/navigator-assistant/snapshot", server.url), {
              headers: {
                origin: rendererOrigin,
                "x-octant-window-capability": denied.capability,
              },
            }),
          );
          expect(deniedSnapshot.status).toBe(403);

          const revoked = yield* fetchRoute(
            new Request(new URL("/api/desktop/window-authorities", server.url), {
              method: "DELETE",
              headers: { "x-octant-desktop-secret": desktopSecret },
              body: JSON.stringify({ windowId: authority.windowId }),
            }),
          );
          expect(revoked.status).toBe(204);
          const stale = yield* fetchRoute(
            new Request(new URL("/api/navigator-assistant/snapshot", server.url), {
              headers: capabilityHeaders,
            }),
          );
          expect(stale.status).toBe(401);
        }),
      ).pipe(Effect.provide(makePersistenceLive({ dataDirectory: directory }))),
    );
  });

  it("keeps JSON route handlers on the 1 MiB ceiling while transport allows attachments", async () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-server-json-limit-"));
    directories.push(directory);
    let routeHandler: ((request: Request) => Response | Promise<Response>) | undefined;

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          yield* startOctantServer({
            hostname: "127.0.0.1",
            port: 0,
            desktopBridgeSecret: "desktop-secret",
            serve: (options) => {
              routeHandler = options.fetch;
              expect(options.maxRequestBodySize).toBe(MAX_FOLDERLESS_ATTACHMENT_BYTES);
              return { url: new URL("http://127.0.0.1:13773"), stop: () => undefined };
            },
          });

          const capability = "A".repeat(43);
          const windowId = "00000000-0000-4000-8000-000000000480";
          yield* Effect.promise(() =>
            Promise.resolve(
              routeHandler?.(
                new Request("http://127.0.0.1:13773/api/desktop/window-authorities", {
                  method: "POST",
                  headers: { "x-octant-desktop-secret": "desktop-secret" },
                  body: JSON.stringify({ windowId, capability }),
                }),
              ),
            ),
          );

          const oversizedBody = JSON.stringify({
            kind: "inspect",
            subject: {
              aggregateType: "project",
              aggregateId: "00000000-0000-4000-8000-000000000481",
            },
            padding: "x".repeat(MAX_JSON_REQUEST_BODY_SIZE),
          });

          const response = yield* Effect.promise(() =>
            Promise.resolve(
              routeHandler?.(
                new Request("http://127.0.0.1:13773/api/context/inspect", {
                  method: "POST",
                  headers: {
                    "content-type": "application/json",
                    "content-length": String(Buffer.byteLength(oversizedBody, "utf8")),
                    "x-octant-window-capability": capability,
                  },
                  body: oversizedBody,
                }),
              ),
            ).then(assertResponse),
          );

          expect(response.status).toBe(413);
        }),
      ).pipe(Effect.provide(makePersistenceLive({ dataDirectory: directory }))),
    );
  });

  it("serves provider limits through the authenticated local product route", async () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-server-provider-limits-route-"));
    directories.push(directory);
    let routeHandler: ((request: Request) => Response | Promise<Response>) | undefined;
    const capability = "A".repeat(43);
    const windowId = "00000000-0000-4000-8000-000000000482";

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          yield* startOctantServer({
            hostname: "127.0.0.1",
            port: 0,
            desktopBridgeSecret: "desktop-secret",
            serve: (options) => {
              routeHandler = options.fetch;
              return { url: new URL("http://127.0.0.1:13773"), stop: () => undefined };
            },
          });

          const registered = yield* Effect.promise(() =>
            Promise.resolve(
              routeHandler?.(
                new Request("http://127.0.0.1:13773/api/desktop/window-authorities", {
                  method: "POST",
                  headers: { "x-octant-desktop-secret": "desktop-secret" },
                  body: JSON.stringify({ windowId, capability }),
                }),
              ),
            ),
          );
          expect(registered?.status).toBe(204);

          const response = yield* Effect.promise(() =>
            Promise.resolve(
              routeHandler?.(
                new Request("http://127.0.0.1:13773/api/provider-usage-limits", {
                  headers: { "x-octant-window-capability": capability },
                }),
              ),
            ),
          );
          expect(response?.status).toBe(200);
          const body = yield* Effect.promise(() => Promise.resolve(response?.json()));
          expect(body).toMatchObject({ version: 1, entries: [] });
        }),
      ).pipe(Effect.provide(makePersistenceLive({ dataDirectory: directory }))),
    );
  });

  it("registers authenticated Code routes while preserving the larger Chat outer ceiling", async () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-server-code-routes-"));
    directories.push(directory);
    let routeHandler: ((request: Request) => Response | Promise<Response>) | undefined;
    const bootstrap = vi.fn(async () =>
      decodeCheckoutThreadBootstrap({
        settings: {
          defaultExecutionPolicy: "approval-gated",
          defaultPermissionPersistence: "current-session",
          version: 0,
          updatedAt: "2026-07-20T23:00:00.000Z",
        },
        threads: [],
        checkouts: [],
        activity: [],
      }),
    );

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          yield* startOctantServer({
            hostname: "127.0.0.1",
            port: 0,
            desktopBridgeSecret: "desktop-secret",
            checkoutThreadService: {
              bootstrap,
              navigation: vi.fn(async () => ({ threads: [], activity: [], runtime: [] })),
              settings: vi.fn(),
              read: vi.fn(),
              execute: vi.fn(),
              subscribe: vi.fn(async function* () {}),
              readContent: vi.fn(),
              saveFile: vi.fn(),
              openFile: vi.fn(),
            },
            serve: (options) => {
              routeHandler = options.fetch;
              expect(options.maxRequestBodySize).toBe(MAX_FOLDERLESS_ATTACHMENT_BYTES);
              expect(MAX_FOLDERLESS_ATTACHMENT_BYTES).toBeGreaterThan(MAX_CODE_FILE_BODY_SIZE);
              expect(MAX_CODE_FILE_BODY_SIZE).toBeGreaterThan(MAX_JSON_REQUEST_BODY_SIZE);
              return { url: new URL("http://127.0.0.1:13773"), stop: () => undefined };
            },
          });

          const capability = "A".repeat(43);
          const windowId = "00000000-0000-4000-8000-000000001201";
          yield* Effect.promise(() =>
            Promise.resolve(
              routeHandler?.(
                new Request("http://127.0.0.1:13773/api/desktop/window-authorities", {
                  method: "POST",
                  headers: { "x-octant-desktop-secret": "desktop-secret" },
                  body: JSON.stringify({ windowId, capability }),
                }),
              ),
            ),
          );
          const response = yield* Effect.promise(() =>
            Promise.resolve(
              routeHandler?.(
                new Request("http://127.0.0.1:13773/api/code/bootstrap", {
                  headers: { "x-octant-window-capability": capability },
                }),
              ),
            ).then(assertResponse),
          );

          expect(response.status).toBe(200);
          expect(bootstrap).toHaveBeenCalledWith(windowId);
        }),
      ).pipe(Effect.provide(makePersistenceLive({ dataDirectory: directory }))),
    );
  });

  it("wires the server-owned Code operation runtime into commands, replay, and shutdown", async () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-server-code-operations-"));
    directories.push(directory);
    let routeHandler: ((request: Request) => Response | Promise<Response>) | undefined;
    const operationId = "00000000-0000-4000-8000-000000001211";
    const threadId = "00000000-0000-4000-8000-000000001212";
    const checkoutId = "00000000-0000-4000-8000-000000001213";
    const result = decodeCodeOperationResult({
      kind: "operation-failed",
      operationId,
      failure: { category: "unavailable", message: "Injected operation runtime." },
    });
    const runtime = {
      prepareApproval: vi.fn(async () => undefined),
      confirmApproval: vi.fn(async () => undefined),
      validateAppleApproval: vi.fn(async () => false),
      validateAndroidApproval: vi.fn(async () => false),
      revokeApprovals: vi.fn(),
      execute: vi.fn(async () => result),
      inspectTerminal: vi.fn(),
      watchTerminal: vi.fn(),
      revokeTerminalStreams: vi.fn(),
      subscribe: vi.fn(async () => []),
      conversation: vi.fn(async (_windowId, threadId, _afterCursor, _limit) => ({
        version: 3 as const,
        threadId,
        turns: [],
        nextCursor: 0,
        hasMore: false,
      })),
      conversationWindow: vi.fn(async (_windowId, threadId) => ({
        status: "ok" as const,
        window: {
          version: 1 as const,
          threadId,
          turns: [],
          hasEarlier: false,
          hasLater: false,
        },
      })),
      turnSteps: vi.fn(async () => ({ status: "not-found" as const })),
      readEvidence: vi.fn(),
      readEvidenceBatch: vi.fn(async (_windowId, input) => ({
        threadId: input.threadId,
        items: [],
      })),
      readRepositoryTestStatus: vi.fn(async (_windowId, threadId, checkoutId) => ({
        kind: "code-repository-test-status" as const,
        threadId,
        checkoutId,
      })),
      forkPoint: vi.fn(async () => ({
        status: "refused" as const,
        reason: "unavailable" as const,
      })),
      checkoutCapture: vi.fn(async () => ({
        status: "refused" as const,
        reason: "unavailable" as const,
      })),
      close: vi.fn(async () => undefined),
    };

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          yield* startOctantServer({
            hostname: "127.0.0.1",
            port: 0,
            desktopBridgeSecret: "desktop-secret",
            codeOperationRuntime: runtime,
            serve: (options) => {
              routeHandler = options.fetch;
              return { url: new URL("http://127.0.0.1:13773"), stop: () => undefined };
            },
          });
          const capability = "A".repeat(43);
          const windowId = "00000000-0000-4000-8000-000000001214";
          yield* Effect.promise(() =>
            Promise.resolve(
              routeHandler?.(
                new Request("http://127.0.0.1:13773/api/desktop/window-authorities", {
                  method: "POST",
                  headers: { "x-octant-desktop-secret": "desktop-secret" },
                  body: JSON.stringify({ windowId, capability }),
                }),
              ),
            ),
          );
          const command = {
            kind: "observe-git",
            operationId,
            threadId,
            checkoutId,
            gitOperationId: "00000000-0000-4000-8000-000000001215",
            maxDiffBytes: 1024,
          };
          const response = yield* Effect.promise(() =>
            Promise.resolve(
              routeHandler?.(
                new Request("http://127.0.0.1:13773/api/code/commands", {
                  method: "POST",
                  headers: {
                    "content-type": "application/json",
                    "x-octant-window-capability": capability,
                  },
                  body: JSON.stringify(command),
                }),
              ),
            ).then(assertResponse),
          );
          expect(response.status).toBe(200);
          expect(yield* Effect.promise(() => response.json())).toEqual(result);
          // The HTTP route speaks for the person at the window, and names
          // that person as the one whose change is journaled.
          expect(runtime.execute).toHaveBeenCalledWith(windowId, command, {
            initiator: "user",
            actor: expect.objectContaining({ kind: "local-user" }),
          });

          const replay = yield* Effect.promise(() =>
            Promise.resolve(
              routeHandler?.(
                new Request(
                  `http://127.0.0.1:13773/api/code/threads/${threadId}/operations/${operationId}/events?afterCursor=0`,
                  { headers: { "x-octant-window-capability": capability } },
                ),
              ),
            ).then(assertResponse),
          );
          expect(replay.status).toBe(200);
          // The request's signal ends the read's wait for the next frame.
          expect(runtime.subscribe).toHaveBeenCalledWith(
            windowId,
            threadId,
            operationId,
            0,
            100,
            expect.any(AbortSignal),
          );

          const evidenceBatch = yield* Effect.promise(() =>
            Promise.resolve(
              routeHandler?.(
                new Request("http://127.0.0.1:13773/api/code/evidence/batch", {
                  method: "POST",
                  headers: {
                    "content-type": "application/json",
                    "x-octant-window-capability": capability,
                  },
                  body: JSON.stringify({ threadId, items: [] }),
                }),
              ),
            ).then(assertResponse),
          );
          expect(evidenceBatch.status).toBe(200);
          expect(runtime.readEvidenceBatch).toHaveBeenCalledWith(
            windowId,
            { threadId, items: [] },
            expect.any(Function),
          );
        }),
      ).pipe(Effect.provide(makePersistenceLive({ dataDirectory: directory }))),
    );
    expect(runtime.close).toHaveBeenCalledOnce();
  });

  it("derives existing-worktree file roots from current Project and repository authority", async () => {
    const projectId = "00000000-0000-4000-8000-000000001301";
    const revisionId = "00000000-0000-4000-8000-000000001302";
    const repositoryId = `repo_${"a".repeat(64)}` as `repo_${string}`;
    const root = "/private/authorized-project";
    const checkoutId = deriveExistingWorktreeCheckoutId({
      projectId,
      bindingRevisionId: revisionId,
      repositoryId,
      canonicalRoot: root,
    });
    const observed = {
      status: "available" as const,
      repositoryId,
      repositoryRoot: root,
      commonDirectory: "/private/git",
      objectDirectory: "/private/git/objects",
      checkout: {
        status: "present" as const,
        canonicalPath: root,
        reportedPath: root,
        head: "b".repeat(40),
        detached: true,
      },
      worktrees: [],
    };
    const observe = vi
      .fn()
      .mockResolvedValueOnce(observed)
      .mockResolvedValueOnce({
        ...observed,
        checkout: { ...observed.checkout, locked: "in use" },
      });
    const authority = createExistingWorktreeCodeFileRootAuthority({
      projects: {
        bootstrap: vi.fn(
          async () =>
            ({
              active: [{ id: projectId, type: "code", binding: { canonicalRoot: root } }],
              archived: [],
              availability: [],
              memory: [],
            }) as never,
        ),
      },
      readProject: vi.fn(
        () =>
          ({
            id: projectId,
            type: "code",
            lifecycle: "active",
            binding: { canonicalRoot: root },
            bindingHistory: [{ revisionId, currentBinding: { canonicalRoot: root } }],
          }) as never,
      ),
      repository: { observe },
      statIdentity: vi.fn(async () => ({ device: "7", inode: "8" })),
    });
    const thread = {
      id: "00000000-0000-4000-8000-000000001303",
      projectId,
      bindingRevisionId: revisionId,
      repositoryId,
    } as never;
    const checkout = {
      id: checkoutId,
      kind: "existing-worktree",
      repositoryId,
      availability: "available",
      head: { kind: "detached", oid: "b".repeat(40) },
    } as never;

    await expect(
      authority.resolve(
        "00000000-0000-4000-8000-000000001305" as never,
        thread,
        checkout,
        "src/file.ts" as never,
      ),
    ).resolves.toMatchObject({
      rootPath: root,
      rootIdentity: { device: "7", inode: "8" },
    });

    await expect(
      authority.resolve(
        "00000000-0000-4000-8000-000000001305" as never,
        thread,
        {
          id: "00000000-0000-4000-8000-000000001399",
          kind: "existing-worktree",
          repositoryId,
          availability: "available",
          head: { kind: "detached", oid: "b".repeat(40) },
        } as never,
        "src/file.ts" as never,
      ),
    ).resolves.toBeUndefined();

    await expect(
      authority.resolve(
        "00000000-0000-4000-8000-000000001305" as never,
        thread,
        checkout,
        "src/file.ts" as never,
      ),
    ).resolves.toBeUndefined();

    await expect(
      authority.resolve(
        "00000000-0000-4000-8000-000000001305" as never,
        thread,
        {
          id: "00000000-0000-4000-8000-000000001304",
          kind: "managed-worktree",
          repositoryId,
          availability: "available",
        } as never,
        "src/file.ts" as never,
      ),
    ).resolves.toBeUndefined();
    expect(observe).toHaveBeenCalledTimes(2);
  });

  it("stops an abandoned root probe: its Git read is aborted and nothing starts after a filesystem read", async () => {
    const projectId = "00000000-0000-4000-8000-000000001501";
    const revisionId = "00000000-0000-4000-8000-000000001502";
    const repositoryId = `repo_${"d".repeat(64)}` as `repo_${string}`;
    const root = "/private/authorized-project";
    const checkoutId = deriveExistingWorktreeCheckoutId({
      projectId,
      bindingRevisionId: revisionId,
      repositoryId,
      canonicalRoot: root,
    });
    let observeSignal: AbortSignal | undefined;
    // A Git read that ends only when its signal is aborted, as a killed child does.
    const observe = vi.fn(
      (_root: string, signal: AbortSignal) =>
        new Promise<never>((_resolve, reject) => {
          observeSignal = signal;
          signal.addEventListener("abort", () => reject(signal.reason));
        }),
    );
    const stat = Promise.withResolvers<{ readonly device: string; readonly inode: string }>();
    const options = {
      projects: {
        bootstrap: async () =>
          ({
            active: [{ id: projectId, type: "code", binding: { canonicalRoot: root } }],
            archived: [],
            availability: [],
            memory: [],
          }) as never,
      },
      readProject: () =>
        ({
          id: projectId,
          type: "code",
          lifecycle: "active",
          binding: { canonicalRoot: root },
          bindingHistory: [{ revisionId, currentBinding: { canonicalRoot: root } }],
        }) as never,
      repository: { observe },
    };
    const thread = {
      id: "00000000-0000-4000-8000-000000001503",
      projectId,
      bindingRevisionId: revisionId,
      repositoryId,
    } as never;
    const windowId = "00000000-0000-4000-8000-000000001505" as never;
    const existing = {
      id: checkoutId,
      kind: "existing-worktree",
      repositoryId,
      availability: "available",
      head: { kind: "detached", oid: "b".repeat(40) },
    } as never;

    const boardProbe = new AbortController();
    const bootstrap = vi.fn(options.projects.bootstrap);
    const validatedCodeRoot = vi.fn(async () => root);
    const board = createExistingWorktreeCodeFileRootAuthority({
      ...options,
      projects: { bootstrap, validatedCodeRoot },
      statIdentity: async () => ({ device: "7", inode: "8" }),
    });
    const boardResolving = board.resolveForBoard(
      windowId,
      { ...(thread as object), checkoutId } as never,
      existing,
      "src/file.ts" as never,
      boardProbe.signal,
    );
    await vi.waitFor(() => expect(observeSignal).toBe(boardProbe.signal));
    expect(validatedCodeRoot).toHaveBeenCalledExactlyOnceWith(projectId, boardProbe.signal);
    expect(bootstrap).not.toHaveBeenCalled();
    boardProbe.abort();
    await expect(boardResolving).resolves.toBeUndefined();
    observe.mockClear();

    const gitProbe = new AbortController();
    const resolving = createExistingWorktreeCodeFileRootAuthority({
      ...options,
      statIdentity: async () => ({ device: "7", inode: "8" }),
    }).resolve(windowId, thread, existing, "src/file.ts" as never, gitProbe.signal);
    await vi.waitFor(() => expect(observeSignal).toBe(gitProbe.signal));
    gitProbe.abort();
    expect(observeSignal?.aborted).toBe(true);
    await expect(resolving).resolves.toBeUndefined();

    observe.mockClear();
    const statProbe = new AbortController();
    const plain = plainFolderCheckoutIdentity({
      projectId: projectId as never,
      bindingRevisionId: revisionId as never,
      canonicalRoot: root,
    });
    const plainResolving = createExistingWorktreeCodeFileRootAuthority({
      ...options,
      statIdentity: () => stat.promise,
    }).resolve(
      windowId,
      { ...(thread as object), repositoryId: plain.repositoryId } as never,
      {
        id: plain.checkoutId,
        kind: "plain-folder",
        repositoryId: plain.repositoryId,
        availability: "available",
      } as never,
      "src/file.ts" as never,
      statProbe.signal,
    );
    statProbe.abort();
    stat.resolve({ device: "7", inode: "8" });
    await expect(plainResolving).resolves.toBeUndefined();
  });

  it("keeps a branch checkout's file root after new commits but not after a branch switch", async () => {
    const projectId = "00000000-0000-4000-8000-000000001401" as never;
    const revisionId = "00000000-0000-4000-8000-000000001402" as never;
    const repositoryId = `repo_${"c".repeat(64)}` as `repo_${string}`;
    const root = "/private/authorized-project";
    const checkoutId = deriveExistingWorktreeCheckoutId({
      projectId,
      bindingRevisionId: revisionId,
      repositoryId,
      canonicalRoot: root,
    });
    const observation = (head: string, branch: string) => ({
      status: "available" as const,
      repositoryId,
      repositoryRoot: root,
      commonDirectory: "/private/git",
      objectDirectory: "/private/git/objects",
      checkout: {
        status: "present" as const,
        canonicalPath: root,
        reportedPath: root,
        head,
        detached: false,
        branch: `refs/heads/${branch}`,
      },
      worktrees: [],
    });
    const observe = vi
      .fn()
      // A commit landed: same branch, new HEAD.
      .mockResolvedValueOnce(observation("d".repeat(40), "main"))
      // The user switched branches under us.
      .mockResolvedValueOnce(observation("d".repeat(40), "feature/other"));
    const authority = createExistingWorktreeCodeFileRootAuthority({
      projects: {
        bootstrap: vi.fn(
          async () =>
            ({
              active: [{ id: projectId, type: "code", binding: { canonicalRoot: root } }],
              archived: [],
              availability: [],
              memory: [],
            }) as never,
        ),
      },
      readProject: vi.fn(
        () =>
          ({
            id: projectId,
            type: "code",
            lifecycle: "active",
            binding: { canonicalRoot: root },
            bindingHistory: [{ revisionId, currentBinding: { canonicalRoot: root } }],
          }) as never,
      ),
      repository: { observe },
      statIdentity: vi.fn(async () => ({ device: "7", inode: "8" })),
    });
    const thread = {
      id: "00000000-0000-4000-8000-000000001403",
      projectId,
      bindingRevisionId: revisionId,
      repositoryId,
    } as never;
    const checkout = {
      id: checkoutId,
      kind: "existing-worktree",
      repositoryId,
      availability: "available",
      head: { kind: "branch", name: "main", oid: "b".repeat(40) },
    } as never;
    const windowId = "00000000-0000-4000-8000-000000001405" as never;

    await expect(
      authority.resolve(windowId, thread, checkout, "src/file.ts" as never),
    ).resolves.toMatchObject({ rootPath: root });
    await expect(
      authority.resolve(windowId, thread, checkout, "src/file.ts" as never),
    ).resolves.toBeUndefined();
  });

  it("derives managed-worktree file roots only from an exact ready ownership receipt", async () => {
    const projectId = "00000000-0000-4000-8000-000000001321";
    const revisionId = "00000000-0000-4000-8000-000000001322";
    const threadId = "00000000-0000-4000-8000-000000001323";
    const checkoutId = "00000000-0000-4000-8000-000000001324";
    const receiptId = "00000000-0000-4000-8000-000000001325";
    const repositoryId = `repo_${"e".repeat(64)}` as `repo_${string}`;
    const repositoryRoot = "/private/authorized-project";
    const worktreeRoot = "/private/managed-worktrees/issue-487";
    const head = "f".repeat(40);
    const receipt = {
      version: 1 as const,
      receiptId,
      repositoryId,
      threadId,
      checkoutId,
      canonicalRepositoryPath: repositoryRoot,
      canonicalWorktreePath: worktreeRoot,
      branchIntent: "feature/issue-487",
      refIntent: "refs/heads/development",
      expectedHead: head,
      state: "ready" as const,
      createdAt: "2026-07-31T22:00:00.000Z",
      updatedAt: "2026-07-31T22:00:00.000Z",
    };
    const observation = {
      status: "available" as const,
      repositoryId,
      repositoryRoot,
      commonDirectory: "/private/git",
      objectDirectory: "/private/git/objects",
      checkout: {
        status: "present" as const,
        canonicalPath: repositoryRoot,
        reportedPath: repositoryRoot,
        head,
        branch: "refs/heads/development",
        detached: false,
      },
      worktrees: [
        {
          status: "present" as const,
          canonicalPath: worktreeRoot,
          reportedPath: worktreeRoot,
          head,
          branch: "refs/heads/feature/issue-487",
          detached: false,
        },
      ],
    };
    const load = vi
      .fn()
      .mockResolvedValueOnce(receipt)
      .mockResolvedValueOnce({
        ...receipt,
        state: "cleanup-pending" as const,
      });
    const authority = createExistingWorktreeCodeFileRootAuthority({
      projects: {
        bootstrap: vi.fn(
          async () =>
            ({
              active: [{ id: projectId, type: "code", binding: { canonicalRoot: repositoryRoot } }],
              archived: [],
              availability: [],
              memory: [],
            }) as never,
        ),
      },
      readProject: vi.fn(
        () =>
          ({
            id: projectId,
            type: "code",
            lifecycle: "active",
            binding: { canonicalRoot: repositoryRoot },
            bindingHistory: [{ revisionId, currentBinding: { canonicalRoot: repositoryRoot } }],
          }) as never,
      ),
      repository: { observe: vi.fn(async () => observation) },
      managedReceipts: { load },
      statIdentity: vi.fn(async () => ({ device: "9", inode: "10" })),
    });
    const thread = {
      id: threadId,
      projectId,
      bindingRevisionId: revisionId,
      repositoryId,
    } as never;
    const checkout = {
      id: checkoutId,
      kind: "managed-worktree",
      repositoryId,
      availability: "available",
      ownershipReceiptId: receiptId,
      head: { kind: "branch", name: "feature/issue-487", oid: head },
    } as never;

    await expect(
      authority.resolve(
        "00000000-0000-4000-8000-000000001326" as never,
        thread,
        checkout,
        "src/file.ts" as never,
      ),
    ).resolves.toMatchObject({
      rootPath: worktreeRoot,
      rootIdentity: { device: "9", inode: "10" },
    });
    await expect(
      authority.resolve(
        "00000000-0000-4000-8000-000000001326" as never,
        thread,
        checkout,
        "src/file.ts" as never,
      ),
    ).resolves.toBeUndefined();
  });

  it("gives a thread no checkout root, so no turn can start, while its worktree is being cleaned up, is cleaned up, or is being restored", async () => {
    const projectId = "00000000-0000-4000-8000-000000001421";
    const revisionId = "00000000-0000-4000-8000-000000001422";
    const threadId = "00000000-0000-4000-8000-000000001423";
    const checkoutId = "00000000-0000-4000-8000-000000001424";
    const receiptId = "00000000-0000-4000-8000-000000001425";
    const repositoryId = `repo_${"e".repeat(64)}` as `repo_${string}`;
    const repositoryRoot = "/private/authorized-project";
    const worktreeRoot = "/private/managed-worktrees/issue-488";
    const head = "f".repeat(40);
    const receipt = {
      version: 1 as const,
      receiptId,
      repositoryId,
      threadId,
      checkoutId,
      canonicalRepositoryPath: repositoryRoot,
      canonicalWorktreePath: worktreeRoot,
      branchIntent: "feature/issue-488",
      refIntent: "refs/heads/development",
      expectedHead: head,
      state: "ready" as const,
      createdAt: "2026-07-31T22:00:00.000Z",
      updatedAt: "2026-07-31T22:00:00.000Z",
    };
    const present = (path: string, branch: string) => ({
      status: "present" as const,
      canonicalPath: path,
      reportedPath: path,
      head,
      branch,
      detached: false,
    });
    const observation = {
      status: "available" as const,
      repositoryId,
      repositoryRoot,
      commonDirectory: "/private/git",
      objectDirectory: "/private/git/objects",
      checkout: present(repositoryRoot, "refs/heads/development"),
      worktrees: [present(worktreeRoot, "refs/heads/feature/issue-488")],
    };
    let state: "ready" | "cleanup-pending" | "reclaimed" | "restoring" = "ready";
    const authority = createExistingWorktreeCodeFileRootAuthority({
      projects: {
        bootstrap: vi.fn(
          async () =>
            ({
              active: [{ id: projectId, type: "code", binding: { canonicalRoot: repositoryRoot } }],
              archived: [],
              availability: [],
              memory: [],
            }) as never,
        ),
      },
      readProject: vi.fn(
        () =>
          ({
            id: projectId,
            type: "code",
            lifecycle: "active",
            binding: { canonicalRoot: repositoryRoot },
            bindingHistory: [{ revisionId, currentBinding: { canonicalRoot: repositoryRoot } }],
          }) as never,
      ),
      repository: { observe: vi.fn(async () => observation) },
      managedReceipts: { load: vi.fn(async () => ({ ...receipt, state })) },
      statIdentity: vi.fn(async () => ({ device: "9", inode: "10" })),
    });
    const thread = {
      id: threadId,
      projectId,
      bindingRevisionId: revisionId,
      repositoryId,
    } as never;
    const checkout = {
      id: checkoutId,
      kind: "managed-worktree",
      repositoryId,
      availability: "available",
      ownershipReceiptId: receiptId,
      head: { kind: "branch", name: "feature/issue-488", oid: head },
    } as never;
    const resolve = () =>
      authority.resolve(
        "00000000-0000-4000-8000-000000001426" as never,
        thread,
        checkout,
        "src/file.ts" as never,
      );

    await expect(resolve()).resolves.toMatchObject({ rootPath: worktreeRoot });
    for (const blocked of ["cleanup-pending", "reclaimed", "restoring"] as const) {
      state = blocked;
      await expect(resolve(), blocked).resolves.toBeUndefined();
    }
    // Only a restore that verified the checkout makes the folder usable again.
    state = "ready";
    await expect(resolve()).resolves.toMatchObject({ rootPath: worktreeRoot });
  });

  it("prepares only the authenticated Project's current unlocked checkout", async () => {
    const projectId = "00000000-0000-4000-8000-000000001311";
    const revisionId = "00000000-0000-4000-8000-000000001312";
    const root = "/private/current-code-project";
    const repositoryId = `repo_${"c".repeat(64)}` as `repo_${string}`;
    const observation = {
      status: "available" as const,
      repositoryId,
      repositoryRoot: root,
      commonDirectory: "/private/git",
      objectDirectory: "/private/git/objects",
      checkout: {
        status: "present" as const,
        canonicalPath: root,
        reportedPath: root,
        head: "d".repeat(40),
        branch: "refs/heads/development",
        detached: false,
      },
      worktrees: [],
    };
    const observe = vi
      .fn()
      .mockResolvedValueOnce(observation)
      .mockResolvedValueOnce({
        ...observation,
        checkout: { ...observation.checkout, locked: "in use" },
      });
    const checkoutAuthority = createExistingWorktreeCodeCheckoutObservation({
      projects: {
        bootstrap: vi.fn(
          async () =>
            ({
              active: [{ id: projectId, type: "code", binding: { canonicalRoot: root } }],
              archived: [],
              availability: [],
              memory: [],
            }) as never,
        ),
      },
      readProject: vi.fn(
        () =>
          ({
            id: projectId,
            type: "code",
            lifecycle: "active",
            binding: { canonicalRoot: root },
            bindingHistory: [{ revisionId, currentBinding: { canonicalRoot: root } }],
          }) as never,
      ),
      repository: { observe },
      clock: () => "2026-07-21T17:00:00.000Z",
    });

    const prepared = await checkoutAuthority.observe(
      "00000000-0000-4000-8000-000000001315" as never,
      projectId as never,
    );
    expect(prepared).toMatchObject({
      bindingRevisionId: revisionId,
      checkout: {
        kind: "existing-worktree",
        repositoryId,
        head: { kind: "branch", name: "development", oid: "d".repeat(40) },
      },
    });
    expect(JSON.stringify(prepared)).not.toContain(root);

    await expect(
      checkoutAuthority.observe(
        "00000000-0000-4000-8000-000000001315" as never,
        projectId as never,
      ),
    ).rejects.toThrow(/unavailable/i);
  });

  it("names why a Code checkout could not be observed instead of always prescribing git init", async () => {
    // Every one of these used to reach the composer as "this folder has no Git
    // checkout, run git init in it", which is true of exactly one of them.
    const projectId = "00000000-0000-4000-8000-000000001321";
    const revisionId = "00000000-0000-4000-8000-000000001322";
    const root = "/private/some-code-project";
    const authorityFor = (observed: unknown) =>
      createExistingWorktreeCodeCheckoutObservation({
        projects: {
          bootstrap: vi.fn(
            async () =>
              ({
                active: [{ id: projectId, type: "code", binding: { canonicalRoot: root } }],
                archived: [],
                availability: [],
                memory: [],
              }) as never,
          ),
        },
        readProject: vi.fn(
          () =>
            ({
              id: projectId,
              type: "code",
              lifecycle: "active",
              binding: { canonicalRoot: root },
              bindingHistory: [{ revisionId, currentBinding: { canonicalRoot: root } }],
            }) as never,
        ),
        repository: { observe: vi.fn(async () => observed as never) },
        clock: () => "2026-07-21T17:00:00.000Z",
      });
    const observing = (observed: unknown) =>
      authorityFor(observed).observe(
        "00000000-0000-4000-8000-000000001325" as never,
        projectId as never,
      );

    await expect(observing({ status: "unavailable", reason: "not-repository" })).rejects.toThrow(
      /not a Git repository.*git init/i,
    );
    await expect(
      observing({ status: "unavailable", reason: "root-missing-or-moved" }),
    ).rejects.toThrow(/missing or has moved/i);
    await expect(observing({ status: "ineligible", reason: "bare" })).rejects.toThrow(/bare/i);
    await expect(observing({ status: "ineligible", reason: "submodule" })).rejects.toThrow(
      /submodule/i,
    );
    await expect(observing({ status: "failed" })).rejects.toThrow(/could not be inspected/i);
    await expect(
      observing({
        status: "failed",
        git: { command: "worktree list --porcelain -z", stderr: "error: unknown switch `z'" },
      }),
    ).rejects.toThrow(/Git 2\.36 or newer/);
    await expect(
      observing({
        status: "failed",
        git: { command: "--version", stderr: "", version: "2.34.1" },
      }),
    ).rejects.toThrow(/Git 2\.34\.1 found; Octant needs Git 2\.36 or newer/);

    // Only the genuinely repository-less folder is told to run git init.
    for (const observed of [
      { status: "unavailable", reason: "root-missing-or-moved" },
      { status: "ineligible", reason: "bare" },
      { status: "ineligible", reason: "submodule" },
      { status: "failed" },
    ]) {
      await expect(observing(observed)).rejects.not.toThrow(/git init/i);
    }
  });

  it("starts a checkout thread on the plain folder when Git is not required, and files resolve to it", async () => {
    const projectId = "00000000-0000-4000-8000-000000001331";
    const revisionId = "00000000-0000-4000-8000-000000001332";
    const root = "/private/plain-folder-project";
    const project = {
      projects: {
        bootstrap: vi.fn(
          async () =>
            ({
              active: [{ id: projectId, type: "code", binding: { canonicalRoot: root } }],
              archived: [],
              availability: [],
              memory: [],
            }) as never,
        ),
      },
      readProject: vi.fn(
        () =>
          ({
            id: projectId,
            type: "code",
            lifecycle: "active",
            binding: { canonicalRoot: root },
            bindingHistory: [{ revisionId, currentBinding: { canonicalRoot: root } }],
          }) as never,
      ),
    };
    const notRepository = { status: "unavailable" as const, reason: "not-repository" as const };
    let requireGit = false;
    const checkouts = createExistingWorktreeCodeCheckoutObservation({
      ...project,
      repository: { observe: vi.fn(async () => notRepository as never) },
      clock: () => "2026-07-21T17:00:00.000Z",
      requireGitRepository: () => requireGit,
    });

    const prepared = await checkouts.observe(
      "00000000-0000-4000-8000-000000001335" as never,
      projectId as never,
    );
    const expected = plainFolderCheckoutIdentity({
      projectId,
      bindingRevisionId: revisionId,
      canonicalRoot: root,
    });
    expect(prepared).toMatchObject({
      bindingRevisionId: revisionId,
      checkout: {
        id: expected.checkoutId,
        repositoryId: expected.repositoryId,
        kind: "plain-folder",
        availability: "available",
        head: { kind: "none" },
      },
    });
    // No object id is ever invented for a folder without a repository.
    expect(JSON.stringify(prepared)).not.toMatch(/"oid"/);

    // Turning the requirement back on restores the refusal with the git init advice.
    requireGit = true;
    await expect(
      checkouts.observe("00000000-0000-4000-8000-000000001335" as never, projectId as never),
    ).rejects.toThrow(/git init/i);

    const observe = vi.fn();
    const roots = createExistingWorktreeCodeFileRootAuthority({
      ...project,
      repository: { observe },
      statIdentity: vi.fn(async () => ({ device: "3", inode: "4" })),
    });
    const thread = {
      id: "00000000-0000-4000-8000-000000001333",
      projectId,
      bindingRevisionId: revisionId,
      repositoryId: expected.repositoryId,
    } as never;
    await expect(
      roots.resolve(
        "00000000-0000-4000-8000-000000001335" as never,
        thread,
        prepared.checkout,
        "notes.md" as never,
      ),
    ).resolves.toMatchObject({ rootPath: root, rootIdentity: { device: "3", inode: "4" } });
    // The folder is the checkout; nothing asks Git about it.
    expect(observe).not.toHaveBeenCalled();
    // A plain-folder checkout journaled for another folder does not reach this one.
    await expect(
      roots.resolve(
        "00000000-0000-4000-8000-000000001335" as never,
        thread,
        { ...prepared.checkout, id: "00000000-0000-4000-8000-000000001399" } as never,
        "notes.md" as never,
      ),
    ).resolves.toBeUndefined();
  });

  it("owns and closes a configured Code file helper transport", async () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-server-code-helper-"));
    directories.push(directory);
    const close = vi.fn(async () => undefined);
    const createCodeFileHelperTransport = vi.fn(() => ({
      write: vi.fn(),
      onData: vi.fn(() => () => undefined),
      onExit: vi.fn(() => () => undefined),
      close,
    }));

    await Effect.runPromise(
      Effect.scoped(
        startOctantServer({
          hostname: "127.0.0.1",
          port: 0,
          codeFileHelperPath: "/Applications/Octant/helper",
          createCodeFileHelperTransport,
          serve: () => ({ url: new URL("http://127.0.0.1:13773"), stop: () => undefined }),
        }),
      ).pipe(Effect.provide(makePersistenceLive({ dataDirectory: directory }))),
    );

    expect(createCodeFileHelperTransport).toHaveBeenCalledWith("/Applications/Octant/helper");
    expect(close).toHaveBeenCalledOnce();
  });

  it("refuses non-loopback binding before calling the server runtime", async () => {
    let serveCalls = 0;
    const exit = await Effect.runPromiseExit(
      Effect.scoped(
        startOctantServer({
          hostname: "0.0.0.0",
          port: 0,
          acquirePersistence: Effect.die("persistence must not be acquired for remote binding"),
          serve: (options) => {
            serveCalls += 1;
            return Bun.serve(options as unknown as Parameters<typeof Bun.serve>[0]);
          },
        }),
      ),
    );

    expect(exit._tag).toBe("Failure");
    expect(serveCalls).toBe(0);
  });

  it("keeps loopback serving when the optional private listener is not TLS-ready", async () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-server-private-listener-"));
    directories.push(directory);
    let localServeCalls = 0;

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const server = yield* startOctantServer({
            hostname: "127.0.0.1",
            port: 0,
            remoteListener: {
              config: {
                hostname: "192.168.1.20",
                port: 9443,
                origin: "https://192.168.1.20:9443",
                tls: { cert: "not-a-certificate", key: "not-a-key" },
              },
              services: (() => {
                const remoteConnection = openSqlite(join(directory, "remote.sqlite3"));
                applyMigrations(remoteConnection, MIGRATIONS, () => new Date().toISOString());
                const remoteRuntime = createPhase1RuntimeRegistries();
                const remoteJournal = new Journal({
                  connection: remoteConnection,
                  registry: remoteRuntime.events,
                  projections: remoteRuntime.projections,
                  clock: () => new Date().toISOString(),
                });
                return {
                  connection: remoteConnection,
                  journal: remoteJournal,
                  hostId: decodeStableHostId("11111111-1111-4111-8111-111111111111"),
                  displayName: "This Mac",
                  serverBuildVersion: "0.1.0",
                  signing: {
                    hostKeyFingerprint: "a".repeat(64),
                    hostPublicKey: "test-host-public-key",
                    signHostPayload: () => "signature",
                  },
                  webAssets: () => Promise.resolve(new Response("web", { status: 200 })),
                };
              })(),
            },
            serve: () => {
              localServeCalls += 1;
              return { url: new URL("http://127.0.0.1:13773"), stop: () => undefined };
            },
          });

          expect(localServeCalls).toBe(1);
          expect(server.remoteListener).toBeUndefined();
          expect(server.remoteListenerError).toBe("invalid-tls");
        }),
      ).pipe(Effect.provide(makePersistenceLive({ dataDirectory: directory }))),
    );
  });

  it("composes a private listener lifecycle controller for the packaged server without an injected remote listener", async () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-server-private-listener-packaged-"));
    directories.push(directory);
    let routeHandler: ((request: Request) => Response | Promise<Response>) | undefined;

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          yield* startOctantServer({
            hostname: "127.0.0.1",
            port: 0,
            desktopBridgeSecret: "desktop-secret",
            // No interface of the machine running the test joins the status.
            listenerNetworkInterfaces: () => ({}),
            serve: (serveOptions) => {
              routeHandler = serveOptions.fetch;
              return { url: new URL("http://127.0.0.1:13773"), stop: () => undefined };
            },
          });
          const capability = "A".repeat(43);
          const windowId = "00000000-0000-4000-8000-000000000661";
          yield* Effect.promise(() =>
            Promise.resolve(
              routeHandler?.(
                new Request("http://127.0.0.1:13773/api/desktop/window-authorities", {
                  method: "POST",
                  headers: { "x-octant-desktop-secret": "desktop-secret" },
                  body: JSON.stringify({ windowId, capability }),
                }),
              ),
            ),
          );
          const response = yield* Effect.promise(() =>
            Promise.resolve(
              routeHandler?.(
                new Request("http://127.0.0.1:13773/api/desktop/private-listener/status", {
                  headers: {
                    "x-octant-desktop-secret": "desktop-secret",
                    "x-octant-window-capability": capability,
                  },
                }),
              ),
            ).then(assertResponse),
          );
          // The packaged server composes the controller from its own graph, so
          // the loopback administration route projects an authoritative disabled
          // status instead of the 503 an undefined controller would return.
          expect(response.status).toBe(200);
          const body = yield* Effect.promise(() => response.json());
          expect(body).toEqual({
            status: {
              enabled: false,
              state: "disabled",
              hostname: null,
              port: null,
              origin: null,
              exposureClass: null,
              certificateFingerprint: null,
              certificateReady: false,
              certificateSource: null,
              tlsPin: null,
            },
          });
        }),
      ).pipe(Effect.provide(makePersistenceLive({ dataDirectory: directory }))),
    );
  });

  it("brings back the listener enabled from local administration after a restart, until it is disabled", async () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-server-private-listener-remembered-"));
    directories.push(directory);
    const capability = "A".repeat(43);
    const local = (path: string, init: RequestInit = {}) =>
      new Request(`http://127.0.0.1:13773${path}`, {
        ...init,
        headers: {
          "x-octant-desktop-secret": "desktop-secret",
          "x-octant-window-capability": capability,
          ...init.headers,
        },
      });

    // One server lifetime against the same data directory: start, register a
    // local window, run `act`, then stop through the scope like a restart.
    const lifetime = (
      act: (
        handle: (request: Request) => Promise<Response>,
        remoteListenerBound: boolean,
      ) => Promise<void>,
    ) =>
      Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            let routeHandler: ((request: Request) => Response | Promise<Response>) | undefined;
            const server = yield* startOctantServer({
              hostname: "127.0.0.1",
              port: 0,
              desktopBridgeSecret: "desktop-secret",
              remoteServe: () => ({
                url: new URL("https://192.168.1.20:9443"),
                stop: async () => undefined,
              }),
              serve: (serveOptions) => {
                routeHandler = serveOptions.fetch;
                return { url: new URL("http://127.0.0.1:13773"), stop: () => undefined };
              },
            });
            const handle = (request: Request) =>
              Promise.resolve(routeHandler?.(request)).then(assertResponse);
            yield* Effect.promise(() =>
              handle(
                new Request("http://127.0.0.1:13773/api/desktop/window-authorities", {
                  method: "POST",
                  headers: { "x-octant-desktop-secret": "desktop-secret" },
                  body: JSON.stringify({
                    windowId: "00000000-0000-4000-8000-000000000662",
                    capability,
                  }),
                }),
              ),
            );
            yield* Effect.promise(() => act(handle, server.remoteListener !== undefined));
            // Stop while the provided persistence is still open; it is released
            // when this generator ends, before the scope's own server release.
            yield* Effect.promise(() => Promise.resolve(server.stop()));
          }),
        ).pipe(Effect.provide(makePersistenceLive({ dataDirectory: directory }))),
      );
    const statusOf = async (handle: (request: Request) => Promise<Response>) =>
      (
        (await (await handle(local("/api/desktop/private-listener/status"))).json()) as {
          status: { state: string };
        }
      ).status.state;

    await lifetime(async (handle, bound) => {
      expect(bound).toBe(false);
      const enabled = await handle(
        local("/api/desktop/private-listener/enable", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            hostname: "192.168.1.20",
            port: 9443,
            origin: "https://192.168.1.20:9443",
            certificatePem: PRIVATE_LISTENER_TEST_CERT,
            privateKeyPem: PRIVATE_LISTENER_TEST_KEY,
          }),
        }),
      );
      expect(enabled.status).toBe(200);
    });
    await lifetime(async (handle, bound) => {
      expect(bound).toBe(true);
      expect(await statusOf(handle)).toBe("ready");
      const disabled = await handle(
        local("/api/desktop/private-listener/disable", { method: "POST" }),
      );
      expect(disabled.status).toBe(200);
    });
    await lifetime(async (handle, bound) => {
      expect(bound).toBe(false);
      expect(await statusOf(handle)).toBe("disabled");
    });
  });

  it("serves its own listener certificate with a pin that survives a restart and never reveals the key", async () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-server-private-listener-self-made-"));
    directories.push(directory);
    const capability = "A".repeat(43);
    const local = (path: string, init: RequestInit = {}) =>
      new Request(`http://127.0.0.1:13773${path}`, {
        ...init,
        headers: {
          "x-octant-desktop-secret": "desktop-secret",
          "x-octant-window-capability": capability,
          ...init.headers,
        },
      });
    const servedCertificates: string[] = [];
    const responses: string[] = [];
    const diagnostics: string[] = [];
    const logged: string[] = [];
    const capture =
      (target: { write: (...args: never[]) => boolean }) =>
      (chunk: unknown, ...rest: unknown[]) => {
        logged.push(String(chunk));
        return (target.write as (...args: unknown[]) => boolean)(chunk, ...rest);
      };
    const spies = [
      vi.spyOn(process.stdout, "write").mockImplementation(capture(process.stdout) as never),
      vi.spyOn(process.stderr, "write").mockImplementation(capture(process.stderr) as never),
      ...(["log", "info", "warn", "error", "debug"] as const).map((method) =>
        vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
          logged.push(args.map(String).join(" "));
        }),
      ),
    ];

    const lifetime = (act: (handle: (request: Request) => Promise<Response>) => Promise<void>) =>
      Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            let routeHandler: ((request: Request) => Response | Promise<Response>) | undefined;
            const server = yield* startOctantServer({
              hostname: "127.0.0.1",
              port: 0,
              desktopBridgeSecret: "desktop-secret",
              // This computer has the one address the test enables, whatever the real one has.
              listenerNetworkInterfaces: () => ({
                tailscale0: [
                  {
                    address: "100.64.0.7",
                    netmask: "255.255.255.255",
                    family: "IPv4",
                    mac: "00:00:00:00:00:00",
                    internal: false,
                    cidr: "100.64.0.7/32",
                  },
                ],
              }),
              remoteServe: (serveOptions) => {
                servedCertificates.push(String(serveOptions.tls?.cert));
                return { url: new URL("https://100.64.0.7:8443"), stop: async () => undefined };
              },
              serve: (serveOptions) => {
                routeHandler = serveOptions.fetch;
                return { url: new URL("http://127.0.0.1:13773"), stop: () => undefined };
              },
            });
            const handle = async (request: Request) => {
              const response = await Promise.resolve(routeHandler?.(request)).then(assertResponse);
              responses.push(await response.clone().text());
              return response;
            };
            yield* Effect.promise(() =>
              handle(
                new Request("http://127.0.0.1:13773/api/desktop/window-authorities", {
                  method: "POST",
                  headers: { "x-octant-desktop-secret": "desktop-secret" },
                  body: JSON.stringify({
                    windowId: "00000000-0000-4000-8000-000000000663",
                    capability,
                  }),
                }),
              ),
            );
            yield* Effect.promise(() => act(handle));
            diagnostics.push(JSON.stringify(server.diagnostics?.()));
            yield* Effect.promise(() => Promise.resolve(server.stop()));
          }),
        ).pipe(Effect.provide(makePersistenceLive({ dataDirectory: directory }))),
      );
    const pinOf = async (response: Response) =>
      ((await response.json()) as { status: { tlsPin: string | null } }).status;

    let firstPin: string | null = null;
    try {
      await lifetime(async (handle) => {
        const enabled = await handle(
          local("/api/desktop/private-listener/enable", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              hostname: "100.64.0.7",
              port: 8443,
              origin: "https://100.64.0.7:8443",
            }),
          }),
        );
        expect(enabled.status).toBe(200);
        const status = await pinOf(enabled);
        expect(status).toMatchObject({ state: "ready", certificateSource: "self-made" });
        firstPin = status.tlsPin;
        expect(firstPin).toMatch(/^sha256-[A-Za-z0-9_-]{43}$/);
      });
      await lifetime(async (handle) => {
        const status = await pinOf(await handle(local("/api/desktop/private-listener/status")));
        expect(status).toMatchObject({ state: "ready", certificateSource: "self-made" });
        expect(status.tlsPin).toBe(firstPin);
      });
    } finally {
      for (const spy of spies) spy.mockRestore();
    }

    // The listener served the certificate the pin names, in both lifetimes.
    expect(servedCertificates).toHaveLength(2);
    expect(servedCertificates[1]).toBe(servedCertificates[0]);
    expect(listenerTlsPin(servedCertificates[0] ?? "")).toBe(firstPin);

    // The key leaves no trace in any response, log line, diagnostics read, or
    // any other file under the data directory, the journal and setting included.
    const keyPath = join(directory, "remote", "private-listener-tls-key.pem");
    const keyPem = readFileSync(keyPath, "utf8");
    const key = createPrivateKey(keyPem);
    const keyDer = key.export({ format: "der", type: "pkcs8" });
    const scalar = Buffer.from(String(key.export({ format: "jwk" }).d), "base64url");
    // A 27-byte run of the scalar, aligned so its base64 is the same wherever
    // the key's DER is base64-encoded (a PEM's whitespace removed).
    const scalarAt = keyDer.indexOf(scalar);
    expect(scalarAt).toBeGreaterThan(0);
    const aligned = Math.ceil(scalarAt / 3) * 3;
    const traces = [
      keyDer.subarray(aligned, aligned + 27).toString("base64"),
      scalar.toString("base64url"),
      scalar.toString("base64"),
      scalar.toString("hex"),
    ];
    for (const text of [...responses, ...diagnostics, ...logged]) {
      expect(text).not.toContain("PRIVATE KEY");
      for (const trace of traces) expect(text.replace(/\s+/g, "")).not.toContain(trace);
    }
    const files = (readdirSync(directory, { recursive: true }) as string[])
      .map((entry) => join(directory, entry))
      .filter((path) => path !== keyPath && statSync(path).isFile());
    expect(files.some((path) => path.endsWith("octant.sqlite3"))).toBe(true);
    for (const path of files) {
      const bytes = readFileSync(path);
      expect(bytes.includes(keyDer)).toBe(false);
      expect(bytes.includes(scalar)).toBe(false);
      const text = bytes.toString("latin1").replace(/\s+/g, "");
      for (const trace of traces) expect(text).not.toContain(trace);
    }
  });

  it("F3: propagates remote stop failure while still attempting local stop", async () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-server-remote-stop-fail-"));
    directories.push(directory);
    let localStopCalled = false;
    let localServeCalls = 0;
    let explicitStopError: unknown;

    // The scoped block starts the server. We call server.stop() inside the
    // scope to verify the error is propagated. The scope's release action
    // will also call server.stop() (which retries — the remote serve always
    // rejects here), so we catch the overall Effect.runPromise rejection.
    try {
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const server = yield* startOctantServer({
              hostname: "127.0.0.1",
              port: 0,
              remoteListener: {
                config: {
                  hostname: "192.168.1.20",
                  port: 9443,
                  origin: "https://192.168.1.20:9443",
                  tls: { cert: PRIVATE_LISTENER_TEST_CERT, key: PRIVATE_LISTENER_TEST_KEY },
                },
                services: (() => {
                  const remoteConnection = openSqlite(join(directory, "remote.sqlite3"));
                  applyMigrations(remoteConnection, MIGRATIONS, () => new Date().toISOString());
                  const remoteRuntime = createPhase1RuntimeRegistries();
                  const remoteJournal = new Journal({
                    connection: remoteConnection,
                    registry: remoteRuntime.events,
                    projections: remoteRuntime.projections,
                    clock: () => new Date().toISOString(),
                  });
                  return {
                    connection: remoteConnection,
                    journal: remoteJournal,
                    hostId: decodeStableHostId("11111111-1111-4111-8111-111111111111"),
                    displayName: "This Mac",
                    serverBuildVersion: "0.1.0",
                    signing: {
                      hostKeyFingerprint: "a".repeat(64),
                      hostPublicKey: "test-host-public-key",
                      signHostPayload: () => "signature",
                    },
                    webAssets: () => Promise.resolve(new Response("web", { status: 200 })),
                  };
                })(),
              },
              remoteServe: () => ({
                url: new URL("https://192.168.1.20:9443"),
                stop: async () => {
                  throw Object.assign(new Error("remote unbind failed"), {
                    code: "shutdown-failed",
                  });
                },
              }),
              serve: () => {
                localServeCalls += 1;
                return {
                  url: new URL("http://127.0.0.1:13773"),
                  stop: () => {
                    localStopCalled = true;
                  },
                };
              },
            });

            expect(server.remoteListener).toBeDefined();
            expect(server.remoteListenerError).toBeUndefined();

            // Call stop() explicitly — must propagate the remote failure.
            // We catch the rejection inside the promise so the Effect
            // succeeds with either "ok" or the error object.
            explicitStopError = yield* Effect.promise(() =>
              Promise.resolve(server.stop()).then(
                () => "ok" as const,
                (error) => error as unknown,
              ),
            );
            expect(localStopCalled).toBe(true);
          }),
        ).pipe(Effect.provide(makePersistenceLive({ dataDirectory: directory }))),
      );
    } catch {
      // Scope release also calls server.stop() which retries and fails again.
    }

    // F3: the explicit stop propagated the remote failure, and local stop
    // was still attempted.
    expect(explicitStopError).not.toBe("ok");
    expect(explicitStopError).toBeDefined();
    expect(localStopCalled).toBe(true);
  });

  it("R4: attempts remote stop even when local stop throws synchronously", async () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-server-sync-local-throw-"));
    directories.push(directory);
    let remoteStopCalled = false;

    try {
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const server = yield* startOctantServer({
              hostname: "127.0.0.1",
              port: 0,
              remoteListener: {
                config: {
                  hostname: "192.168.1.20",
                  port: 9443,
                  origin: "https://192.168.1.20:9443",
                  tls: { cert: PRIVATE_LISTENER_TEST_CERT, key: PRIVATE_LISTENER_TEST_KEY },
                },
                services: (() => {
                  const remoteConnection = openSqlite(join(directory, "remote.sqlite3"));
                  applyMigrations(remoteConnection, MIGRATIONS, () => new Date().toISOString());
                  const remoteRuntime = createPhase1RuntimeRegistries();
                  const remoteJournal = new Journal({
                    connection: remoteConnection,
                    registry: remoteRuntime.events,
                    projections: remoteRuntime.projections,
                    clock: () => new Date().toISOString(),
                  });
                  return {
                    connection: remoteConnection,
                    journal: remoteJournal,
                    hostId: decodeStableHostId("11111111-1111-4111-8111-111111111111"),
                    displayName: "This Mac",
                    serverBuildVersion: "0.1.0",
                    signing: {
                      hostKeyFingerprint: "a".repeat(64),
                      hostPublicKey: "test-host-public-key",
                      signHostPayload: () => "signature",
                    },
                    webAssets: () => Promise.resolve(new Response("web", { status: 200 })),
                  };
                })(),
              },
              remoteServe: () => ({
                url: new URL("https://192.168.1.20:9443"),
                stop: async () => {
                  remoteStopCalled = true;
                },
              }),
              serve: () => ({
                url: new URL("http://127.0.0.1:13773"),
                // Synchronous throw — must not prevent remote stop
                stop: () => {
                  throw new Error("local stop threw synchronously");
                },
              }),
            });

            expect(server.remoteListener).toBeDefined();

            // Call stop() explicitly — local stop throws synchronously,
            // but remote stop must still be attempted.
            const stopResult = yield* Effect.promise(() =>
              Promise.resolve(server.stop()).then(
                () => "ok" as const,
                (error) => error as unknown,
              ),
            );
            // The local stop error must be propagated
            expect(stopResult).not.toBe("ok");
            // The remote stop must have been called despite the local throw
            expect(remoteStopCalled).toBe(true);
          }),
        ).pipe(Effect.provide(makePersistenceLive({ dataDirectory: directory }))),
      );
    } catch {
      // Scope release may also fail — that's expected
    }

    // Verify outside the scope too
    expect(remoteStopCalled).toBe(true);
  });

  it("reports unconfirmed preview cleanup while still stopping HTTP and provider runtimes", async () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-server-preview-shutdown-"));
    directories.push(directory);
    const runtime = new ProviderRuntimeRegistry();
    const closeRuntimes = vi.spyOn(runtime, "closeAll");
    const closePreview = ServerPreviewTunnels.prototype.close;
    const unconfirmedPreview = vi
      .spyOn(ServerPreviewTunnels.prototype, "close")
      .mockImplementation(async function (this: ServerPreviewTunnels) {
        await closePreview.call(this);
        return { status: "unsettled" };
      });
    const stopHttp = vi.fn();
    try {
      const exit = await Effect.runPromiseExit(
        Effect.scoped(
          startOctantServer({
            hostname: "127.0.0.1",
            port: 0,
            providerRuntimeRegistry: runtime,
            serve: () => ({ url: new URL("http://127.0.0.1:13773"), stop: stopHttp }),
          }).pipe(Effect.provide(makePersistenceLive({ dataDirectory: directory }))),
        ),
      );
      expect(exit._tag).toBe("Failure");
      if (exit._tag === "Failure") {
        expect(Cause.pretty(exit.cause)).toContain(
          "Server Project preview cleanup could not be confirmed.",
        );
      }
      expect(stopHttp).toHaveBeenCalledWith(true);
      expect(closeRuntimes).toHaveBeenCalledOnce();
    } finally {
      unconfirmedPreview.mockRestore();
      closeRuntimes.mockRestore();
    }
  });

  it("stops HTTP acceptance before closing runtimes during an acquisition race", async () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-server-"));
    directories.push(directory);
    const runtime = new ProviderRuntimeRegistry();
    const events: Array<string> = [];
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          yield* runtime.acquireRuntime("80000000-0000-4000-8000-000000000099" as never, {
            idleMs: 30_000,
            start: async () => ({
              value: "runtime",
              close: async () => {
                events.push("runtime-close");
              },
            }),
          });
          yield* startOctantServer({
            hostname: "127.0.0.1",
            port: 0,
            providerRuntimeRegistry: runtime,
            serve: () => ({
              url: new URL("http://127.0.0.1:13773"),
              stop: (closeActiveConnections) => {
                expect(closeActiveConnections).toBe(true);
                events.push("http-stop");
              },
            }),
          });
        }),
      ).pipe(Effect.provide(makePersistenceLive({ dataDirectory: directory }))),
    );
    expect(events).toEqual(["http-stop", "runtime-close"]);
  });

  it("releases active Git observations after stopping HTTP acceptance", async () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-server-"));
    directories.push(directory);
    const events: Array<string> = [];
    const gitEnvironmentPort = {
      observe: vi.fn(),
      close: vi.fn(async () => {
        events.push("git-close");
      }),
    };

    await Effect.runPromise(
      Effect.scoped(
        startOctantServer({
          hostname: "127.0.0.1",
          port: 0,
          gitEnvironmentPort,
          serve: () => ({
            url: new URL("http://127.0.0.1:13773"),
            stop: () => {
              events.push("http-stop");
            },
          }),
        }),
      ).pipe(Effect.provide(makePersistenceLive({ dataDirectory: directory }))),
    );

    expect(gitEnvironmentPort.close).toHaveBeenCalledOnce();
    expect(events).toEqual(["http-stop", "git-close"]);
  });

  it("does not wait for active HTTP shutdown before aborting Git observations", async () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-server-"));
    directories.push(directory);
    let finishHttpStop!: () => void;
    const stop = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finishHttpStop = resolve;
        }),
    );
    const close = vi.fn(async () => undefined);
    let listening = false;

    const completion = Effect.runPromise(
      Effect.scoped(
        startOctantServer({
          hostname: "127.0.0.1",
          port: 0,
          gitEnvironmentPort: { observe: vi.fn(), close },
          serve: () => {
            listening = true;
            return { url: new URL("http://127.0.0.1:13773"), stop };
          },
        }),
      ).pipe(Effect.provide(makePersistenceLive({ dataDirectory: directory }))),
    );
    await vi.waitFor(() => expect(listening).toBe(true), { timeout: 10_000 });
    await vi.waitFor(() => expect(stop).toHaveBeenCalledWith(true));
    const closeCallsBeforeHttpSettled = close.mock.calls.length;
    finishHttpStop();
    await completion;

    expect(closeCallsBeforeHttpSettled).toBe(1);
  });

  it("attempts both shutdown paths when either cleanup rejects", async () => {
    for (const failing of ["http", "runtime"] as const) {
      const directory = mkdtempSync(join(tmpdir(), "octant-server-"));
      directories.push(directory);
      const runtime = new ProviderRuntimeRegistry();
      const closeAll = vi.spyOn(runtime, "closeAll").mockImplementation(async () => {
        if (failing === "runtime") throw new Error("runtime cleanup failed");
      });
      const stop = vi.fn(async () => {
        if (failing === "http") throw new Error("HTTP stop failed");
      });
      const exit = await Effect.runPromiseExit(
        Effect.scoped(
          startOctantServer({
            hostname: "127.0.0.1",
            port: 0,
            providerRuntimeRegistry: runtime,
            serve: () => ({ url: new URL("http://127.0.0.1:13773"), stop }),
          }),
        ).pipe(Effect.provide(makePersistenceLive({ dataDirectory: directory }))),
      );
      expect(exit._tag).toBe("Failure");
      expect(stop).toHaveBeenCalledWith(true);
      expect(closeAll).toHaveBeenCalledOnce();
    }
  });

  it("closes the process-lifetime Claude resume identity store on shutdown", async () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-server-"));
    directories.push(directory);
    const store = new ClaudeResumeIdentityStore();
    const close = vi.spyOn(store, "close");

    await Effect.runPromise(
      Effect.scoped(
        startOctantServer({
          hostname: "127.0.0.1",
          port: 0,
          claudeResumeIdentityStore: store,
          serve: () => ({
            url: new URL("http://127.0.0.1:13773"),
            stop: () => undefined,
          }),
        }),
      ).pipe(Effect.provide(makePersistenceLive({ dataDirectory: directory }))),
    );

    expect(close).toHaveBeenCalledOnce();
    await expect(
      store.lookup(
        {
          providerInstanceId: "80000000-0000-4000-8000-000000000499" as never,
          sdkSessionId: "closed",
        },
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ name: "ClaudeResumeIdentityStoreClosed" });
  });

  it("wires process-private binding routes and keeps them unavailable without a secret", async () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-server-"));
    directories.push(directory);
    let routeHandler: ((request: Request) => Response | Promise<Response>) | undefined;

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          yield* startOctantServer({
            hostname: "127.0.0.1",
            port: 0,
            serve: (options) => {
              routeHandler = options.fetch;
              return { url: new URL("http://127.0.0.1:13773"), stop: () => undefined };
            },
          });
          const response = yield* Effect.promise(() =>
            Promise.resolve(
              routeHandler?.(
                new Request("http://127.0.0.1:13773/api/desktop/window-authorities", {
                  method: "POST",
                  body: "{}",
                }),
              ),
            ).then(assertResponse),
          );
          expect(response.status).toBe(503);
        }),
      ).pipe(Effect.provide(makePersistenceLive({ dataDirectory: directory }))),
    );
  });

  it("registers the authenticated Context RPC boundary", async () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-server-"));
    directories.push(directory);
    let routeHandler: ((request: Request) => Response | Promise<Response>) | undefined;

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          yield* startOctantServer({
            hostname: "127.0.0.1",
            port: 0,
            desktopBridgeSecret: "desktop-secret",
            serve: (options) => {
              routeHandler = options.fetch;
              return { url: new URL("http://127.0.0.1:13773"), stop: () => undefined };
            },
          });
          const capability = "A".repeat(43);
          const windowId = "00000000-0000-4000-8000-000000000470";
          yield* Effect.promise(() =>
            Promise.resolve(
              routeHandler?.(
                new Request("http://127.0.0.1:13773/api/desktop/window-authorities", {
                  method: "POST",
                  headers: { "x-octant-desktop-secret": "desktop-secret" },
                  body: JSON.stringify({ windowId, capability }),
                }),
              ),
            ),
          );
          const response = yield* Effect.promise(() =>
            Promise.resolve(
              routeHandler?.(
                new Request("http://127.0.0.1:13773/api/context/inspect", {
                  method: "POST",
                  headers: {
                    "content-type": "application/json",
                    "x-octant-window-capability": capability,
                  },
                  body: JSON.stringify({
                    subject: {
                      aggregateType: "project",
                      aggregateId: "00000000-0000-4000-8000-000000000471",
                    },
                  }),
                }),
              ),
            ).then(assertResponse),
          );
          // The boundary is registered and authenticated, and it asks the
          // host's own Project rule: this host holds no such Project, so the
          // window is refused in the words any unreadable subject gets.
          expect(response.status).toBe(403);
          const body = yield* Effect.promise(() => response.json());
          expect(body).toEqual({
            category: "unauthorized",
            message: "Context subject is not available to this window.",
          });
        }),
      ).pipe(Effect.provide(makePersistenceLive({ dataDirectory: directory }))),
    );
  });

  it("inspects a memory Project's context only from a window whose Chat context is that Project", async () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-server-"));
    directories.push(directory);
    let routeHandler: ((request: Request) => Response | Promise<Response>) | undefined;
    const capability = "A".repeat(43);
    const rendererIdentity = `${"C".repeat(42)}A`;
    const windowId = "00000000-0000-4000-8000-000000000472";
    const projectId = "00000000-0000-4000-8000-000000000473";
    const headers = {
      "content-type": "application/json",
      "x-octant-window-capability": capability,
      "x-octant-renderer-identity": rendererIdentity,
    };
    const post = (path: string, body?: unknown) =>
      Promise.resolve(
        routeHandler?.(
          new Request(`http://127.0.0.1:13773${path}`, {
            method: "POST",
            headers,
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          }),
        ),
      ).then(assertResponse);
    const inspectProject = () =>
      post("/api/context/inspect", {
        subject: { aggregateType: "project", aggregateId: projectId },
      });

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          yield* startOctantServer({
            hostname: "127.0.0.1",
            port: 0,
            desktopBridgeSecret: "desktop-secret",
            serve: (options) => {
              routeHandler = options.fetch;
              return { url: new URL("http://127.0.0.1:13773"), stop: () => undefined };
            },
          });
          const registered = yield* Effect.promise(() =>
            Promise.resolve(
              routeHandler?.(
                new Request("http://127.0.0.1:13773/api/desktop/window-authorities", {
                  method: "POST",
                  headers: { "x-octant-desktop-secret": "desktop-secret" },
                  body: JSON.stringify({ windowId, capability, rendererIdentity }),
                }),
              ),
            ),
          );
          expect(registered?.status).toBe(204);
          const created = yield* Effect.promise(() =>
            post("/api/projects/commands", {
              kind: "create-chat-project",
              projectId,
              expectedVersion: 0,
              name: "Research",
              hostId: "local",
            }),
          );
          expect(created.status).toBe(200);

          // The Project exists, but this window's Chat context is elsewhere.
          const beforeOpening = yield* Effect.promise(inspectProject);
          expect(beforeOpening.status).toBe(403);
          expect(yield* Effect.promise(() => beforeOpening.json())).toEqual({
            category: "unauthorized",
            message: "Context subject is not available to this window.",
          });

          const bootstrap = yield* Effect.promise(() => post("/api/shell/bootstrap"));
          expect(bootstrap.status).toBe(200);
          const opened = yield* Effect.promise(() =>
            post("/api/shell/commands", {
              kind: "apply-workspace-operation",
              windowId,
              expectedVersion: 0,
              operation: {
                kind: "switch-project-surface",
                mode: "chat",
                surface: {
                  kind: "project",
                  id: "00000000-0000-4000-8000-000000000474",
                  projectId,
                  mode: "chat",
                  title: "Research",
                },
              },
            }),
          );
          expect(opened.status).toBe(200);

          // Nothing has planned the Project's own subject, which is an empty
          // answer rather than a failed service.
          const afterOpening = yield* Effect.promise(inspectProject);
          expect(afterOpening.status).toBe(200);
          expect(yield* Effect.promise(() => afterOpening.json())).toEqual({
            kind: "not-planned",
            subject: { aggregateType: "project", aggregateId: projectId },
          });
        }),
      ).pipe(Effect.provide(makePersistenceLive({ dataDirectory: directory }))),
    );
  });

  it("registers the local-only route that clears a thread's outside-content mark", async () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-server-"));
    directories.push(directory);
    let routeHandler: ((request: Request) => Response | Promise<Response>) | undefined;
    const capability = "A".repeat(43);
    const threadId = "00000000-0000-4000-8000-000000000481";
    const post = (body: unknown, windowCapability: string) =>
      Promise.resolve(
        routeHandler?.(
          new Request("http://127.0.0.1:13773/api/thread-external-content", {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-octant-window-capability": windowCapability,
            },
            body: JSON.stringify(body),
          }),
        ),
      ).then(assertResponse);

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          yield* startOctantServer({
            hostname: "127.0.0.1",
            port: 0,
            desktopBridgeSecret: "desktop-secret",
            serve: (options) => {
              routeHandler = options.fetch;
              return { url: new URL("http://127.0.0.1:13773"), stop: () => undefined };
            },
          });
          yield* Effect.promise(() =>
            Promise.resolve(
              routeHandler?.(
                new Request("http://127.0.0.1:13773/api/desktop/window-authorities", {
                  method: "POST",
                  headers: { "x-octant-desktop-secret": "desktop-secret" },
                  body: JSON.stringify({
                    windowId: "00000000-0000-4000-8000-000000000480",
                    capability,
                  }),
                }),
              ),
            ),
          );
          const clear = { kind: "clear", mode: "chat", threadId, expectedVersion: 0 };

          const unauthenticated = yield* Effect.promise(() => post(clear, "B".repeat(43)));
          expect(unauthenticated.status).toBe(401);

          // The thread's own mode is asked through the composed message queue
          // read: no such thread exists, so there is nothing to show or clear.
          const read = yield* Effect.promise(() =>
            post({ kind: "read", mode: "chat", threadId }, capability),
          );
          expect(read.status).toBe(404);
          const cleared = yield* Effect.promise(() => post(clear, capability));
          expect(cleared.status).toBe(200);
          expect(yield* Effect.promise(() => cleared.json())).toEqual({
            kind: "refused",
            reason: "thread-unavailable",
          });
        }),
      ).pipe(Effect.provide(makePersistenceLive({ dataDirectory: directory }))),
    );
  });

  it("wires Claude runtime ports into authenticated provider routes", async () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-server-"));
    directories.push(directory);
    let routeHandler: ((request: Request) => Response | Promise<Response>) | undefined;
    const probeVersion = vi.fn(() =>
      Effect.fail({ category: "unavailable" as const, message: "Claude process selected." }),
    );
    const resumeStore = new ClaudeResumeIdentityStore();

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          yield* startOctantServer({
            hostname: "127.0.0.1",
            port: 0,
            desktopBridgeSecret: "desktop-secret",
            claudeProcess: {
              probeVersion,
              forget: () => undefined,
            } as unknown as ClaudeProcessPort,
            claudeSdk: {} as ClaudeAgentSdkPort,
            claudeResumeIdentityStore: resumeStore,
            isProjectConfinedPath: () => false,
            serve: (options) => {
              routeHandler = options.fetch;
              return { url: new URL("http://127.0.0.1:13773"), stop: () => undefined };
            },
          });
          const capability = "A".repeat(43);
          const windowId = "00000000-0000-4000-8000-000000000461";
          yield* Effect.promise(() =>
            Promise.resolve(
              routeHandler?.(
                new Request("http://127.0.0.1:13773/api/desktop/window-authorities", {
                  method: "POST",
                  headers: { "x-octant-desktop-secret": "desktop-secret" },
                  body: JSON.stringify({ windowId, capability }),
                }),
              ),
            ),
          );
          const instanceId = "00000000-0000-4000-8000-000000000462";
          const create = yield* Effect.promise(() =>
            Promise.resolve(
              routeHandler?.(
                new Request("http://127.0.0.1:13773/api/providers/commands", {
                  method: "POST",
                  headers: {
                    "content-type": "application/json",
                    "x-octant-window-capability": capability,
                  },
                  body: JSON.stringify({
                    kind: "create-claude-provider",
                    instanceId,
                    expectedVersion: 0,
                    displayName: "Claude local",
                    configuration: {
                      kind: "claude-agent-sdk",
                      binaryPath: "/missing/claude",
                      authentication: "subscription",
                    },
                  }),
                }),
              ),
            ).then(assertResponse),
          );
          expect(create.status).toBe(200);
          const probe = yield* Effect.promise(() =>
            Promise.resolve(
              routeHandler?.(
                new Request(`http://127.0.0.1:13773/api/providers/${instanceId}/probe`, {
                  method: "POST",
                  headers: { "x-octant-window-capability": capability },
                }),
              ),
            ).then(assertResponse),
          );
          expect(probe.status).toBe(503);
          yield* Effect.promise(() =>
            resumeStore.put(
              {
                providerInstanceId: instanceId as never,
                octantSessionId: "00000000-0000-4000-8000-000000000463" as never,
                sdkSessionId: "sdk-session",
                projectRoot: "/tmp/project",
                modelId: "claude-sonnet" as never,
                authentication: "subscription",
              },
              new AbortController().signal,
            ),
          );
          const remove = yield* Effect.promise(() =>
            Promise.resolve(
              routeHandler?.(
                new Request("http://127.0.0.1:13773/api/providers/commands", {
                  method: "POST",
                  headers: {
                    "content-type": "application/json",
                    "x-octant-window-capability": capability,
                  },
                  body: JSON.stringify({
                    kind: "remove-provider",
                    instanceId,
                    expectedVersion: 1,
                  }),
                }),
              ),
            ).then(assertResponse),
          );
          expect(remove.status).toBe(200);
          yield* Effect.promise(async () => {
            await expect(
              resumeStore.lookup(
                { providerInstanceId: instanceId as never, sdkSessionId: "sdk-session" },
                new AbortController().signal,
              ),
            ).resolves.toBeUndefined();
          });
        }),
      ).pipe(Effect.provide(makePersistenceLive({ dataDirectory: directory }))),
    );
    expect(probeVersion).toHaveBeenCalledOnce();
  });

  it("wires the authenticated Project API through the shared window authority", async () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-server-"));
    directories.push(directory);
    let routeHandler: ((request: Request) => Response | Promise<Response>) | undefined;
    const codexStart = vi.fn(() =>
      Effect.fail({ category: "unavailable" as const, message: "Codex process selected." }),
    );
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          yield* startOctantServer({
            hostname: "127.0.0.1",
            port: 0,
            desktopBridgeSecret: "desktop-secret",
            codexProcess: { start: codexStart },
            serve: (options) => {
              routeHandler = options.fetch;
              return { url: new URL("http://127.0.0.1:13773"), stop: () => undefined };
            },
          });
          const capability = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
          const windowId = "00000000-0000-4000-8000-000000000451";
          const register = yield* Effect.promise(() =>
            Promise.resolve(
              routeHandler?.(
                new Request("http://127.0.0.1:13773/api/desktop/window-authorities", {
                  method: "POST",
                  headers: { "x-octant-desktop-secret": "desktop-secret" },
                  body: JSON.stringify({ windowId, capability }),
                }),
              ),
            ).then(assertResponse),
          );
          expect(register.status).toBe(204);
          const bootstrap = yield* Effect.promise(() =>
            Promise.resolve(
              routeHandler?.(
                new Request("http://127.0.0.1:13773/api/projects/bootstrap", {
                  headers: { "x-octant-window-capability": capability },
                }),
              ),
            ).then(assertResponse),
          );
          expect(bootstrap.status).toBe(200);
          expect(yield* Effect.promise(() => bootstrap.json())).toEqual({
            active: [],
            archived: [],
            availability: [],
            memory: [],
          });
          const providers = yield* Effect.promise(() =>
            Promise.resolve(
              routeHandler?.(
                new Request("http://127.0.0.1:13773/api/providers/bootstrap", {
                  headers: { "x-octant-window-capability": capability },
                }),
              ),
            ).then(assertResponse),
          );
          expect(providers.status).toBe(200);
          expect(yield* Effect.promise(() => providers.json())).toEqual({
            instances: [],
            defaults: { permissionPersistence: "current-session", version: 0 },
            observedStates: [],
          });
          const codexId = "00000000-0000-4000-8000-000000000453";
          const createCodex = yield* Effect.promise(() =>
            Promise.resolve(
              routeHandler?.(
                new Request("http://127.0.0.1:13773/api/providers/commands", {
                  method: "POST",
                  headers: {
                    "content-type": "application/json",
                    "x-octant-window-capability": capability,
                  },
                  body: JSON.stringify({
                    kind: "create-codex-provider",
                    instanceId: codexId,
                    expectedVersion: 0,
                    displayName: "Codex local",
                    binaryPath: "/missing/codex",
                  }),
                }),
              ),
            ).then(assertResponse),
          );
          expect(createCodex.status).toBe(200);
          expect(yield* Effect.promise(() => createCodex.json())).toMatchObject({
            kind: "provider-created",
            instance: {
              driverKind: "codex",
              configuration: { kind: "codex-cli", binaryPath: "/missing/codex" },
            },
          });
          const probeCodex = yield* Effect.promise(() =>
            Promise.resolve(
              routeHandler?.(
                new Request(`http://127.0.0.1:13773/api/providers/${codexId}/probe`, {
                  method: "POST",
                  headers: { "x-octant-window-capability": capability },
                }),
              ),
            ).then(assertResponse),
          );
          expect(probeCodex.status).toBe(503);
          // The driver's typed refusal reaches the route as itself; the generic
          // service line is only for a failure that never carried a category.
          expect(yield* Effect.promise(() => probeCodex.json())).toEqual({
            category: "unavailable",
            message: "Codex process selected.",
          });
          expect(codexStart).toHaveBeenCalledOnce();
          const created = yield* Effect.promise(() =>
            Promise.resolve(
              routeHandler?.(
                new Request("http://127.0.0.1:13773/api/projects/commands", {
                  method: "POST",
                  headers: {
                    "content-type": "application/json",
                    "x-octant-window-capability": capability,
                  },
                  body: JSON.stringify({
                    kind: "create-chat-project",
                    projectId: "00000000-0000-4000-8000-000000000452",
                    expectedVersion: 0,
                    name: "Research",
                    hostId: "local",
                  }),
                }),
              ),
            ).then(assertResponse),
          );
          expect(created.status).toBe(200);
          expect(yield* Effect.promise(() => created.json())).toMatchObject({
            kind: "chat-project-created",
            project: { name: "Research", type: "chat", version: 1 },
          });
        }),
      ).pipe(Effect.provide(makePersistenceLive({ dataDirectory: directory }))),
    );
  });

  it("does not bind a healthy server for an incompatible store", async () => {
    let serveCalls = 0;

    const exit = await Effect.runPromiseExit(
      Effect.scoped(
        startOctantServer({
          hostname: "127.0.0.1",
          port: 0,
          acquirePersistence: Effect.fail(
            new PersistenceStartupFailed({
              category: "migration-incompatible",
              message: "Octant cannot use this database migration state.",
            }),
          ),
          serve: (options) => {
            serveCalls += 1;
            return Bun.serve(options as unknown as Parameters<typeof Bun.serve>[0]);
          },
        }),
      ),
    );

    expect(exit._tag).toBe("Failure");
    expect(serveCalls).toBe(0);
  });

  it("offers folder and checkout threads to the cross-mode thread-mention picker", async () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-server-thread-mentions-"));
    directories.push(directory);
    let routeHandler: ((request: Request) => Response | Promise<Response>) | undefined;
    const now = "2026-08-15T09:00:00.000Z";
    const checkoutThread = decodeThreadWithCheckout({
      id: "00000000-0000-4000-8000-000000001501",
      projectId: "00000000-0000-4000-8000-000000001502",
      bindingRevisionId: "00000000-0000-4000-8000-000000001503",
      repositoryId: `repo_${"b".repeat(64)}`,
      checkoutId: "00000000-0000-4000-8000-000000001504",
      title: "Code mention target",
      lifecycle: "active",
      providerInstanceId: "00000000-0000-4000-8000-000000001505",
      modelId: "model-a",
      executionPolicy: "approval-gated",
      permissionPersistence: "current-session",
      deliveryTarget: {
        branchIntent: "feature/mentions",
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
    const folderThreadBootstrap = vi
      .spyOn(FolderThreadService.prototype, "bootstrap")
      .mockResolvedValue(
        decodeFolderThreadBootstrap({
          threads: [
            {
              id: "00000000-0000-4000-8000-000000001511",
              projectId: "00000000-0000-4000-8000-000000001512",
              title: "Work mention target",
              lifecycle: "active",
              providerInstanceId: "00000000-0000-4000-8000-000000001513",
              modelId: "model-a",
              version: 1,
              createdAt: now,
              updatedAt: now,
            },
          ],
        }),
      );
    const checkoutThreadBootstrap = vi.fn(async () =>
      decodeCheckoutThreadBootstrap({
        settings: {
          defaultExecutionPolicy: "approval-gated",
          defaultPermissionPersistence: "current-session",
          version: 0,
          updatedAt: now,
        },
        threads: [checkoutThread],
        checkouts: [],
        activity: [],
      }),
    );

    try {
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            yield* startOctantServer({
              hostname: "127.0.0.1",
              port: 0,
              desktopBridgeSecret: "desktop-secret",
              checkoutThreadService: {
                bootstrap: checkoutThreadBootstrap,
                navigation: vi.fn(async () => ({ threads: [], activity: [], runtime: [] })),
                settings: vi.fn(),
                read: vi.fn(),
                execute: vi.fn(),
                subscribe: vi.fn(async function* () {}),
                readContent: vi.fn(),
                saveFile: vi.fn(),
                openFile: vi.fn(),
              },
              serve: (options) => {
                routeHandler = options.fetch;
                return { url: new URL("http://127.0.0.1:13773"), stop: () => undefined };
              },
            });

            const capability = "A".repeat(43);
            const windowId = "00000000-0000-4000-8000-000000001500";
            yield* Effect.promise(() =>
              Promise.resolve(
                routeHandler?.(
                  new Request("http://127.0.0.1:13773/api/desktop/window-authorities", {
                    method: "POST",
                    headers: { "x-octant-desktop-secret": "desktop-secret" },
                    body: JSON.stringify({ windowId, capability }),
                  }),
                ),
              ),
            );

            const searched = yield* Effect.promise(() =>
              Promise.resolve(
                routeHandler?.(
                  new Request("http://127.0.0.1:13773/api/thread-mentions/commands", {
                    method: "POST",
                    headers: {
                      "content-type": "application/json",
                      "x-octant-window-capability": capability,
                    },
                    body: JSON.stringify({
                      kind: "search-mentions",
                      requestId: "00000000-0000-4000-8000-000000001520",
                      query: "mention target",
                    }),
                  }),
                ),
              ).then(assertResponse),
            );

            expect(searched.status).toBe(200);
            const body = (yield* Effect.promise(() => searched.json())) as {
              readonly candidates: ReadonlyArray<{ readonly mode: string }>;
            };
            // §2/§8: a `#` search from a folderless composer resolves every mode the
            // principal can already Open, not Chat alone.
            expect(body.candidates.map((candidate) => candidate.mode).sort()).toEqual([
              "code",
              "work",
            ]);
            // Both listings are the mode's own authorized bootstrap for this
            // exact window, never a raw projection read.
            expect(folderThreadBootstrap).toHaveBeenCalledWith(windowId);
            expect(checkoutThreadBootstrap).toHaveBeenCalledWith(windowId);
            const agents = yield* Effect.promise(() =>
              Promise.resolve(
                routeHandler?.(
                  new Request("http://127.0.0.1:13773/api/thread-mentions/agents", {
                    method: "POST",
                    headers: {
                      "content-type": "application/json",
                      "x-octant-window-capability": capability,
                    },
                    body: JSON.stringify({ mode: "code" }),
                  }),
                ),
              ).then(assertResponse),
            );
            expect(agents.status).toBe(200);
            expect(yield* Effect.promise(() => agents.json())).toMatchObject({
              computers: [],
              projects: [],
              targets: expect.any(Array),
            });
          }),
        ).pipe(Effect.provide(makePersistenceLive({ dataDirectory: directory }))),
      );
    } finally {
      folderThreadBootstrap.mockRestore();
    }
  });

  it("redacts fatal startup details to an actionable category", () => {
    const output = fatalStartupOutput(
      new PersistenceStartupFailed({
        category: "storage-unavailable",
        message: "Octant storage is unavailable.",
      }),
    );

    expect(output).toBe(
      '{"product":"Octant","status":"failed","category":"storage-unavailable","message":"Octant storage is unavailable."}',
    );
    expect(output).not.toContain("sqlite");
  });

  it("names what a refused store needs so the desktop can offer only actions that help", () => {
    const output = fatalStartupOutput(
      new PersistenceStartupFailed({
        category: "recovery-required",
        message: "Octant storage requires recovery before startup.",
        recovery: "removal-unfinished",
      }),
    );

    expect(JSON.parse(output)).toEqual({
      product: "Octant",
      status: "failed",
      category: "recovery-required",
      message: "Octant storage requires recovery before startup.",
      recovery: "removal-unfinished",
    });
  });

  it("reports the Windows startup boundary without exposing its underlying dependency details", () => {
    const output = fatalStartupOutput(
      Object.assign(new Error("private dependency diagnostic"), { code: "OCTANT_WINDOWS_IMPORTS" }),
    );
    expect(JSON.parse(output)).toMatchObject({
      category: "startup-failed",
      message: expect.stringContaining("runtime dependency could not be loaded"),
    });
    expect(output).not.toContain("private dependency diagnostic");
  });

  it("names a port that is already in use in an otherwise generic startup failure", () => {
    const output = fatalStartupOutput(
      Object.assign(new Error("listen EADDRINUSE: address already in use 127.0.0.1:13773"), {
        code: "EADDRINUSE",
      }),
    );

    expect(JSON.parse(output)).toMatchObject({
      category: "startup-failed",
      message: expect.stringContaining("port is already in use"),
    });
    expect(output).not.toContain("13773");
  });
});

describe("admittedParentFolderlessContext", () => {
  /** One attempt that ended with `outcome` after emitting `contentId`. */
  const attempt = (outcome: string, contentId: string) => ({
    outcome,
    responseRefs: [{ contentId }],
    updatedAt: "2026-08-15T10:00:01.000Z",
  });

  const view = (input: {
    readonly turns: ReadonlyArray<unknown>;
    readonly contents: ReadonlyArray<{ readonly contentId: string; readonly body: string }>;
  }) => input as unknown as Parameters<typeof admittedParentFolderlessContext>[0];

  it("admits the prompt but not the partial text of a parent attempt that failed", () => {
    // A child briefed with an abandoned fragment answers from text the parent
    // never accepted as its answer; the question it was created from stands.
    const blocks = admittedParentFolderlessContext(
      view({
        turns: [
          {
            id: "turn-1",
            userMessageRef: { contentId: "c1" },
            createdAt: "2026-08-15T10:00:00.000Z",
            attempts: [attempt("failed", "c2")],
          },
        ],
        contents: [
          { contentId: "c1", body: "Which service paged first?" },
          { contentId: "c2", body: "The service that paged" },
        ],
      }),
    );

    expect(blocks).toEqual([{ kind: "user-message", text: "Which service paged first?" }]);
  });

  it("admits only the answer a retry produced, not the abandoned attempt before it", () => {
    const blocks = admittedParentFolderlessContext(
      view({
        turns: [
          {
            id: "turn-1",
            userMessageRef: { contentId: "c1" },
            createdAt: "2026-08-15T10:00:00.000Z",
            attempts: [attempt("failed", "c2"), attempt("completed", "c3")],
          },
        ],
        contents: [
          { contentId: "c1", body: "Which service paged first?" },
          { contentId: "c2", body: "The service that paged" },
          { contentId: "c3", body: "Billing paged first." },
        ],
      }),
    );

    expect(blocks).toEqual([
      { kind: "user-message", text: "Which service paged first?" },
      { kind: "assistant-message", text: "Billing paged first." },
    ]);
  });

  it("admits only the newest answer after a regeneration, never both answers", () => {
    const blocks = admittedParentFolderlessContext(
      view({
        turns: [
          {
            id: "turn-1",
            userMessageRef: { contentId: "c1" },
            createdAt: "2026-08-15T10:00:00.000Z",
            attempts: [attempt("completed", "c2"), attempt("completed", "c3")],
          },
        ],
        contents: [
          { contentId: "c1", body: "Which service paged first?" },
          { contentId: "c2", body: "The replaced first answer" },
          { contentId: "c3", body: "Billing paged first." },
        ],
      }),
    );

    expect(blocks).toEqual([
      { kind: "user-message", text: "Which service paged first?" },
      { kind: "assistant-message", text: "Billing paged first." },
    ]);
  });

  it("admits a completed exchange, and never the branch an edit superseded", () => {
    const blocks = admittedParentFolderlessContext(
      view({
        turns: [
          {
            id: "turn-1",
            userMessageRef: { contentId: "c1" },
            createdAt: "2026-08-15T10:00:00.000Z",
            attempts: [attempt("completed", "c2")],
          },
          {
            id: "turn-2",
            supersedes: "turn-1",
            userMessageRef: { contentId: "c3" },
            createdAt: "2026-08-15T10:05:00.000Z",
            attempts: [attempt("completed", "c4")],
          },
        ],
        contents: [
          { contentId: "c1", body: "Ship on Friday?" },
          { contentId: "c2", body: "Friday works." },
          { contentId: "c3", body: "Ship on Monday?" },
          { contentId: "c4", body: "Monday works." },
        ],
      }),
    );

    expect(blocks).toEqual([
      { kind: "user-message", text: "Ship on Monday?" },
      { kind: "assistant-message", text: "Monday works." },
    ]);
  });

  it("spends the block budget on admitted exchanges, never on abandoned text", () => {
    // Thirteen retried turns yield twenty-six admitted blocks, two over the
    // cap, so the window lands exactly on the boundary. Were the abandoned
    // attempts admitted first and filtered after, they would occupy slots the
    // cap then spent, and the parent's real exchanges would fall out of the
    // window in their place.
    const turns = Array.from({ length: 13 }, (_, index) => ({
      id: `turn-${index + 1}`,
      userMessageRef: { contentId: `ask-${index + 1}` },
      createdAt: "2026-08-15T10:00:00.000Z",
      attempts: [
        attempt("failed", `partial-${index + 1}`),
        attempt("completed", `answer-${index + 1}`),
      ],
    }));
    const contents = turns.flatMap((_, index) => [
      { contentId: `ask-${index + 1}`, body: `ask ${index + 1}` },
      { contentId: `partial-${index + 1}`, body: `partial ${index + 1}` },
      { contentId: `answer-${index + 1}`, body: `answer ${index + 1}` },
    ]);

    const blocks = admittedParentFolderlessContext(view({ turns, contents }));

    expect(blocks).toHaveLength(MAX_AGENT_RUN_ADMITTED_CONTEXT_BLOCKS);
    expect(blocks.every((block) => !block.text.startsWith("partial"))).toBe(true);
    expect(blocks.at(0)).toEqual({ kind: "user-message", text: "ask 2" });
    expect(blocks.at(-1)).toEqual({ kind: "assistant-message", text: "answer 13" });
  });
});

function assertResponse(response: Response | undefined): Response {
  if (response === undefined) throw new Error("route handler was not installed");
  return response;
}

describe("sameCanvasSkillScope", () => {
  const alpha = "61000000-0000-4000-8000-000000000001";
  const beta = "61000000-0000-4000-8000-000000000002";
  function canvas(mode: ThreadRoute, projectId: string | null) {
    return {
      mode,
      workspace:
        projectId === null
          ? { kind: "chat-virtual" as const, projectId: null }
          : { kind: "work-root" as const, projectId: projectId as never, rootId: "root" as never },
      originThreadId: "61000000-0000-4000-8000-000000000011" as never,
    };
  }

  it("offers a Project-root skill to its own Project's Canvas and to no other", () => {
    const record = { projectScope: { mode: "work" as const, projectId: alpha as never } };

    expect(sameCanvasSkillScope(record, undefined, canvas("work", alpha))).toBe(true);
    expect(sameCanvasSkillScope(record, undefined, canvas("work", beta))).toBe(false);
    expect(sameCanvasSkillScope(record, undefined, canvas("chat", alpha))).toBe(false);
    expect(sameCanvasSkillScope(record, undefined, canvas("chat", null))).toBe(false);
    // A shared skill still reaches every Canvas.
    expect(sameCanvasSkillScope({}, undefined, canvas("work", beta))).toBe(true);
  });
});
