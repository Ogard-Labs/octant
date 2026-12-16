import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { decodePendingRequest, decodeWindowId } from "@octant/contracts";
import { Persistence, makePersistenceLive } from "../persistence/persistenceService";
import type { PersistenceService } from "../persistence/persistenceService";
import { startOctantServer, type ServeOptions } from "../server";
import * as engineModule from "./scriptedWorkflowEngine";
import { ScriptedWorkflowWorkerLauncher } from "./scriptedWorkflowWorkerLauncher";

/*
 * A host that starts with no engine supplied builds its own. It starts no
 * worker while Workflows is off, and a failure to build it leaves Workflows
 * unavailable without failing host start-up.
 */

const HOST_URL = "http://127.0.0.1:13774";

interface Boot {
  readonly request: (
    path: string,
    method?: "GET" | "POST",
    body?: unknown,
  ) => Promise<Response> | Response;
  readonly persistence: PersistenceService;
  readonly stop: () => Promise<void>;
}

const directories: string[] = [];
const boots: Boot[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  for (const boot of boots.splice(0)) await boot.stop();
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

/** The host on a fresh data directory, with one registered window and no engine supplied. */
async function boot(): Promise<Boot> {
  const directory = mkdtempSync(join(tmpdir(), "octant-workflow-startup-"));
  directories.push(directory);
  const desktopSecret = randomBytes(32).toString("base64url");
  const capability = randomBytes(32).toString("base64url");
  const rendererIdentity = randomBytes(32).toString("base64url");
  const windowId = decodeWindowId(randomUUID());
  let dispatch: ServeOptions["fetch"] | undefined;
  let persistence: PersistenceService | undefined;
  let stopSignal: () => void = () => undefined;
  const stopped = new Promise<void>((resolve) => {
    stopSignal = resolve;
  });
  let ready: () => void = () => undefined;
  let failed: (error: unknown) => void = () => undefined;
  const started = new Promise<void>((resolve, reject) => {
    ready = resolve;
    failed = reject;
  });
  const done = Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        persistence = yield* Persistence;
        yield* startOctantServer({
          hostname: "127.0.0.1",
          port: 0,
          desktopBridgeSecret: desktopSecret,
          serve: ({ fetch }) => {
            dispatch = fetch;
            return { url: new URL(HOST_URL), stop: () => undefined };
          },
        });
        ready();
        yield* Effect.promise(() => stopped);
      }),
    ).pipe(Effect.provide(makePersistenceLive({ dataDirectory: directory }))),
  ).catch((error: unknown) => {
    failed(error);
    throw error;
  });
  await started;
  const request = (path: string, method: "GET" | "POST" = "GET", body?: unknown) => {
    if (dispatch === undefined) throw new Error("The test host has not started.");
    return dispatch(
      new Request(`${HOST_URL}${path}`, {
        method,
        headers: {
          "content-type": "application/json",
          ...(path.startsWith("/api/desktop/")
            ? { "x-octant-desktop-secret": desktopSecret }
            : {
                "x-octant-window-capability": capability,
                "x-octant-renderer-identity": rendererIdentity,
              }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
    );
  };
  const registration = await request("/api/desktop/window-authorities", "POST", {
    windowId,
    capability,
    rendererIdentity,
  });
  if (registration.status !== 204) throw new Error("The test window was not registered.");
  if (persistence === undefined) throw new Error("The host started without persistence.");
  const running: Boot = {
    request,
    persistence,
    stop: async () => {
      stopSignal();
      await done;
    },
  };
  boots.push(running);
  return running;
}

const UNHELD_PROJECT = "7c000000-0000-4000-8000-0000000000a1";

describe("the engine a host builds for itself", () => {
  it("attaches with Workflows off, answers through the service and starts no worker", async () => {
    const launches = vi.spyOn(ScriptedWorkflowWorkerLauncher.prototype, "launch");
    const host = await boot();

    const response = await host.request(`/api/workflows/runs?projectId=${UNHELD_PROJECT}`);

    // The service answered: it refuses a window that does not hold the Project.
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ reason: "not-held" });
    expect(host.persistence.readShellSettings()?.settings.workflowsEnabled ?? false).toBe(false);
    expect(launches).not.toHaveBeenCalled();
  });

  it("starts no worker once the host stopped, even when a recovery already under way asks for one", async () => {
    const build = engineModule.createScriptedWorkflowEngine;
    const engines: engineModule.ScriptedWorkflowEngine[] = [];
    vi.spyOn(engineModule, "createScriptedWorkflowEngine").mockImplementation((...args) => {
      const engine = build(...args);
      engines.push(engine);
      return engine;
    });
    const launches = vi.spyOn(ScriptedWorkflowWorkerLauncher.prototype, "launch");
    await boot();
    const engine = engines[0];
    if (engine === undefined) throw new Error("The host built no engine.");

    engine.attachment.stop?.();
    engine.activations.start(randomUUID(), randomUUID());
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(launches).not.toHaveBeenCalled();
  });

  it("lists a question the engine's service holds on the pending-request list, only to a reader that asks for it", async () => {
    const build = engineModule.createScriptedWorkflowEngine;
    const engines: engineModule.ScriptedWorkflowEngine[] = [];
    vi.spyOn(engineModule, "createScriptedWorkflowEngine").mockImplementation((...args) => {
      const engine = build(...args);
      engines.push(engine);
      return engine;
    });
    const host = await boot();
    const engine = engines[0];
    if (engine === undefined) throw new Error("The host built no engine.");
    const runId = randomUUID();
    const question = decodePendingRequest({
      kind: "workflow-question",
      requestId: `scripted-workflow-question:${runId}:1:1`,
      runId,
      attempt: 1,
      workflow: "triage",
      projectId: UNHELD_PROJECT,
      mode: "work",
      step: "ship",
      title: "Open a pull request?",
      choices: [{ value: "Open" }],
      requestedAt: "2026-12-15T10:00:00.000Z",
    });
    if (question.kind !== "workflow-question") throw new Error("The fixture is not a question.");
    const questions = vi.spyOn(engine.service, "questions").mockReturnValue([question]);

    const asked = await host.request("/api/pending-requests?reads=workflow-questions");
    const plain = await host.request("/api/pending-requests");

    expect(asked.status).toBe(200);
    expect(
      ((await asked.json()) as { requests: ReadonlyArray<{ kind: string }> }).requests.map(
        (request) => request.kind,
      ),
    ).toEqual(["workflow-question"]);
    expect(plain.status).toBe(200);
    expect(((await plain.json()) as { requests: ReadonlyArray<unknown> }).requests).toEqual([]);
    expect(questions).toHaveBeenCalledTimes(1);
  });

  it("leaves Workflows unavailable and starts the host when the engine cannot be built", async () => {
    const failure = new Error("construction failed");
    vi.spyOn(engineModule, "createScriptedWorkflowEngine").mockImplementation(() => {
      throw failure;
    });
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const host = await boot();
    const response = await host.request(`/api/workflows/runs?projectId=${UNHELD_PROJECT}`);

    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ reason: "workflows-unavailable" });
    const reports = logged.mock.calls.filter(([message]) =>
      String(message).includes("[scripted-workflows]"),
    );
    expect(reports).toHaveLength(1);
    expect(reports[0]?.[1]).toBe(failure);
  });
});
