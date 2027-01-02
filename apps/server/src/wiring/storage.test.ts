import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync, mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  THREAD_NAVIGATION_TOPIC,
  THREAD_PROTOCOL,
  THREAD_ROUTE,
} from "@octant/contracts/thread-protocol";
import { decodeCodeOperationEvent } from "@octant/contracts/code-operation-events";
import { turnAttachmentOwnership } from "../attachments/turnAttachmentOwnership";
import { CodeOperationEventStore } from "../checkout/codeOperationEventStore";
import { FolderTurnProjection } from "../folder/folderTurnProjection";
import { watchStorageAuthority } from "./storage";
import * as folderless from "../folderless/folderlessThreadService";
import { writeFolderlessContent } from "../persistence/folderlessThreadProjection";
import {
  ActorId,
  FOLDER_TURN_CAPABILITIES,
  decodeCodeOperationId,
  decodeFolderThreadRewound,
  decodeFolderTurnAccepted,
  decodeFolderlessTurnId,
  decodeThreadId,
  decodeProviderSessionId,
  decodeWindowId,
  decodeThreadWithoutFolder,
  decodeWorkspaceTab,
} from "@octant/contracts";
import { decodeStorageResult } from "@octant/contracts/storage";
import { defaultWindowWorkspace } from "@octant/domain";
import { Effect, Schema } from "effect";
import { expect, it, onTestFinished, vi } from "vitest";
import { Persistence, makePersistenceLive } from "../persistence/persistenceService";
import { startOctantServer } from "../server";
import type { ServeOptions } from "./serverShape";

