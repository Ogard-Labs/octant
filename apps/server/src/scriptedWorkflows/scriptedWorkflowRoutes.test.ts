import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { decodeUtcTimestamp, type WindowId } from "@octant/contracts";
import {
  decodeScriptedWorkflowRouteAnswer as decodeAnswer,
  SCRIPTED_WORKFLOW_ROUTE_ANSWER_BYTES,
} from "@octant/contracts/scripted-workflow-routes";
import { AGENT_ACCESS_ORIGIN, type ClientPrincipal } from "../clientPrincipal";
import { bindPrincipalRouteContext, readPrincipalRouteContext } from "../principalRouteContext";
import { WindowAuthorityStore } from "../windowAuthorityStore";
import { PROJECT_ID, ScriptedTestHarness } from "./scriptedTestScript.test-support";
import { ScriptedWorkflowBindings } from "./scriptedWorkflowBindings";
import { ScriptedWorkflowDefinitions } from "./scriptedWorkflowDefinitions";
import { scriptedWorkflowReceiptId } from "./scriptedWorkflowEventStore";
import { createScriptedWorkflowRouteHandler } from "./scriptedWorkflowRoutes";
import { ScriptedWorkflowService } from "./scriptedWorkflowService";
import { scriptedWorkflowQuestionRequestId } from "./scriptedWorkflowWait";

/*
 * The workflow routes on the layer A test host: the real service, the real
 * definitions service over a temporary Project folder, and a describe port in
 * place of a worker. Each request carries the principal the host would bind.
 */

const WINDOW_ID = "00000000-0000-4000-8000-0000000000f0" as WindowId;
const CAPABILITY = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const DEVICE_ID = "55000000-0000-4000-8000-000000000001";
const SOURCE = [
  "export default workflow({",
  '  description: "Triage",',
  '  run: async (w) => { await w.agent("look"); },',
  "});",
  "",
].join("\n");
const CHOICES = {
  level: "auto",
  defaultModel: { providerInstanceId: "provider-test", model: "model-test" },
  models: {},
} as const;
const UNKNOWN_RUN = "7d000000-0000-4000-8000-0000000000aa";

class Fixture {
  readonly harness = new ScriptedTestHarness();
  readonly root = mkdtempSync(join(tmpdir(), "octant-workflow-routes-"));
  readonly windows = new WindowAuthorityStore();
  readonly service: ScriptedWorkflowService;
  readonly route: ReturnType<typeof createScriptedWorkflowRouteHandler>;
  /** The provider instances the host's definition answers name as refusing unattended turns. */
  unattended: ReadonlyArray<string> = [];

  constructor() {
    mkdirSync(join(this.root, ".octant", "workflows"), { recursive: true });
    writeFileSync(join(this.root, ".octant", "workflows", "triage.ts"), SOURCE);
    this.windows.register({ windowId: WINDOW_ID, capability: CAPABILITY, now: 0 });
    const facts = {
      hostId: () => "host-1",
      readProject: () => undefined,
      readProviderInstance: () => ({ enabled: true }),
      offeredModelIds: () => ["model-test"],
      readThread: () => undefined,
      device: {
        registrationCurrent: () => true,
        pairedByPerson: () => true,
        accessLevel: () => "full",
        ownerDeviceActsAsPerson: () => false,
      },
    };
    const definitions = new ScriptedWorkflowDefinitions({
      store: this.harness.store,
      ownership: this.harness.host.ownership,
      projectRoot: () => this.root,
      describe: async () => ({ status: "described", declaration: { concurrency: 1 } }),
      switchedOn: () => this.harness.policy.on,
      platformSupported: () => true,
      facts,
      providerRefusesUnattended: () => false,
      uuid: () => crypto.randomUUID(),
    });
    this.service = new ScriptedWorkflowService({
      store: this.harness.store,
      driver: this.harness.driver,
      definitions,
      facts,
      windowHoldsProject: (windowId, projectId) =>
        windowId === String(WINDOW_ID) && projectId === PROJECT_ID,
      switchedOn: () => this.harness.policy.on,
      refusesUnattended: () => this.unattended,
    });
    this.route = createScriptedWorkflowRouteHandler({
      windowAuthorityStore: this.windows,
      service: () => this.service,
      now: () => 1,
    });
  }

  close(): void {
    this.harness.close();
    rmSync(this.root, { recursive: true, force: true });
  }
}

const fixtures: Fixture[] = [];
afterEach(() => {
  for (const f of fixtures.splice(0)) f.close();
});

function newFixture(): Fixture {
  const f = new Fixture();
  fixtures.push(f);
  return f;
}

function windowRequest(path: string, body?: unknown): Request {
  return new Request(`http://127.0.0.1/api/workflows/${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json", "x-octant-window-capability": CAPABILITY },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

type Admission = "host-person" | "hub-roster" | "agent-grant";

function deviceRequest(
  admission: Admission,
  path: string,
  body?: unknown,
  accessLevel?: "approve-and-steer" | "read-only",
): Request {
  const request = new Request(`http://127.0.0.1/api/workflows/${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const principal: ClientPrincipal = {
    kind: "remote-device",
    hostId: "11111111-1111-4111-8111-111111111111" as never,
    deviceId: DEVICE_ID as never,
    credentialGeneration: 1,
    origin: admission === "agent-grant" ? AGENT_ACCESS_ORIGIN : "https://remote.example",
    protocolVersion: 1,
    capabilityDigest: "a".repeat(64),
    sessionId: "55000000-0000-4000-8000-0000000000aa" as never,
    ...(admission === "host-person" ? { admittedBy: "host-person" as const } : {}),
    ...(admission === "hub-roster" ? { admittedBy: "hub-roster" as const } : {}),
    ...(accessLevel === undefined ? {} : { accessLevel }),
  };
  bindPrincipalRouteContext(request, { principal, scopeId: DEVICE_ID as never });
  return request;
}

