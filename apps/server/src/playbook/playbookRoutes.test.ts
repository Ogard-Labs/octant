import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { WindowId } from "@octant/contracts";
import { DEFAULT_PLAYBOOK_LIMITS } from "@octant/contracts/playbook";
import { AGENT_ACCESS_ORIGIN } from "../clientPrincipal";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite, type SqliteConnection } from "../persistence/sqlitePort";
import { bindPrincipalRouteContext } from "../principalRouteContext";
import { WindowAuthorityStore } from "../windowAuthorityStore";
import { JournalPlaybookStore } from "./journalPlaybookStore";
import { createPlaybookRouteHandler } from "./playbookRoutes";
import { PlaybookService } from "./playbookService";

const windowId = "00000000-0000-4000-8000-0000000000f0" as WindowId;
const capability = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const deviceId = "55000000-0000-4000-8000-000000000001";
const ids = {
  project: "7d000000-0000-4000-8000-000000000001",
  coordinator: "7d000000-0000-4000-8000-000000000002",
  otherThread: "7d000000-0000-4000-8000-000000000003",
  otherProject: "7d000000-0000-4000-8000-000000000004",
} as const;

const directories: Array<string> = [];
const connections: Array<SqliteConnection> = [];

afterEach(() => {
  for (const connection of connections.splice(0)) connection.close();
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function setup() {
  const directory = mkdtempSync(join(tmpdir(), "octant-playbook-routes-"));
  directories.push(directory);
  const connection = openSqlite(join(directory, "octant.sqlite3"));
  connections.push(connection);
  applyMigrations(connection, MIGRATIONS, () => "2026-12-09T09:00:00.000Z");
  const runtime = createPhase1RuntimeRegistries();
  const journal = new Journal({
    connection,
    registry: runtime.events,
    projections: runtime.projections,
    clock: () => new Date().toISOString(),
  });
  const service = new PlaybookService({
    store: new JournalPlaybookStore({ journal, uuid: randomUUID }),
    limits: () => DEFAULT_PLAYBOOK_LIMITS,
    isOwnHelper: () => false,
    redact: (text) => text.replaceAll("sk-live-SECRET", "[redacted]"),
    now: () => Date.parse("2026-12-09T10:00:00.000Z"),
    uuid: randomUUID,
  });
  const windowAuthorityStore = new WindowAuthorityStore();
  windowAuthorityStore.register({ windowId, capability, now: 0 });
  const actors: Array<{ readonly eventName: string; readonly actor: unknown }> = [];
  journal.subscribeCommitted((append) => {
    for (const event of append.events)
      actors.push({ eventName: event.eventName, actor: event.actor });
  });
  // The window's Code workspace holds the coordinator's Project, not the other one.
  const threads = new Map<string, string>([
    [ids.coordinator, ids.project],
    [ids.otherThread, ids.otherProject],
  ]);
  const route = createPlaybookRouteHandler({
    service,
    windowAuthorityStore,
    readThreadWithCheckout: (threadId) => {
      const projectId = threads.get(threadId);
      return projectId === undefined ? undefined : { projectId, lifecycle: "active" };
    },
    windowHoldsCodeProject: (id, projectId) =>
      String(id) === String(windowId) && projectId === ids.project,
    now: () => 1,
  });
  const portOf = (threadId: string, projectId: string) =>
    service.portFor({ threadId, projectId, stillCoordinator: () => true });
  const port = portOf(ids.coordinator, ids.project);
  return { service, route, port, portOf, actors };
}

function windowRequest(path: string, body?: unknown): Request {
  return new Request(`http://127.0.0.1${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json", "x-octant-window-capability": capability },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

function deviceRequest(
  admission: "host-person" | "hub-roster" | "agent-grant",
  path: string,
  body?: unknown,
  accessLevel?: "approve-and-steer" | "read-only",
): Request {
  const request = new Request(`http://127.0.0.1${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  bindPrincipalRouteContext(request, {
    principal: {
      kind: "remote-device",
      hostId: "11111111-1111-4111-8111-111111111111",
      deviceId,
      credentialGeneration: 1,
      origin: admission === "agent-grant" ? AGENT_ACCESS_ORIGIN : "https://remote.example",
      protocolVersion: 1,
      capabilityDigest: "a".repeat(64),
      sessionId: "55000000-0000-4000-8000-0000000000aa",
      ...(admission === "host-person" ? { admittedBy: "host-person" } : {}),
      ...(admission === "hub-roster" ? { admittedBy: "hub-roster" } : {}),
      ...(accessLevel === undefined ? {} : { accessLevel }),
    } as never,
    scopeId: deviceId as never,
  });
  return request;
}

const askSteps = [
  { title: "Survey", instructions: "Survey the code.", kind: "work" },
  {
    title: "Go ahead?",
    instructions: "Ask the person.",
    kind: "ask",
    question: { choices: ["Yes", "No"], reasonAllowed: true },
  },
];

async function liveRun(port: ReturnType<typeof setup>["port"]): Promise<string> {
  await port.save({ name: "Release", steps: askSteps, replace: true });
  const started = await port.run({ name: "Release" });
  if (started.status !== "ok") throw new Error(started.message);
  return String(started.result.playbookRunId);
}

describe("playbook routes", () => {
  it("stopping a run settles it as stopped by the person; a session not acting as the person is refused", async () => {
    const { route, port, service } = setup();
    const runId = await liveRun(port);
    const stop = { kind: "stop-playbook-run", threadId: ids.coordinator, playbookRunId: runId };

    const refused = await route(deviceRequest("hub-roster", "/api/playbooks/commands", stop));
    expect(refused?.status).toBe(403);
    // A device the person paired at a narrower level does not act as the person.
    for (const level of ["read-only", "approve-and-steer"] as const) {
      const narrower = await route(
        deviceRequest("host-person", "/api/playbooks/commands", stop, level),
      );
      expect(narrower?.status).toBe(403);
    }
    // No window capability and no bound principal: nobody is asking.
    const anonymous = await route(
      new Request("http://127.0.0.1/api/playbooks/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(stop),
      }),
    );
    expect(anonymous?.status).toBe(401);
    expect(service.runsOf(ids.coordinator)[0]?.settled).toBeUndefined();

    const stopped = await route(windowRequest("/api/playbooks/commands", stop));
    expect(stopped?.status).toBe(200);
    expect(service.runsOf(ids.coordinator)[0]?.settled).toMatchObject({
      status: "stopped",
      reason: "stopped-by-person",
    });
  });

  it("the person answers a waiting step with a choice and a reason; a session not acting as the person cannot answer it", async () => {
    const { route, port, service } = setup();
    const runId = await liveRun(port);
    await port.complete({ playbookRunId: runId, step: 1, json: "{}" });
    await port.ask({ playbookRunId: runId, step: 2 });
    const answer = {
      kind: "answer-step",
      threadId: ids.coordinator,
      playbookRunId: runId,
      step: 2,
      choice: "Yes",
      reason: "Ship it with sk-live-SECRET",
    };

    for (const admission of ["hub-roster", "agent-grant"] as const) {
      const refused = await route(deviceRequest(admission, "/api/playbooks/commands", answer));
      expect(refused?.status).toBe(403);
    }
    expect(service.runsOf(ids.coordinator)[0]?.stepStates[1]?.status).toBe("waiting-for-person");

    const answered = await route(deviceRequest("host-person", "/api/playbooks/commands", answer));
    expect(answered?.status).toBe(200);
    expect(service.runsOf(ids.coordinator)[0]?.stepStates[1]).toMatchObject({
      status: "done",
      resultSource: "person",
      result: { choice: "Yes", reason: "Ship it with [redacted]" },
    });
  });

  it("shows a window only the runs and playbooks of a thread it holds", async () => {
    const { route, port } = setup();
    await liveRun(port);
    const read = await route(windowRequest(`/api/playbooks?threadId=${ids.coordinator}`));
    expect(read?.status).toBe(200);
    expect(await read?.json()).toMatchObject({
      runs: [{ name: "Release" }],
      playbooks: [{ name: "Release" }],
    });
    const other = await route(windowRequest(`/api/playbooks?threadId=${ids.otherThread}`));
    expect(other?.status).toBe(403);
    const agent = await route(
      deviceRequest("agent-grant", `/api/playbooks?threadId=${ids.coordinator}`),
    );
    expect(agent?.status).toBe(403);
  });

  it("a device the person paired reads runs, withdraws a step, stops a run and deletes a playbook, each journaled as that device", async () => {
    const { route, port, service, actors } = setup();
    const runId = await liveRun(port);
    const read = await route(
      deviceRequest("host-person", `/api/playbooks?threadId=${ids.coordinator}`),
    );
    expect(read?.status).toBe(200);
    await port.complete({ playbookRunId: runId, step: 1, json: "{}" });
    await port.ask({ playbookRunId: runId, step: 2 });
    actors.length = 0;
    const send = (body: unknown) =>
      route(deviceRequest("host-person", "/api/playbooks/commands", body));
    expect(
      (
        await send({
          kind: "withdraw-step",
          threadId: ids.coordinator,
          playbookRunId: runId,
          step: 2,
        })
      )?.status,
    ).toBe(200);
    expect(service.runsOf(ids.coordinator)[0]?.stepStates[1]).toMatchObject({
      status: "unanswered",
      unanswered: "withdrawn",
    });
    // Withdrawing its last open step settled that run, so stop a second one.
    const second = await port.run({ name: "Release" });
    if (second.status !== "ok") throw new Error(second.message);
    const secondRunId = String(second.result.playbookRunId);
    expect(
      (
        await send({
          kind: "stop-playbook-run",
          threadId: ids.coordinator,
          playbookRunId: secondRunId,
        })
      )?.status,
    ).toBe(200);
    expect(
      (await send({ kind: "delete-playbook", threadId: ids.coordinator, name: "Release" }))?.status,
    ).toBe(200);
    expect(service.playbooksOf(ids.project)).toEqual([]);
    // The coordinator's own run start is the service's; each command is the device's.
    const commands = actors.filter((entry) => !entry.eventName.includes("run-started"));
    expect(commands.map((entry) => entry.eventName)).toEqual(
      expect.arrayContaining([
        expect.stringContaining("deleted"),
        expect.stringContaining("settled"),
      ]),
    );
    for (const { actor } of commands) {
      expect(actor).toMatchObject({ kind: "remote-device", actorId: deviceId, deviceId });
    }
  });

  it("journals a window's command as the local person, never as the playbook service", async () => {
    const { route, actors } = setup();
    const set = {
      kind: "set-playbook-limits",
      limits: { ...DEFAULT_PLAYBOOK_LIMITS, stepsPerPlaybook: 20 },
      expectedVersion: 0,
    };
    expect((await route(windowRequest("/api/playbooks/commands", set)))?.status).toBe(200);
    expect(actors.map((entry) => entry.actor)).toEqual([
      expect.objectContaining({ kind: "local-user" }),
    ]);
  });

  it("refuses a window a thread in a Project its workspace does not hold, and a paired device reaches it", async () => {
    const { route, portOf } = setup();
    await liveRun(portOf(ids.otherThread, ids.otherProject));
    const path = `/api/playbooks?threadId=${ids.otherThread}`;
    const fromWindow = await route(windowRequest(path));
    expect(fromWindow?.status).toBe(403);
    expect(await fromWindow?.json()).toMatchObject({ status: "refused", error: "not-held" });
    expect((await route(deviceRequest("host-person", path)))?.status).toBe(200);
    for (const admission of ["hub-roster", "agent-grant"] as const) {
      expect((await route(deviceRequest(admission, path)))?.status).toBe(403);
    }
  });

  it("answers a command too large to read with a refused value", async () => {
    const { route } = setup();
    const huge = await route(
      windowRequest("/api/playbooks/commands", {
        kind: "delete-playbook",
        name: "é".repeat(40_000),
      }),
    );
    expect(huge?.status).toBe(413);
    expect(await huge?.json()).toMatchObject({ status: "refused", error: "too-large" });
    // A declared length over the limit is refused before the body is read.
    const declared = windowRequest("/api/playbooks/commands", { kind: "delete-playbook" });
    const overLength = new Request(declared, {
      headers: { ...Object.fromEntries(declared.headers), "content-length": "70000" },
    });
    const early = await route(overLength);
    expect(early?.status).toBe(413);
    expect(overLength.bodyUsed).toBe(false);
  });

  it("the person raises a playbook limit with no ceiling; a session not acting as the person cannot", async () => {
    const { route, service } = setup();
    const raised = { stepsPerPlaybook: 400, playbooksPerProject: 32, resultBytes: 32_768 };
    const set = { kind: "set-playbook-limits", limits: raised, expectedVersion: 0 };
    expect((await route(deviceRequest("hub-roster", "/api/playbooks/commands", set)))?.status).toBe(
      403,
    );
    expect((await route(windowRequest("/api/playbooks/commands", set)))?.status).toBe(200);
    expect(service.limits()).toEqual({ limits: raised, version: 1 });
    const read = await route(windowRequest("/api/playbooks/limits"));
    expect(await read?.json()).toEqual({ limits: raised, version: 1 });
    expect((await route(windowRequest("/api/playbooks/commands", set)))?.status).toBe(409);
  });
});