it.skipIf(process.platform === "win32")(
  "binds a native storage choice once and links the displayed snapshot only to the intended local thread and model",
  async () => {
    const parent = realpathSync(mkdtempSync(join(tmpdir(), "octant-native-storage-")));
    onTestFinished(() => rmSync(parent, { recursive: true, force: true }));
    const dataDirectory = join(parent, "data"),
      folder = join(parent, "picked");
    mkdirSync(folder);
    writeFileSync(join(folder, "report.md"), "The draft report.");
    vi.stubEnv("OCTANT_DATA_DIR", dataDirectory);
    onTestFinished(() => {
      vi.unstubAllEnvs();
    });
    const credentialBrokerUrl = "http://127.0.0.1:15555",
      credentialBrokerToken = randomBytes(32).toString("base64url"),
      key = randomBytes(32).toString("base64url");
    const transport = vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
      if (
        String(url) === credentialBrokerUrl + "/v1/storage-vault/key" &&
        new Headers(init?.headers).get("x-octant-credential-broker-token") === credentialBrokerToken
      )
        return Response.json({ key });
      throw new Error("Unexpected call");
    });
    onTestFinished(() => transport.mockRestore());
    const desktopBridgeSecret = randomUUID(),
      origin = new URL("http://127.0.0.1:13772");
    const now = new Date().toISOString(),
      windowId = decodeWindowId(randomUUID()),
      capability = randomBytes(32).toString("base64url");
    const thread = decodeThreadWithoutFolder({
      id: randomUUID(),
      title: "Report",
      modelId: "report",
      providerInstanceId: randomUUID(),
      lifecycle: "active",
      createdAt: now,
      updatedAt: now,
      version: 1,
      researchEnabled: false,
      researchRouting: "automatic",
      personalityInstructions: "Be clear.",
    });
    const workspace = defaultWindowWorkspace(windowId);
    const pane = workspace.layouts.chat;
    if (pane.kind !== "pane") throw new Error("No pane");
    const surface = decodeWorkspaceTab({
      id: pane.surface.id,
      title: thread.title,
      mode: "chat",
      kind: "thread",
      threadId: thread.id,
    });
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const { journal } = yield* Persistence;
          const append = (
            aggregateType: string,
            aggregateId: string,
            eventName: string,
            payload: unknown,
          ) =>
            journal.append({
              aggregate: { aggregateType, aggregateId },
              expectedVersion: 0,
              events: [
                {
                  eventId: randomUUID(),
                  eventName,
                  eventVersion: 1,
                  correlationId: randomUUID(),
                  actor: { kind: "local-user", actorId: randomUUID() },
                  occurredAt: now,
                  payload,
                },
              ],
            });
          append("provider-instance", thread.providerInstanceId, "provider.instance-created@1", {
            instance: {
              id: thread.providerInstanceId,
              displayName: "Fixture",
              enabled: true,
              driverKind: "codex",
              configuration: { kind: "codex-cli", binaryPath: "fixture" },
              environmentPolicy: "inherit-host",
              createdAt: now,
              updatedAt: now,
              version: 1,
            },
          });
          append("thread.text", thread.id, "thread.created@1", { kind: "thread-created", thread });
          append("window-workspace", windowId, "workspace.layout-replaced", {
            workspace: {
              ...workspace,
              activeMode: "chat",
              layouts: { ...workspace.layouts, chat: { ...pane, surface } },
              version: 1,
            },
          });
          let configured: folderless.FolderlessThreadServiceOptions | undefined;
          const { FolderlessThreadService } = folderless;
          const setup = vi
            .spyOn(folderless, "FolderlessThreadService")
            .mockImplementation(function (input) {
              configured = input;
              return new FolderlessThreadService(input);
            });
          onTestFinished(() => setup.mockRestore());
          let dispatch: ServeOptions["fetch"] | undefined;
          yield* startOctantServer({
            hostname: "127.0.0.1",
            port: 0,
            desktopBridgeSecret,
            credentialBrokerUrl,
            credentialBrokerToken,
            serve: (options) => {
              dispatch = options.fetch;
              return { url: origin, stop: () => undefined };
            },
          });
          yield* Effect.promise(async () => {
            const route = dispatch;
            if (!route) throw new Error("No routes");
            const post = (path: string, value: unknown, desktop = false) =>
              route(
                new Request(new URL("/api/" + path, origin), {
                  method: "POST",
                  headers: {
                    "content-type": "application/json",
                    ...(desktop
                      ? { "x-octant-desktop-secret": desktopBridgeSecret }
                      : { "x-octant-window-capability": capability }),
                  },
                  body: JSON.stringify(value),
                }),
              );
            const call = async (value: unknown) => {
              const res = await post("storage", value);
              expect(res.headers.get("cache-control")).toBe("no-store");
              expect(res.status).toBe(200);
              return decodeStorageResult(await res.json());
            };
            expect(
              (await post("desktop/window-authorities", { windowId, capability }, true)).status,
            ).toBe(204);
            const receiptRoute = "desktop/storage-folder-receipts";
            const picked = { windowId, absolutePath: folder };
            expect((await post(receiptRoute, picked)).status).toBe(403);
            const receipt = await post(receiptRoute, picked, true);
            expect(receipt.status).toBe(201);
            const { receiptId } = Schema.decodeUnknownSync(
              Schema.Struct({ receiptId: Schema.String }),
            )(await receipt.json());
            const add = { kind: "add-picked-folder", receiptId, label: "Reports", writable: true };
            expect((await post("storage", { ...add, absolutePath: folder })).status).toBe(400);
            expect(await call(add)).toEqual({ outcome: "ok" });
            expect(await call(add)).toEqual({ outcome: "refused" });
            const profiles = await call({ kind: "profiles" });
            if (profiles.outcome !== "profiles" || !profiles.profiles[0])
              throw new Error("Missing folder");
            const profileId = profiles.profiles[0].id;
            const page = await call({ kind: "list", profileId });
            if (page.outcome !== "list" || !page.items[0]) throw new Error("Missing file");
            const attachmentId = randomUUID();
            for (const model of ["different", thread.modelId]) {
              const preview = await call({
                kind: "preview",
                profileId,
                ref: page.items[0].ref,
                target: { threadId: thread.id, provider: thread.providerInstanceId, model },
              });
              if (preview.outcome !== "preview" || !preview.choiceId)
                throw new Error("Missing choice");
              expect(
                await call({
                  kind: "link",
                  threadId: thread.id,
                  choiceId: preview.choiceId,
                  attachmentId,
                }),
              ).toEqual({ outcome: model === thread.modelId ? "ok" : "refused" });
            }
            expect(await call({ kind: "state", threadId: thread.id })).toMatchObject({
              historyEnabled: false,
              links: [{ name: "report.md", remembered: false }],
            });
            expect(await call({ kind: "state", threadId: randomUUID() })).toEqual({
              outcome: "refused",
            });
            const name = "octant_storage";
            const event = (eventName: string, payload: unknown) => ({
              eventName,
              payload,
              eventId: randomUUID(),
              eventVersion: 1,
              correlationId: randomUUID(),
              actor: { kind: "local-user" as const, actorId: windowId },
              occurredAt: now,
            });
            const aggregate = { aggregateType: "thread.text", aggregateId: thread.id };
            const turnId = decodeFolderlessTurnId(randomUUID());
            const sessionId = decodeProviderSessionId(randomUUID());
            const tools = configured?.resolveAppManagedTools?.({ thread, windowId, turnId });
            expect(tools?.definitions.some((tool) => tool.name === name)).toBe(true);
            const beginTurn = (
              id: typeof turnId,
              sequence: number,
              expectedVersion: number,
              attachmentIds: ReadonlyArray<string>,
            ) => {
              const body = "Read this file.";
              const ref = {
                contentId: randomUUID(),
                digest: createHash("sha256").update(body).digest("hex"),
                byteLength: body.length,
              };
              journal.append(
                {
                  aggregate,
                  expectedVersion,
                  events: [
                    event("thread.text.turn-created@1", {
                      kind: "turn-created",
                      turn: {
                        id,
                        threadId: thread.id,
                        sequence,
                        userMessageRef: ref,
                        attachmentIds,
                        createdAt: now,
                        attempts: [
                          {
                            id: randomUUID(),
                            turnId: id,
                            threadId: thread.id,
                            providerInstanceId: thread.providerInstanceId,
                            providerSessionId: sessionId,
                            modelId: thread.modelId,
                            contextManifestId: randomUUID(),
                            outcome: "queued",
                            responseRefs: [],
                            citationIds: [],
                            createdAt: now,
                            updatedAt: now,
                          },
                        ],
                      },
                    }),
                  ],
                },
                {
                  beforeEvents: (connection) =>
                    writeFolderlessContent(connection, {
                      ...ref,
                      threadId: thread.id,
                      role: "user",
                      body,
                    }),
                },
              );
            };
            beginTurn(turnId, 1, 1, [attachmentId]);
            const tracker = configured?.liveTurns?.tracker(thread.id, THREAD_NAVIGATION_TOPIC.text);
            if (!tracker || !tools) throw new Error("Missing turn tools");
            const unexpected = () => Effect.die("Unexpected provider call");
            tracker.begin(now);
            const live = {
              connection: {
                subscribe: unexpected(),
                start: unexpected,
                resume: unexpected,
                send: unexpected,
                interrupt: unexpected,
                stop: unexpected,
                answerApproval: unexpected,
                answerUserInput: unexpected,
                answerTool: unexpected,
              },
              sessionId,
              providerInstanceId: thread.providerInstanceId,
              takesSteeredResults: true,
            };
            tracker.connect(live);
            try {
              const execute = async (input: unknown) =>
                tools.execute({ name, inputJson: JSON.stringify(input) });
              const readLink = async () => {
                const state = await call({ kind: "state", threadId: thread.id });
                if (state.outcome !== "state" || !state.links[0]?.revision)
                  throw new Error("Missing grant");
                return state.links[0];
              };
              expect((await execute({ kind: "list" })).result).toContain("report.md");
              for (const [before, after, remember] of [
                ["draft", "revised", false],
                ["report", "document", true],
              ] as const) {
                const { linkId, revision } = await readLink();
                expect((await execute({ kind: "read", linkId })).result).toContain(before);
                expect(
                  (await execute({ kind: "propose", linkId, revision, before, after })).result,
                ).toEqual({ outcome: "review" });
                const proposalId = (await readLink()).proposal?.proposalId;
                expect(proposalId).toBeDefined();
                expect(readFileSync(join(folder, "report.md"), "utf8")).toContain(before);
                const save = {
                  kind: "save",
                  threadId: thread.id,
                  linkId,
                  proposalId,
                  remember,
                };
                expect(await call(save)).toEqual({ outcome: "saved-locally" });
                expect(await call(save)).toEqual({ outcome: "refused" });
              }
              expect(readFileSync(join(folder, "report.md"), "utf8")).toBe("The revised document.");
              expect(await readLink()).toMatchObject({ remembered: true, needsReview: false });
              const { linkId, revision } = await readLink();
              journal.append({
                aggregate,
                expectedVersion: 2,
                events: [
                  event("thread.transcript-rewound@1", {
                    kind: "thread-rewound",
                    thread: { ...thread, version: 3 },
                    rewindId: randomUUID(),
                    fromTurnId: turnId,
                    removedTurnIds: [turnId],
                    rewoundAt: now,
                  }),
                ],
              });
              expect(await readLink()).toMatchObject({ needsReview: true, remembered: false });
              // A new review does not reattach a file from a removed turn.
              expect(
                await call({
                  kind: "refresh",
                  threadId: thread.id,
                  linkId,
                  expectedRevision: revision,
                }),
              ).toEqual({ outcome: "ok" });
              expect(await execute({ kind: "read", linkId })).toMatchObject({ isError: true });
              const nextId = decodeFolderlessTurnId(randomUUID());
              beginTurn(nextId, 2, 3, []);
              const next = configured?.resolveAppManagedTools?.({
                thread,
                windowId,
                turnId: nextId,
              });
              if (!next) throw new Error("Missing next turn tools");
              try {
                const list = await next.execute({
                  name,
                  inputJson: JSON.stringify({ kind: "list" }),
                });
                expect(list.result).toContain('"files":[]');
                expect(
                  await next.execute({ name, inputJson: JSON.stringify({ kind: "read", linkId }) }),
                ).toMatchObject({ isError: true });
              } finally {
                await next.close?.();
              }
            } finally {
              tracker.end("completed");
              await tools.close?.();
            }
          });
        }),
      ).pipe(Effect.provide(makePersistenceLive({ dataDirectory }))),
    );
  },
);