async function answerOf(response: Response | undefined): Promise<unknown> {
  if (response === undefined) throw new Error("the route did not answer");
  return response.json();
}

async function pausedRun(f: Fixture): Promise<string> {
  const definitionId = f.harness.enable("triage");
  const runId = await f.harness.start(definitionId, "start-1");
  f.harness.receiver.plan({ refuse: { answer: "other-refusal", message: "The service said no." } });
  f.harness.script(runId).agent("triage", { brief: "Triage it." });
  await f.harness.settle(runId);
  return runId;
}

/** Enables the file the way the sheet does: read it, then send what the page showed. */
async function enableThroughRoute(
  f: Fixture,
  overrides: Readonly<Record<string, unknown>> = {},
): Promise<unknown> {
  const sheet = decodeAnswer.definition(
    await answerOf(
      await f.route(
        windowRequest(
          `definition?projectId=${PROJECT_ID}&name=triage&choices=${encodeURIComponent(JSON.stringify(CHOICES))}`,
        ),
      ),
    ),
  );
  if (sheet.status !== "found" || sheet.declaration.status !== "described") {
    throw new Error("the sheet did not describe the file");
  }
  if (sheet.facts.status !== "read") throw new Error("the sheet did not read the facts");
  return answerOf(
    await f.route(
      windowRequest("commands", {
        kind: "enable",
        projectId: PROJECT_ID,
        name: "triage",
        commandId: "enable-1",
        sourceDigest: sheet.file.digest,
        declarationDigest: sheet.declaration.digest,
        factsDigest: sheet.facts.factsDigest,
        choices: CHOICES,
        ...(sheet.triggers === undefined ? {} : { expectedGeneration: sheet.triggers.generation }),
        ...overrides,
      }),
    ),
  );
}

