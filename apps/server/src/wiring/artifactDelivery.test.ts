import { randomBytes, randomUUID } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect, Schema } from "effect";
import { expect, it, onTestFinished, vi } from "vitest";
import {
  CANVAS_CARD_SCHEMA_VERSION,
  decodeCanvasCreateResult,
  decodeCanvasGetOutcome,
  decodeShellBootstrap,
  decodeThreadWithoutFolder,
  LOCAL_HOST_ID,
} from "@octant/contracts";
import { ArtifactRoutingView } from "@octant/contracts/artifact-rules";
import { DEFAULT_FOLDER_ENVIRONMENT } from "@octant/host-runtime";
import { openTestWindow } from "../localWindow.test-support";
import { makePersistenceLive, Persistence } from "../persistence/persistenceService";
import { startOctantServer, type ServeOptions } from "../server";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";

const person = { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID } as const;
const destinations = "/api/artifacts/destinations";
const decodeView = Schema.decodeUnknownSync(ArtifactRoutingView);

it.skipIf(process.platform === "win32")(
  "recovers a Canvas delivery through the local window after the chosen folder comes back",
  { timeout: 30_000 },
  async () => {
    const home = realpathSync(mkdtempSync(join(tmpdir(), "octant-artifact-storage-")));
    const dataDirectory = join(home, "data");
    const folder = join(home, "sync");
    const away = join(home, "away");
    mkdirSync(folder);
    vi.stubEnv("HOME", home);
    vi.stubEnv("OCTANT_DATA_DIR", dataDirectory);
    vi.stubEnv(DEFAULT_FOLDER_ENVIRONMENT, join(home, "Octant"));
    const credentialBrokerUrl = "http://127.0.0.1:15555";
    const credentialBrokerToken = randomBytes(32).toString("base64url");
    const key = randomBytes(32).toString("base64url");
    const transport = vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
      if (
        String(url) === credentialBrokerUrl + "/v1/storage-vault/key" &&
        new Headers(init?.headers).get("x-octant-credential-broker-token") === credentialBrokerToken
      )
        return Response.json({ key });
      throw new Error("Offline fixture");
    });
    onTestFinished(() => {
      transport.mockRestore();
      vi.unstubAllEnvs();
      rmSync(home, { recursive: true, force: true });
    });
    const desktopBridgeSecret = randomUUID();
    const origin = new URL("http://127.0.0.1:13773");
    const now = new Date().toISOString();
    const thread = decodeThreadWithoutFolder({
      id: randomUUID(),
      title: "Report",
      modelId: "fixture",
      providerInstanceId: randomUUID(),
      lifecycle: "active",
      createdAt: now,
      updatedAt: now,
      version: 1,
      researchEnabled: false,
      researchRouting: "automatic",
      personalityInstructions: "Be clear.",
    });
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const { journal } = yield* Persistence;
          journal.append({
            aggregate: { aggregateType: "thread.text", aggregateId: thread.id },
            expectedVersion: 0,
            events: [
              {
                eventId: randomUUID(),
                eventName: "thread.created@1",
                eventVersion: 1,
                correlationId: randomUUID(),
                occurredAt: now,
                actor: person,
                payload: { kind: "thread-created", thread },
              },
            ],
          });
          let dispatch: ServeOptions["fetch"] | undefined;
          yield* startOctantServer({
            hostname: "127.0.0.1",
            port: 0,
            desktopBridgeSecret,
            credentialBrokerUrl,
            credentialBrokerToken,
            serve: ({ fetch }) => {
              dispatch = fetch;
              return { url: origin, stop() {} };
            },
          });
          yield* Effect.promise(async () => {
            if (!dispatch) throw new Error("Missing host routes");
            const { windowId, json } = await openTestWindow(dispatch, desktopBridgeSecret);
            const { workspaceVersion } = decodeShellBootstrap(
              await json("/api/shell/bootstrap", "POST"),
            );
            await json("/api/shell/commands", "POST", {
              kind: "apply-workspace-operation",
              windowId,
              expectedVersion: workspaceVersion,
              operation: { kind: "set-active-mode", mode: "chat" },
            });
            const picked = await dispatch(
              new Request(new URL("/api/desktop/storage-folder-receipts", origin), {
                method: "POST",
                headers: {
                  "content-type": "application/json",
                  "x-octant-desktop-secret": desktopBridgeSecret,
                },
                body: JSON.stringify({ windowId, absolutePath: folder }),
              }),
            );
            expect(picked.status).toBe(201);
            const { receiptId } = Schema.decodeUnknownSync(
              Schema.Struct({ receiptId: Schema.String }),
            )(await picked.json());
            expect(
              await json("/api/storage", "POST", {
                kind: "add-picked-folder",
                receiptId,
                label: "Reports",
                writable: true,
              }),
            ).toEqual({ outcome: "ok" });
            const read = async () => decodeView(await json(destinations));
            const command = async (body: unknown) =>
              decodeView(await json(destinations, "POST", body));
            const confirm = async (review: ArtifactRoutingView) => {
              if (!review.review) throw new Error("Missing review");
              return command({ kind: "confirm", version: review.version, id: review.review.id });
            };
            const initial = await read();
            const target = initial.destinations[0];
            if (!target) throw new Error("Missing destination");
            const configured = await confirm(
              await command({
                kind: "review",
                version: initial.version,
                rule: {
                  enabled: true,
                  includeUnfiled: true,
                  keepMirror: false,
                  targets: [
                    {
                      id: target.id,
                      generation: target.generation,
                      format: "markdown",
                      cadence: "latest",
                      layout: "octant/artifacts/{type}",
                    },
                  ],
                },
              }),
            );
            renameSync(folder, away);
            const created = decodeCanvasCreateResult(
              await json("/api/canvas/create", "POST", {
                kind: "canvas-create",
                schemaVersion: CANVAS_CARD_SCHEMA_VERSION,
                requestId: randomUUID(),
                intent: "template",
                templateId: "quick-start-document",
                title: "Report",
                hostId: LOCAL_HOST_ID,
                mode: "chat",
                workspace: { kind: "chat-virtual", projectId: null },
                originThreadId: thread.id,
                sourceManifest: [],
                requestedAuthority: {
                  filesystem: false,
                  shell: false,
                  git: false,
                  network: false,
                  tools: true,
                  subagents: false,
                  executionPolicy: "plan",
                  permissionPersistence: "current-session",
                },
              }),
            );
            if (created.kind !== "accepted") throw new Error(created.message);
            const artifactId = created.receipt.canvasId;
            await vi.waitFor(
              async () => {
                expect((await read()).receipts[0]).toMatchObject({
                  source: artifactId,
                  status: "unavailable",
                });
              },
              { timeout: 5_000 },
            );
            renameSync(away, folder);
            const review = await command({
              kind: "review-file",
              version: configured.version,
              artifactId,
              index: 0,
            });
            expect(review.review?.paths[0]).toContain("octant/artifacts/documents/");
            const saved = await confirm(review);
            expect(saved.receipts[0]?.status).toBe("saved-local");
            expect(saved.artifacts[0]?.unsaved).toBe(false);
            const draft = decodeCanvasGetOutcome(
              await json("/api/canvas/get?canvasId=" + artifactId),
            );
            if (draft.kind !== "ready") throw new Error("Missing document");
            const text = "The next version replaces the reviewed copy.";
            expect(
              await json("/api/canvas/document-revise", "POST", {
                kind: "canvas-document-revise",
                schemaVersion: 1,
                canvasId: artifactId,
                versionId: randomUUID(),
                expectedSequence: 1,
                actor: person,
                issuedAt: new Date().toISOString(),
                blocks: draft.version.definition.blocks.map((block) =>
                  block.kind === "rich-text" ? { ...block, text } : block,
                ),
              }),
            ).toMatchObject({ kind: "accepted" });
            await vi.waitFor(
              async () => {
                expect((await read()).receipts[0]).toMatchObject({
                  sequence: 2,
                  status: "saved-local",
                });
              },
              { timeout: 5_000 },
            );
            const directory = join(folder, "octant/artifacts/documents");
            expect(readdirSync(directory)).toHaveLength(1);
            expect(
              readFileSync(join(directory, readdirSync(directory)[0] ?? ""), "utf8"),
            ).toContain(text);
          });
        }),
      ).pipe(Effect.provide(makePersistenceLive({ dataDirectory }))),
    );
  },
);
