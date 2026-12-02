import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  PROJECT_HOOK_RESULTS_PATH,
  RUN_PROJECT_HOOK_PATH,
  decodeStableHostId,
  decodeProjectHookId,
  decodeProjectHookRun,
  decodeWindowId,
} from "@octant/contracts";
import { Effect } from "effect";
import { describe, expect, it, vi } from "vitest";
import { createRemoteDevicePrincipal } from "../clientPrincipal";
import { Persistence, makePersistenceLive } from "../persistence/persistenceService";
import { bindPrincipalRouteContext } from "../principalRouteContext";
import { WindowAuthorityStore } from "../windowAuthorityStore";
import { createProjectHookJournal } from "./projectHookJournal";
import { createProjectHookRoutes } from "./projectHookRoutes";
import { ProjectHookService } from "./projectHookService";

const threadId = "00000000-0000-4000-8000-000000000041";
const windowId = decodeWindowId("00000000-0000-4000-8000-000000000042");
const pairedId = decodeWindowId("00000000-0000-4000-8000-000000000045");
const hookId = decodeProjectHookId("00000000-0000-4000-8000-000000000043");
const operationId = "00000000-0000-4000-8000-000000000044";
const capability = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const timestamp = "2026-12-02T00:00:00.000Z";
const run = decodeProjectHookRun({
  mode: "work",
  threadId,
  hookId,
  operationId,
  name: "Check",
  event: "after-turn",
  status: "failed",
  exitCode: 1,
  output: "A check failed",
  startedAt: timestamp,
  finishedAt: timestamp,
});

describe("Project hook results", () => {
  it("replays a result from the journal and allows a paired read without exposing manual controls", async () => {
    const directory = await mkdtemp(join(tmpdir(), "octant-hook-journal-"));
    try {
      const withPersistence = <T>(
        read: (
          persistence: import("../persistence/persistenceService").PersistenceService,
        ) => Promise<T>,
      ) =>
        Effect.runPromise(
          Effect.scoped(
            Effect.gen(function* () {
              const persistence = yield* Persistence;
              return yield* Effect.promise(() => read(persistence));
            }).pipe(
              Effect.provide(
                makePersistenceLive({ dataDirectory: directory, clock: () => timestamp }),
              ),
            ),
          ),
        );
      await withPersistence(async ({ journal }) => {
        const hooks = createProjectHookJournal(journal);
        hooks.record(run);
        hooks.record({ ...run, followUp: "limit-reached" });
      });
      await withPersistence(async ({ journal }) => {
        const hooks = createProjectHookJournal(journal);
        const windows = new WindowAuthorityStore();
        windows.register({ windowId, capability, now: Date.now() });
        const command = vi.fn();
        const route = createProjectHookRoutes({
          windows,
          journal: hooks,
          service: new ProjectHookService(command, hooks.record, () => timestamp),
          canRead: (id, thread) =>
            (id === windowId || id === pairedId) && thread.threadId === threadId,
          manualHooks: () => [
            {
              id: hookId,
              name: run.name,
              event: "manual",
              enabled: true,
              action: { kind: "command", command: "true", timeoutSeconds: 5 },
              onFailure: "report",
            },
          ],
          manualScope: async () => ({ root: "/project", current: () => true }),
        });
        const readings = `http://127.0.0.1${PROJECT_HOOK_RESULTS_PATH}?mode=work&threadId=${threadId}`;
        const principal = createRemoteDevicePrincipal({
          hostId: decodeStableHostId("00000000-0000-4000-8000-000000000047"),
          deviceId: String(pairedId) as never,
          sessionId: "00000000-0000-4000-8000-000000000046" as never,
          credentialGeneration: 1,
          origin: "https://octant.invalid",
          protocolVersion: 1,
          capabilityDigest: "b".repeat(64),
          admittedBy: "host-person",
        });
        expect((await route(new Request(readings)))?.status).toBe(401);
        expect(
          (await route(new Request(readings, { headers: { origin: "app://unexpected" } })))?.status,
        ).toBe(403);
        const local = await route(
          new Request(readings, {
            headers: { "x-octant-window-capability": capability, origin: "null" },
          }),
        );
        expect(local?.headers.get("access-control-allow-origin")).toBe("null");
        expect(await local?.json()).toEqual({
          runs: [{ ...run, followUp: "limit-reached" }],
          manualHooks: [{ id: hookId, name: "Check" }],
        });
        const pairedRead = new Request(readings);
        const lifetime = new AbortController();
        const context = { principal, scopeId: pairedId, abortSignal: lifetime.signal };
        bindPrincipalRouteContext(pairedRead, context);
        expect(await (await route(pairedRead))?.json()).toEqual({
          runs: [{ ...run, followUp: "limit-reached" }],
          manualHooks: [],
        });
        const other = new Request(readings, {
          headers: { "x-octant-window-capability": capability },
        });
        const denied = new Request(other.url.replace(threadId, operationId), other);
        expect((await route(denied))?.status).toBe(403);
        const pairedRun = new Request(`http://127.0.0.1${RUN_PROJECT_HOOK_PATH}`, {
          method: "POST",
        });
        bindPrincipalRouteContext(pairedRun, context);
        expect((await route(pairedRun))?.status).toBe(403);
        expect(command).not.toHaveBeenCalled();
        lifetime.abort();
        expect((await route(pairedRead))?.status).toBe(403);
      });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