describe("workflow routes", () => {
  it("answers only /api/workflows paths, refuses a request off loopback and answers a preflight", async () => {
    const f = newFixture();

    expect(await f.route(new Request("http://127.0.0.1/api/playbooks"))).toBeUndefined();
    const offLoopback = await f.route(
      new Request(`https://octant.example/api/workflows/runs?projectId=${PROJECT_ID}`, {
        headers: { "x-octant-window-capability": CAPABILITY },
      }),
    );
    expect(offLoopback?.status).toBe(400);
    expect(decodeAnswer.refusal(await answerOf(offLoopback))).toMatchObject({
      reason: "not-loopback",
    });
    const preflight = await f.route(
      new Request("http://127.0.0.1/api/workflows/commands", { method: "OPTIONS" }),
    );
    expect(preflight?.status).toBe(204);
    const unknown = await f.route(windowRequest("nowhere"));
    expect(unknown?.status).toBe(404);
  });

  it("reads definitions, one definition's sheet, runs, one run, a step and a run's revision", async () => {
    const f = newFixture();
    expect(await enableThroughRoute(f)).toMatchObject({ status: "enabled" });
    const started = decodeAnswer.command(
      await answerOf(
        await f.route(
          windowRequest("commands", {
            kind: "start",
            projectId: PROJECT_ID,
            name: "triage",
            commandId: "start-route-1",
            input: { ticket: 1 },
          }),
        ),
      ),
    );
    if (started.status !== "started") throw new Error("the start was refused");
    const runId = started.runId;
    await f.harness.driver.idle();
    f.harness.script(runId).step("fetch", { note: "x" }, "done");
    await f.harness.settle(runId);

    const definitions = decodeAnswer.definitions(
      await answerOf(await f.route(windowRequest(`definitions?projectId=${PROJECT_ID}`))),
    );
    expect(definitions).toMatchObject({
      status: "page",
      items: [{ name: "triage", file: { status: "present" }, enabled: { active: true } }],
    });

    const sheet = decodeAnswer.definition(
      await answerOf(
        await f.route(windowRequest(`definition?projectId=${PROJECT_ID}&name=triage`)),
      ),
    );
    expect(sheet).toMatchObject({
      status: "found",
      name: "triage",
      declaration: { status: "described" },
      facts: { status: "read" },
      enabled: { snapshot: { level: "auto" } },
      diff: { status: "same" },
    });

    const runs = decodeAnswer.runs(
      await answerOf(
        await f.route(
          windowRequest(`runs?projectId=${PROJECT_ID}&workflow=triage&status=running&limit=100`),
        ),
      ),
    );
    expect(runs.status === "page" && runs.items.map((item) => item.runId)).toEqual([runId]);

    const run = decodeAnswer.run(
      await answerOf(await f.route(windowRequest(`run?runId=${runId}`))),
    );
    expect(run).toMatchObject({ status: "found", run: { runId }, waits: [] });

    const step = decodeAnswer.step(
      await answerOf(await f.route(windowRequest(`step?runId=${runId}&seq=1`))),
    );
    expect(step).toMatchObject({ status: "found" });

    const revision = decodeAnswer.revision(
      await answerOf(await f.route(windowRequest(`revision?runId=${runId}`))),
    );
    expect(revision).toMatchObject({
      status: "found",
      name: "triage",
      current: { status: "read" },
      definitionActive: true,
    });
  });

  it("shows a changed file against the enabled revision, and a file never described says so", async () => {
    const f = newFixture();
    expect(await enableThroughRoute(f)).toMatchObject({ status: "enabled" });
    writeFileSync(
      join(f.root, ".octant", "workflows", "triage.ts"),
      SOURCE.replace("Triage", "Triage everything"),
    );

    const changed = decodeAnswer.definition(
      await answerOf(
        await f.route(windowRequest(`definition?projectId=${PROJECT_ID}&name=triage`)),
      ),
    );
    expect(changed).toMatchObject({
      status: "found",
      diff: { status: "changed", firstLine: 2 },
    });

    // A second file, never described, with Workflows off: no declaration is shown for it.
    writeFileSync(join(f.root, ".octant", "workflows", "fresh.ts"), `${SOURCE}// fresh\n`);
    f.harness.policy.on = false;
    const fresh = decodeAnswer.definition(
      await answerOf(await f.route(windowRequest(`definition?projectId=${PROJECT_ID}&name=fresh`))),
    );
    expect(fresh).toMatchObject({
      status: "found",
      declaration: { status: "not-described", reason: "workflows-off" },
      diff: { status: "not-enabled" },
    });
  });

  it("lists a file holding a control character as not text, and shows a file holding a secret as withheld", async () => {
    const f = newFixture();
    const folder = join(f.root, ".octant", "workflows");
    writeFileSync(join(folder, "controls.ts"), `${SOURCE}\u0001\n`);
    writeFileSync(
      join(folder, "secret.ts"),
      `${SOURCE}const key = "sk-${"AbCdEfGh12345678".repeat(2)}";\n`,
    );

    const definitions = decodeAnswer.definitions(
      await answerOf(await f.route(windowRequest(`definitions?projectId=${PROJECT_ID}`))),
    );
    expect(definitions).toMatchObject({
      status: "page",
      items: [
        { name: "controls", file: { status: "invalid-text" } },
        { name: "secret", file: { status: "present" } },
        { name: "triage", file: { status: "present" } },
      ],
    });

    const controls = decodeAnswer.definition(
      await answerOf(
        await f.route(windowRequest(`definition?projectId=${PROJECT_ID}&name=controls`)),
      ),
    );
    expect(controls).toEqual({ status: "file-invalid-text" });

    const secret = decodeAnswer.definition(
      await answerOf(
        await f.route(windowRequest(`definition?projectId=${PROJECT_ID}&name=secret`)),
      ),
    );
    expect(secret).toMatchObject({
      status: "found",
      redactionChanged: true,
      declaration: { status: "withheld", reason: "source-contains-secret" },
    });
    expect(secret.status === "found" && secret.source).not.toContain("sk-");
  });

  it("sends each command kind to the service with what the sheet carried", async () => {
    const f = newFixture();
    const runId = await pausedRun(f);
    const pausedAt = f.harness.run(runId).pause?.version ?? 0;
    const command = vi.spyOn(f.service, "command");
    const send = async (body: unknown) => {
      const response = await f.route(windowRequest("commands", body));
      return { status: response?.status, body: await answerOf(response) };
    };

    for (const kind of ["continue-at-reset", "retry", "run-again"] as const) {
      const answered = await send({ kind, runId, commandId: `${kind}-1`, pausedAt });
      // Whatever the engine decides, the answer is a typed one and the command reached it.
      expect(answered.body).toMatchObject({ status: expect.stringMatching(/^(done|refused)$/) });
    }
    const reauthorized = await send({
      kind: "reauthorize",
      runId,
      commandId: "reauthorize-1",
      pausedAt,
      revisionId: "7d000000-0000-4000-8000-0000000000bb",
      factsDigest: `sha256:${"1".repeat(64)}`,
    });
    expect(reauthorized.body).toMatchObject({ status: "refused" });
    expect(command.mock.calls.map(([, sent]) => sent.kind)).toEqual([
      "continue-at-reset",
      "retry",
      "run-again",
      "reauthorize",
    ]);
    expect(command.mock.calls[3]?.[1]).toMatchObject({
      kind: "reauthorize",
      runId,
      commandId: "reauthorize-1",
      pausedAt,
      revisionId: "7d000000-0000-4000-8000-0000000000bb",
      factsDigest: `sha256:${"1".repeat(64)}`,
    });
  });

  it("continues a pause once, refuses a stale pause and answers a cancel and its repeat", async () => {
    const f = newFixture();
    const runId = await pausedRun(f);
    const pausedAt = f.harness.run(runId).pause?.version ?? 0;
    const send = async (body: unknown) => {
      const response = await f.route(windowRequest("commands", body));
      return { status: response?.status, body: await answerOf(response) };
    };

    const stale = await send({ kind: "continue", runId, commandId: "continue-2", pausedAt: 999 });
    expect(stale.status).toBe(409);
    expect(stale.body).toMatchObject({ status: "refused", reason: "pause-changed" });
    const continued = await send({ kind: "continue", runId, commandId: "continue-1", pausedAt });
    expect(continued.status).toBe(200);
    expect(decodeAnswer.command(continued.body)).toMatchObject({ status: "done" });
    const cancelled = await send({ kind: "cancel", runId, commandId: "cancel-1", reason: "no" });
    expect(cancelled.status).toBe(200);
    expect(decodeAnswer.command(cancelled.body)).toMatchObject({ status: "done" });
    const repeated = await send({ kind: "cancel", runId, commandId: "cancel-1", reason: "no" });
    expect(decodeAnswer.command(repeated.body)).toMatchObject({ status: "done", repeated: true });
  });

  it("disables a workflow and validates a file through the route", async () => {
    const f = newFixture();
    expect(await enableThroughRoute(f)).toMatchObject({ status: "enabled" });

    const valid = await f.route(
      windowRequest("commands", {
        kind: "validate",
        projectId: PROJECT_ID,
        name: "triage",
        choices: CHOICES,
      }),
    );
    expect(valid?.status).toBe(200);
    expect(decodeAnswer.command(await answerOf(valid))).toMatchObject({ status: "valid" });
    const disabled = await f.route(
      windowRequest("commands", {
        kind: "disable",
        projectId: PROJECT_ID,
        name: "triage",
        commandId: "disable-1",
      }),
    );
    expect(disabled?.status).toBe(200);
    expect(decodeAnswer.command(await answerOf(disabled))).toMatchObject({ status: "disabled" });
  });

  it("refuses every route to a device that is not the host's person, and a window that does not hold the Project", async () => {
    const f = newFixture();
    const runId = await pausedRun(f);
    const cancel = { kind: "cancel", runId, commandId: "cancel-1" };
    const validate = { kind: "validate", projectId: PROJECT_ID, name: "triage", choices: CHOICES };
    const principals: ReadonlyArray<readonly [string, (path: string, body?: unknown) => Request]> =
      [
        [
          "approve and steer",
          (path, body) => deviceRequest("host-person", path, body, "approve-and-steer"),
        ],
        ["read only", (path, body) => deviceRequest("host-person", path, body, "read-only")],
        ["agent grant", (path, body) => deviceRequest("agent-grant", path, body)],
        ["hub-introduced", (path, body) => deviceRequest("hub-roster", path, body)],
      ];

    for (const [label, request] of principals) {
      for (const [path, body] of [
        [`runs?projectId=${PROJECT_ID}`, undefined],
        [`run?runId=${runId}`, undefined],
        ["commands", cancel],
        // A read in the service, a write to the remote gate: refused to a non-person here too.
        ["commands", validate],
      ] as const) {
        const response = await f.route(request(path, body));
        expect(response?.status, `${label} ${path}`).toBe(403);
        expect(decodeAnswer.refusal(await answerOf(response))).toMatchObject({
          reason: "not-the-person",
        });
      }
    }
    expect(f.harness.run(runId).ended).toBeUndefined();

    // The service refuses the same principals on its own, so another door cannot let one in.
    const hub = deviceRequest("hub-roster", "runs");
    const hubPrincipal = readPrincipalRouteContext(hub)?.principal;
    if (hubPrincipal === undefined) throw new Error("no bound principal");
    expect(
      await f.service.validate(
        { kind: "person", principal: hubPrincipal },
        { projectId: PROJECT_ID, name: "triage", choices: CHOICES },
      ),
    ).toEqual({ status: "refused", reason: "not-the-person" });

    // A window whose workspace does not hold the Project is refused by the service.
    const otherProject = await f.route(
      windowRequest("runs?projectId=6a0c2f1e-3b4d-4e5f-8a6b-7c8d9e0f1a2c"),
    );
    expect(otherProject?.status).toBe(403);
    expect(decodeAnswer.refusal(await answerOf(otherProject))).toMatchObject({
      reason: "not-held",
    });
  });

  it("answers a device the host's person paired at Full as that person", async () => {
    const f = newFixture();
    await pausedRun(f);

    const response = await f.route(deviceRequest("host-person", `runs?projectId=${PROJECT_ID}`));

    expect(response?.status).toBe(200);
    expect(decodeAnswer.runs(await answerOf(response))).toMatchObject({ status: "page" });
  });

  it("refuses enable and validate while Workflows is off, and still reads, cancels, disables and answers a pause", async () => {
    const f = newFixture();
    const runId = await pausedRun(f);
    const pausedAt = f.harness.run(runId).pause?.version ?? 0;
    writeFileSync(join(f.root, ".octant", "workflows", "fresh.ts"), SOURCE);
    f.harness.policy.on = false;
    const send = async (body: unknown) => {
      const response = await f.route(windowRequest("commands", body));
      return { status: response?.status, body: await answerOf(response) };
    };

    const enable = await send({
      kind: "enable",
      projectId: PROJECT_ID,
      name: "fresh",
      commandId: "enable-off",
      sourceDigest: `sha256:${"2".repeat(64)}`,
      declarationDigest: `sha256:${"3".repeat(64)}`,
      factsDigest: `sha256:${"4".repeat(64)}`,
      choices: CHOICES,
    });
    expect(enable).toMatchObject({ status: 409, body: { reason: "workflows-off" } });
    const validate = await send({
      kind: "validate",
      projectId: PROJECT_ID,
      name: "fresh",
      choices: CHOICES,
    });
    expect(validate).toMatchObject({ status: 409, body: { reason: "workflows-off" } });

    expect((await f.route(windowRequest(`runs?projectId=${PROJECT_ID}`)))?.status).toBe(200);
    expect((await f.route(windowRequest(`definitions?projectId=${PROJECT_ID}`)))?.status).toBe(200);
    const continued = await send({ kind: "continue", runId, commandId: "continue-off", pausedAt });
    expect(continued).toMatchObject({ status: 200, body: { status: "done" } });
    const disabled = await send({
      kind: "disable",
      projectId: PROJECT_ID,
      name: "triage",
      commandId: "disable-off",
    });
    expect(disabled).toMatchObject({ status: 200, body: { status: "disabled" } });
    const cancelled = await send({ kind: "cancel", runId, commandId: "cancel-off" });
    expect(cancelled).toMatchObject({ status: 200, body: { status: "done" } });
  });

  it("refuses a malformed request, an unknown field, a body too large, and answers a later slice's command as not built", async () => {
    const f = newFixture();
    const post = async (body: unknown, extra: Partial<RequestInit> = {}) =>
      f.route(
        new Request("http://127.0.0.1/api/workflows/commands", {
          method: "POST",
          headers: { "content-type": "application/json", "x-octant-window-capability": CAPABILITY },
          body: typeof body === "string" ? body : JSON.stringify(body),
          ...extra,
        }),
      );

    expect((await post("{not json"))?.status).toBe(400);
    expect((await post({ kind: "nope" }))?.status).toBe(400);
    expect(
      (
        await post({
          kind: "cancel",
          runId: UNKNOWN_RUN,
          commandId: "c",
          principal: { kind: "local-user" },
        })
      )?.status,
    ).toBe(400);
    expect((await post({ kind: "cancel", runId: UNKNOWN_RUN }))?.status).toBe(400);
    expect((await post("x".repeat(300 * 1_024)))?.status).toBe(413);
    expect((await post({ kind: "signal" }))?.status).toBe(400);
    expect((await f.route(windowRequest("runs")))?.status).toBe(400);
    expect((await f.route(windowRequest(`runs?projectId=${PROJECT_ID}&limit=101`)))?.status).toBe(
      400,
    );
    expect((await f.route(windowRequest(`runs?projectId=${PROJECT_ID}&extra=1`)))?.status).toBe(
      400,
    );
    expect((await f.route(windowRequest(`run?runId=${UNKNOWN_RUN}`)))?.status).toBe(404);
    expect(
      (await f.route(windowRequest(`runs?projectId=${PROJECT_ID}&cursor=not-a-cursor`)))?.status,
    ).toBe(400);
  });

  describe("a question", () => {
    const QUESTION = {
      title: "Open a pull request?",
      choices: ["Open", { value: "Hold", requireReason: true }],
      timeout: "10 minutes",
    };

    async function askingRun(
      f: Fixture,
      name = "triage",
    ): Promise<{
      readonly runId: string;
      readonly requestId: string;
    }> {
      const runId = await f.harness.start(f.harness.enable(name), `start-${name}`);
      f.harness.script(runId).ask("ship", QUESTION);
      await f.harness.settle(runId);
      return { runId, requestId: scriptedWorkflowQuestionRequestId(runId, 1, 1) };
    }

    const send = async (f: Fixture, body: unknown) => {
      const response = await f.route(windowRequest("commands", body));
      return { status: response?.status, body: await answerOf(response) };
    };

    it("is answered and withdrawn through the commands route, and a repeat answers its first outcome", async () => {
      const f = newFixture();
      const answered = await askingRun(f, "answered");
      const withdrawn = await askingRun(f, "withdrawn");
      const command = vi.spyOn(f.service, "command");

      const answer = {
        kind: "answer",
        runId: answered.runId,
        requestId: answered.requestId,
        attempt: 1,
        choice: "Open",
        commandId: "answer-1",
      };
      const first = await send(f, answer);
      expect(first.status).toBe(200);
      expect(decodeAnswer.command(first.body)).toMatchObject({ status: "done", repeated: false });
      expect(command.mock.calls[0]?.[1]).toMatchObject({
        kind: "answer",
        requestId: answered.requestId,
        attempt: 1,
        choice: "Open",
      });
      expect(decodeAnswer.command((await send(f, answer)).body)).toMatchObject({
        status: "done",
        repeated: true,
      });
      const closed = await send(f, {
        kind: "withdraw",
        runId: withdrawn.runId,
        requestId: withdrawn.requestId,
        attempt: 1,
        commandId: "withdraw-1",
      });
      expect(closed.status).toBe(200);
      expect(decodeAnswer.command(closed.body)).toMatchObject({ status: "done" });
      expect(f.harness.names(withdrawn.runId).at(-1)).toBe("step-settled");
    });

    it("refuses an invalid answer as 400 and a question that is no longer open as 409, each with no receipt", async () => {
      const f = newFixture();
      const asked = await askingRun(f);
      const answer = (commandId: string, choice: string, reason?: string) => ({
        kind: "answer",
        runId: asked.runId,
        requestId: asked.requestId,
        attempt: 1,
        choice,
        commandId,
        ...(reason === undefined ? {} : { reason }),
      });

      expect(await send(f, answer("unknown-choice", "Maybe"))).toMatchObject({
        status: 400,
        body: { status: "refused", reason: "invalid-answer" },
      });
      expect(await send(f, answer("no-reason", "Hold"))).toMatchObject({
        status: 400,
        body: { reason: "invalid-answer" },
      });
      f.harness.clock.advance(10 * 60_000 + 1);
      expect(await send(f, answer("too-late", "Open"))).toMatchObject({
        status: 409,
        body: { reason: "not-open" },
      });
      for (const id of ["unknown-choice", "no-reason", "too-late"]) {
        expect(
          f.harness.store.projection.receipt(scriptedWorkflowReceiptId("command", id)),
          id,
        ).toBeUndefined();
      }
    });

    it("refuses a malformed answer or withdrawal and a field it does not know", async () => {
      const f = newFixture();
      const asked = await askingRun(f);

      for (const body of [
        { kind: "answer", runId: asked.runId, commandId: "a" },
        {
          kind: "answer",
          runId: asked.runId,
          requestId: asked.requestId,
          attempt: 0,
          choice: "Open",
          commandId: "a",
        },
        {
          kind: "answer",
          runId: asked.runId,
          requestId: asked.requestId,
          attempt: 1,
          choice: "",
          commandId: "a",
        },
        { kind: "withdraw", runId: asked.runId, requestId: asked.requestId, attempt: 1 },
        {
          kind: "withdraw",
          runId: asked.runId,
          requestId: asked.requestId,
          attempt: 1,
          commandId: "w",
          pausedAt: 1,
        },
      ]) {
        expect((await send(f, body)).status).toBe(400);
      }
    });

    it("refuses every principal but the host's person, also for a question that is open", async () => {
      const f = newFixture();
      const asked = await askingRun(f);
      const body = {
        kind: "answer",
        runId: asked.runId,
        requestId: asked.requestId,
        attempt: 1,
        choice: "Open",
        commandId: "answer-1",
      };

      for (const [label, request] of [
        ["approve and steer", deviceRequest("host-person", "commands", body, "approve-and-steer")],
        ["read only", deviceRequest("host-person", "commands", body, "read-only")],
        ["agent grant", deviceRequest("agent-grant", "commands", body)],
        ["hub-introduced", deviceRequest("hub-roster", "commands", body)],
      ] as const) {
        const response = await f.route(request);
        expect(response?.status, label).toBe(403);
      }
      expect(f.harness.run(asked.runId).steps[0]?.attempts[0]?.settled).toBeUndefined();
      const full = await f.route(deviceRequest("host-person", "commands", body));
      expect(full?.status).toBe(200);
    });

    it("journals an answer while Workflows is off", async () => {
      const f = newFixture();
      const asked = await askingRun(f);
      f.harness.policy.on = false;

      const response = await send(f, {
        kind: "answer",
        runId: asked.runId,
        requestId: asked.requestId,
        attempt: 1,
        choice: "Open",
        commandId: "answer-off",
      });

      expect(response).toMatchObject({ status: 200, body: { status: "done" } });
      expect(f.harness.names(asked.runId).at(-1)).toBe("step-settled");
    });
  });

  describe("a signal wait", () => {
    const WAIT = { signal: true, timeout: "10 minutes" };

    async function waitingRun(
      f: Fixture,
      name = "triage",
    ): Promise<{ readonly runId: string; readonly waitId: string }> {
      const runId = await f.harness.start(f.harness.enable(name), `start-${name}`);
      f.harness.script(runId).wait("go", WAIT);
      await f.harness.settle(runId);
      return { runId, waitId: "1:1" };
    }

    const send = async (f: Fixture, body: unknown) => {
      const response = await f.route(windowRequest("commands", body));
      return { status: response?.status, body: await answerOf(response) };
    };

    it("lists the open wait with its id in the run answer", async () => {
      const f = newFixture();
      const waiting = await waitingRun(f);

      const response = await f.route(windowRequest(`run?runId=${waiting.runId}`));
      expect(response?.status).toBe(200);
      expect(decodeAnswer.run(await answerOf(response))).toMatchObject({
        status: "found",
        waits: [
          {
            waitId: "1:1",
            seq: 1,
            attempt: 1,
            name: "go",
            kind: "signal",
            deadline: f.harness.clock.in(10 * 60_000),
          },
        ],
      });
      await send(f, { kind: "signal", ...waiting, signalId: "sig-1", value: 1 });
      const after = await f.route(windowRequest(`run?runId=${waiting.runId}`));
      expect(decodeAnswer.run(await answerOf(after))).toMatchObject({ waits: [] });
    });

    it("delivers a signal, answers a repeat with its first outcome, and refuses its id for another value", async () => {
      const f = newFixture();
      const waiting = await waitingRun(f);
      const signal = { kind: "signal", ...waiting, signalId: "sig-1", value: { go: true } };

      const first = await send(f, signal);
      expect(first.status).toBe(200);
      expect(decodeAnswer.command(first.body)).toMatchObject({ status: "done", repeated: false });
      expect(decodeAnswer.command((await send(f, signal)).body)).toMatchObject({
        status: "done",
        repeated: true,
      });
      expect(await send(f, { ...signal, value: { go: false } })).toMatchObject({
        status: 409,
        body: { status: "refused", reason: "signal-id-reused" },
      });
      expect(f.harness.names(waiting.runId).at(-1)).toBe("step-settled");
    });

    it("refuses a signal for a wait that is not open as 409, and leaves no receipt", async () => {
      const f = newFixture();
      const waiting = await waitingRun(f);

      expect(
        await send(f, { kind: "signal", ...waiting, waitId: "1:2", signalId: "sig-1", value: 1 }),
      ).toMatchObject({ status: 409, body: { reason: "wait-not-open" } });
      f.harness.clock.advance(10 * 60_000 + 1);
      expect(
        await send(f, { kind: "signal", ...waiting, signalId: "sig-2", value: 1 }),
      ).toMatchObject({ status: 409, body: { reason: "wait-not-open" } });
      for (const id of ["sig-1", "sig-2"]) {
        expect(
          f.harness.store.projection.receipt(
            scriptedWorkflowReceiptId(`signal:${waiting.runId}`, id),
          ),
          id,
        ).toBeUndefined();
      }
    });

    it("refuses a malformed signal, an id over 128 bytes, a command id, a missing run and a value over 64 KiB", async () => {
      const f = newFixture();
      const waiting = await waitingRun(f);
      const signal = { kind: "signal", ...waiting, signalId: "sig-1", value: 1 };

      for (const body of [
        { ...signal, signalId: undefined },
        { ...signal, signalId: "s".repeat(129) },
        { ...signal, signalId: "" },
        { ...signal, commandId: "not-a-key-of-a-signal" },
        { ...signal, waitId: undefined },
      ]) {
        expect((await send(f, body)).status).toBe(400);
      }
      expect(await send(f, { ...signal, runId: UNKNOWN_RUN })).toMatchObject({ status: 404 });
      expect(await send(f, { ...signal, value: "x".repeat(65 * 1_024) })).toMatchObject({
        status: 400,
        body: { reason: "value-too-large" },
      });
    });

    it("refuses every principal but the host's person", async () => {
      const f = newFixture();
      const waiting = await waitingRun(f);
      const body = { kind: "signal", ...waiting, signalId: "sig-1", value: 1 };

      for (const [label, request] of [
        ["approve and steer", deviceRequest("host-person", "commands", body, "approve-and-steer")],
        ["read only", deviceRequest("host-person", "commands", body, "read-only")],
        ["agent grant", deviceRequest("agent-grant", "commands", body)],
        ["hub-introduced", deviceRequest("hub-roster", "commands", body)],
      ] as const) {
        expect((await f.route(request))?.status, label).toBe(403);
      }
      expect(f.harness.run(waiting.runId).steps[0]?.attempts[0]?.settled).toBeUndefined();
      expect((await f.route(deviceRequest("host-person", "commands", body)))?.status).toBe(200);
    });

    it("journals a signal while Workflows is off", async () => {
      const f = newFixture();
      const waiting = await waitingRun(f);
      f.harness.policy.on = false;

      const response = await send(f, { kind: "signal", ...waiting, signalId: "sig-off", value: 1 });

      expect(response).toMatchObject({ status: 200, body: { status: "done" } });
      expect(f.harness.names(waiting.runId).at(-1)).toBe("step-settled");
    });
  });

  it("answers turn-owner for a folder turn a run claimed and refuses a malformed query", async () => {
    const f = newFixture();
    const definitionId = f.harness.enable("triage");
    const runId = await f.harness.start(definitionId, "start-1");
    f.harness.receiver.plan({ reply: "All good." });
    f.harness.script(runId).agent("triage", { brief: "Triage it." });
    await f.harness.settle(runId);
    const turn = f.harness.receiver.runningTurns()[0];
    if (turn === undefined) throw new Error("the agent step has no running turn");

    const owned = await f.route(
      windowRequest(`turn-owner?mode=work&threadId=${turn.threadId}&turnId=${turn.turnId}`),
    );
    const other = await f.route(
      windowRequest(`turn-owner?mode=work&threadId=${turn.threadId}&turnId=another`),
    );
    const malformed = await f.route(
      windowRequest(`turn-owner?mode=work&threadId=${turn.threadId}`),
    );

    expect(owned?.status).toBe(200);
    expect(decodeAnswer.turnOwner(await answerOf(owned))).toEqual({
      status: "owned",
      runId,
      workflow: "triage",
      projectId: PROJECT_ID,
    });
    expect(decodeAnswer.turnOwner(await answerOf(other))).toEqual({ status: "not-owned" });
    expect(malformed?.status).toBe(400);
    expect(decodeAnswer.refusal(await answerOf(malformed))).toMatchObject({ reason: "malformed" });
  });

  it("the definition answer names the providers that refuse unattended turns", async () => {
    const f = newFixture();
    f.unattended = ["provider-one", "provider-two"];

    const sheet = decodeAnswer.definition(
      await answerOf(
        await f.route(windowRequest(`definition?projectId=${PROJECT_ID}&name=triage`)),
      ),
    );

    expect(sheet).toMatchObject({
      status: "found",
      refusesUnattended: ["provider-one", "provider-two"],
    });
  });

  it("answers workflows-unavailable until the engine is attached", async () => {
    const f = newFixture();
    const detached = createScriptedWorkflowRouteHandler({
      windowAuthorityStore: f.windows,
      service: () => undefined,
      now: () => 1,
    });

    const response = await detached(windowRequest(`runs?projectId=${PROJECT_ID}`));

    expect(response?.status).toBe(503);
    expect(decodeAnswer.refusal(await answerOf(response))).toMatchObject({
      reason: "workflows-unavailable",
    });
  });

  it("never sends an answer past the route bound", async () => {
    const f = newFixture();
    vi.spyOn(f.service, "runs").mockReturnValue({
      status: "page",
      items: [],
      next: "x".repeat(SCRIPTED_WORKFLOW_ROUTE_ANSWER_BYTES),
    });

    const response = await f.route(windowRequest(`runs?projectId=${PROJECT_ID}`));

    expect(response?.status).toBe(500);
    expect(decodeAnswer.refusal(await answerOf(response))).toMatchObject({
      reason: "answer-too-large",
    });
  });
});

