import { THREAD_STREAM_BY_ROUTE } from "@octant/contracts/thread-route";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, realpathSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodeWindowId } from "@octant/contracts";
import { CLOUD_DOCUMENT_MAX_BYTES } from "@octant/contracts/cloud-documents";
import { Effect } from "effect";
import { expect, it, onTestFinished, vi } from "vitest";
import { documentTask, now, workspaceFor } from "../documents/cloudDocumentScope.test-support";
import { Persistence, makePersistenceLive } from "../persistence/persistenceService";
import { startOctantServer } from "../server";
import type { ServeOptions } from "./serverShape";

it("admits a local Work or Code connection from the active pane and contacts only the configured broker", async () => {
  const directory = realpathSync.native(await mkdtemp(join(tmpdir(), "octant-document-host-")));
  const dataDirectory = join(directory, "data");
  onTestFinished(() => rm(directory, { recursive: true, force: true }));
  vi.stubEnv("OCTANT_DATA_DIR", dataDirectory);
  onTestFinished(() => {
    vi.unstubAllEnvs();
  });
  const credentialBrokerUrl = "http://127.0.0.1:15555";
  const credentialBrokerToken = randomBytes(32).toString("base64url");
  const starts: unknown[] = [];
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    const path = String(url);
    if (
      path === credentialBrokerUrl + "/v1/cloud-documents/start" &&
      new Headers(init?.headers).get("x-octant-credential-broker-token") === credentialBrokerToken
    ) {
      starts.push(JSON.parse(String(init?.body)));
      return Response.json({
        attemptId: randomUUID(),
        authorizationUrl:
          "https://accounts.google.com/o/oauth2/v2/auth?client_id=app.apps.googleusercontent.com",
      });
    }
    if (path === credentialBrokerUrl + "/v1/cloud-documents/list") return Response.json([]);
    throw new Error("Unexpected request");
  });
  onTestFinished(() => fetch.mockRestore());
  const desktopBridgeSecret = randomUUID();
  const origin = new URL("http://127.0.0.1:13773");
  const configuration = {
    clientId: "app.apps.googleusercontent.com",
    service: "drive",
    route: "personal",
    permission: "read-write",
    picker: true,
    offline: true,
  };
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
        const tasks = (["work", "code", "existing-worktree", "managed-worktree"] as const).map(
          (kind) => {
            const mode = kind === "work" ? "work" : "code";
            const worktree = kind === "work" || kind === "code" ? undefined : kind;
            const root = join(directory, kind);
            mkdirSync(root);
            // No external binding or ownership receipt exists for either worktree.
            const { context, owner, work, code, checkout } = documentTask(mode, root, worktree);
            const thread = mode === "work" ? work : code;
            append("project", owner.id, "project.created@1", { project: owner });
            if (mode === "code")
              append("code-checkout", checkout.id, "code.checkout-observed@1", {
                kind: "checkout-observed",
                checkout,
              });
            append(THREAD_STREAM_BY_ROUTE[mode], thread.id, "thread.created@1", {
              kind: "thread-created",
              thread,
            });
            const windowId = decodeWindowId(randomUUID());
            append("window-workspace", windowId, "workspace.layout-replaced", {
              workspace: { ...workspaceFor(context, windowId, root), version: 1 },
            });
            return {
              windowId,
              context,
              eligible: worktree === undefined,
              capability: randomBytes(32).toString("base64url"),
            };
          },
        );
        let dispatch: ServeOptions["fetch"] | undefined;
        yield* startOctantServer({
          hostname: "127.0.0.1",
          port: 0,
          desktopBridgeSecret,
          credentialBrokerUrl,
          credentialBrokerToken,
          serve: (options) => {
            expect(options.maxRequestBodySize).toBeGreaterThan(
              Math.ceil(CLOUD_DOCUMENT_MAX_BYTES / 3) * 4,
            );
            dispatch = options.fetch;
            return { url: origin, stop: () => undefined };
          },
        });
        yield* Effect.promise(async () => {
          if (dispatch === undefined) throw new Error("Missing host routes");
          for (const { windowId, capability, context } of tasks) {
            const registered = await dispatch(
              new Request(new URL("/api/desktop/window-authorities", origin), {
                method: "POST",
                headers: {
                  "content-type": "application/json",
                  "x-octant-desktop-secret": desktopBridgeSecret,
                },
                body: JSON.stringify({ windowId, capability }),
              }),
            );
            expect(registered.status).toBe(204);
            for (const task of tasks) {
              const response = await dispatch(
                new Request(new URL("/api/cloud-documents", origin), {
                  method: "POST",
                  headers: {
                    "x-octant-window-capability": capability,
                    "content-type": "application/json",
                  },
                  body: JSON.stringify({
                    context: task.context,
                    command: { kind: "connect", ...configuration },
                  }),
                }),
              );
              const allowed = task.context === context && task.eligible;
              expect(response.status).toBe(allowed ? 200 : 403);
              expect(response.headers.get("cache-control")).toBe("no-store");
              const result: unknown = await response.json();
              if (allowed) expect(result).toMatchObject({ attemptId: expect.any(String) });
              else expect(result).toEqual({ outcome: "refused" });
            }
          }
          expect(starts).toEqual(
            tasks
              .filter((task) => task.eligible)
              .map(({ windowId }) => ({ ...configuration, windowId })),
          );
          for (const [url] of fetch.mock.calls)
            expect(new URL(String(url)).origin).toBe(credentialBrokerUrl);
        });
      }),
    ).pipe(Effect.provide(makePersistenceLive({ dataDirectory }))),
  );
});
