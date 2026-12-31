import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync, mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { THREAD_NAVIGATION_TOPIC } from "@octant/contracts/thread-protocol";
import * as folderless from "../folderless/folderlessThreadService";
import { writeFolderlessContent } from "../persistence/folderlessThreadProjection";
import {
  decodeFolderlessTurnId,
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
            const body = "Read this file.";
            const ref = {
              contentId: randomUUID(),
              digest: createHash("sha256").update(body).digest("hex"),
              byteLength: body.length,
            };
            journal.append(
              {
                aggregate,
                expectedVersion: 1,
                events: [
                  event("thread.text.turn-created@1", {
                    kind: "turn-created",
                    turn: {
                      id: turnId,
                      threadId: thread.id,
                      sequence: 1,
                      userMessageRef: ref,
                      attachmentIds: [attachmentId],
                      createdAt: now,
                      attempts: [
                        {
                          id: randomUUID(),
                          turnId,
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
              for (const [before, after] of [
                ["draft", "revised"],
                ["report", "document"],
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
                  remember: false,
                };
                expect(await call(save)).toEqual({ outcome: "saved-locally" });
                expect(await call(save)).toEqual({ outcome: "refused" });
              }
              expect(readFileSync(join(folder, "report.md"), "utf8")).toBe("The revised document.");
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