it("uses the generation from Review at Enable and refuses Repair of a superseded generation", async () => {
  const f = newFixture();
  const projectBinding = vi.fn(async () => undefined);
  const bindings = new ScriptedWorkflowBindings({
    workflows: f.harness.store.projection,
    routines: f.harness.host.automation,
    store: {
      appendDefinitionLifecycleChanged: () => {
        throw new Error("No routine should be archived.");
      },
    },
    now: () => decodeUtcTimestamp(f.harness.clock.now()),
    wake: () => undefined,
    execute: () => {
      throw new Error("No routine should be written.");
    },
    projectBinding,
    prepareFile: async () => undefined,
    prepareEvent: async () => undefined,
    prepareRearm: async () => {
      throw new Error("No routine should be rearmed.");
    },
    prepareFinish: async () => undefined,
  });
  f.service.bindRoutineTriggers(bindings);
  const repair = vi.spyOn(bindings, "repair");
  const schedule = { trigger: { kind: "interval", minutes: 30 } };
  expect(await enableThroughRoute(f, { triggers: [schedule] })).toMatchObject({
    status: "enabled",
  });
  expect(
    await enableThroughRoute(f, { commandId: "enable-stale", expectedGeneration: 0 }),
  ).toMatchObject({
    status: "refused",
    reason: "stale-generation",
  });
  const enabled = decodeAnswer.command(await enableThroughRoute(f, { commandId: "enable-fresh" }));
  if (enabled.status !== "enabled")
    throw new Error("Expected the reviewed revision to be enabled.");
  repair.mockClear();
  const scope = { projectId: PROJECT_ID, name: "triage" };
  const staleRepair = await f.route(
    windowRequest("commands", { kind: "repair-triggers", ...scope, expectedGeneration: 1 }),
  );
  expect(staleRepair?.status).toBe(409);
  expect(decodeAnswer.refusal(await answerOf(staleRepair))).toMatchObject({
    reason: "stale-generation",
  });
  expect(repair).not.toHaveBeenCalled();

  const preparing = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<undefined>();
  projectBinding.mockImplementationOnce(() => {
    preparing.resolve();
    return resume.promise;
  });
  const repairing = f.route(
    windowRequest("commands", { kind: "repair-triggers", ...scope, expectedGeneration: 2 }),
  );
  await preparing.promise;
  try {
    const saved = await f.route(
      windowRequest("commands", {
        kind: "change-triggers",
        ...scope,
        expectedRevisionId: enabled.revisionId,
        expectedGeneration: 2,
        triggers: [],
      }),
    );
    expect(saved?.status).toBe(200);
  } finally {
    resume.resolve(undefined);
  }
  expect(decodeAnswer.refusal(await answerOf(await repairing))).toMatchObject({
    reason: "stale-generation",
  });
  repair.mockClear();
  expect(
    await enableThroughRoute(f, { commandId: "enable-fresh", expectedGeneration: 1 }),
  ).toMatchObject({
    status: "enabled",
    repeated: true,
  });
  expect(repair).not.toHaveBeenCalled();
});