it("pauses links by thread on folder and checkout conversation rewinds and ignores removed owners on replay", async () => {
  const dataDirectory = realpathSync(mkdtempSync(join(tmpdir(), "octant-storage-rewinds-")));
  onTestFinished(() => rmSync(dataDirectory, { recursive: true, force: true }));
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const persistence = yield* Persistence;
        const { journal } = persistence;
        const now = new Date().toISOString();
        const actor = {
          kind: "system" as const,
          actorId: Schema.decodeUnknownSync(ActorId)(randomUUID()),
        };
        const checkout = () =>
          new CodeOperationEventStore({ journal, actor, uuid: randomUUID, clock: () => now });
        const store = checkout();
        const folders = new FolderTurnProjection();
        const owns = turnAttachmentOwnership(persistence, folders, store);
        const pauseChanged = vi.fn();
        const stop = watchStorageAuthority({
          persistence,
          resolveThreadStrict: () => false,
          storage: { hasLinks: () => true, pauseChanged },
        });
        const threadId = decodeThreadId(randomUUID());
        const start = decodeCodeOperationId(randomUUID());
        const attachmentId = randomUUID();
        const attachments = [
          {
            attachmentId,
            displayName: "report.md",
            mediaType: "text/plain",
            byteLength: 8,
            digest: "a".repeat(64),
          },
        ];
        const event = decodeCodeOperationEvent({
          kind: "conversation-turn-started",
          providerInstanceId: randomUUID(),
          modelId: "report",
          sessionId: randomUUID(),
          prompt: { contentId: randomUUID(), digest: "f".repeat(64), byteLength: 8 },
          attachments,
        });
        const rewind = (scope: "conversation" | "files") => {
          const operationId = decodeCodeOperationId(randomUUID());
          store.append({
            threadId,
            operationId,
            expectedCursor: 0,
            event: {
              kind: "operation-result",
              result: {
                kind: "thread-rewound",
                operationId,
                fromOperationId: start,
                scope,
                removedTurns: scope === "files" ? 0 : 1,
                files: scope === "files" ? "restored" : "not-requested",
              },
            },
          });
        };
        store.append({ threadId, operationId: start, expectedCursor: 0, event });
        rewind("files");
        expect(pauseChanged).not.toHaveBeenCalled();
        expect(owns(THREAD_ROUTE.checkout, threadId, attachmentId)).toBe(true);
        rewind("conversation");
        expect(pauseChanged).toHaveBeenCalledExactlyOnceWith(threadId);
        const reloaded = turnAttachmentOwnership(persistence, folders, checkout());
        expect(reloaded(THREAD_ROUTE.checkout, threadId, attachmentId)).toBe(false);
        expect(
          turnAttachmentOwnership(persistence, folders, "retained")(
            THREAD_ROUTE.checkout,
            threadId,
            attachmentId,
          ),
        ).toBe(true);
        store.append({
          threadId,
          operationId: decodeCodeOperationId(randomUUID()),
          expectedCursor: 0,
          event,
        });
        expect(reloaded(THREAD_ROUTE.checkout, threadId, attachmentId)).toBe(true);

        const folder = decodeThreadId(randomUUID());
        const projectId = randomUUID();
        const requestId = randomUUID();
        folders.apply(
          decodeFolderTurnAccepted({
            kind: "turn-accepted",
            requestId,
            projectId,
            threadId: folder,
            turnId: randomUUID(),
            authority: {
              hostId: "local",
              projectId,
              bindingRevisionId: randomUUID(),
              workingDirectory: ".",
              confinementPosture: "project-root-confined",
              providerInstanceId: randomUUID(),
              modelId: "report",
            },
            providerSessionId: randomUUID(),
            prompt: "Review report",
            capabilities: FOLDER_TURN_CAPABILITIES,
            acceptedAt: now,
            attachments,
          }),
        );
        expect(owns(THREAD_ROUTE.folder, folder, attachmentId)).toBe(true);
        const payload = decodeFolderThreadRewound({
          kind: "thread-rewound",
          rewindId: randomUUID(),
          threadId: folder,
          fromRequestId: requestId,
          removedRequestIds: [requestId],
          rewoundAt: now,
        });
        journal.append({
          aggregate: { aggregateType: THREAD_PROTOCOL.folderTurn, aggregateId: payload.rewindId },
          expectedVersion: 0,
          events: [
            {
              eventName: "thread.folder-rewound@1",
              payload,
              eventId: randomUUID(),
              eventVersion: 1,
              correlationId: randomUUID(),
              actor,
              occurredAt: now,
            },
          ],
        });
        folders.apply(payload);
        expect(pauseChanged).toHaveBeenLastCalledWith(folder);
        expect(owns(THREAD_ROUTE.folder, folder, attachmentId)).toBe(false);
        stop();
      }).pipe(Effect.provide(makePersistenceLive({ dataDirectory }))),
    ),
  );
});