it("keeps every trigger control and generation command behind the person's route", async () => {
  const f = newFixture();
  const binding = "f8a62ad1-ed24-4f9d-8926-eebcca6dd5a7";
  const waitId = "088c4014-c00d-458f-9b83-c9b91fa5206b";
  const base = { projectId: PROJECT_ID, name: "triage" };
  const control = { automationId: binding, expectedVersion: 1 };
  const commands = [
    {
      kind: "change-triggers",
      ...base,
      expectedRevisionId: "1b668e51-3cba-4aed-9c12-8d3d5c1874ce",
      expectedGeneration: 0,
      triggers: [],
    },
    { kind: "repair-triggers", ...base, expectedGeneration: 0 },
    ...[
      {
        kind: "rearm-file-automation",
        sourceIdentity: "a".repeat(64),
        observationRevision: 1,
        batchDigest: "b".repeat(64),
        disposition: "skip",
      },
      { kind: "change-file-automation-activity-window", change: { kind: "clear" } },
      { kind: "arm-finish-wait" },
      { kind: "cancel-finish-wait", waitId },
      { kind: "run-missed-finish-wait", waitId, runNowRequestId: binding },
    ].map((body) => ({ kind: "control-trigger", ...base, control: { ...control, ...body } })),
  ];
  const triggers = vi.spyOn(f.service, "triggers").mockResolvedValue({
    status: "changed",
    triggers: { generation: 2, items: [], incomplete: false, bindings: [] },
  });
  const unpinned = await f.route(
    windowRequest("commands", {
      kind: "change-triggers",
      ...base,
      expectedGeneration: 0,
      triggers: [],
    }),
  );
  expect(unpinned?.status).toBe(400);
  expect(triggers).not.toHaveBeenCalled();
  for (const command of commands) {
    const denied = await f.route(deviceRequest("host-person", "commands", command, "read-only"));
    expect(denied?.status).toBe(403);
    const accepted = await f.route(windowRequest("commands", command));
    expect(accepted?.status).toBe(200);
    expect(decodeAnswer.command(await answerOf(accepted))).toMatchObject({
      status: "changed",
      triggers: { generation: 2 },
    });
  }
  expect(triggers).toHaveBeenCalledTimes(commands.length);
});
