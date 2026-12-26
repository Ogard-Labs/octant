import { decodeScriptedWorkflowTriggerChoices } from "@octant/contracts/scripted-workflow-triggers";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { decodeProject, type Project } from "@octant/contracts";
import {
  SCRIPTED_WORKFLOW_DEFINITION_AGGREGATE_TYPE,
  type ScriptedWorkflowPrincipal,
} from "@octant/contracts/scripted-workflows";
import type { ScriptedWorkflowAuthorityFactSources } from "./scriptedWorkflowAuthorityFacts";
import {
  ScriptedWorkflowDefinitions,
  liveScriptedWorkflowFilePort,
  type ScriptedWorkflowFilePort,
  type ScriptedWorkflowEnableChoices,
  type ScriptedWorkflowEnableRequest,
  type ScriptedWorkflowReview,
} from "./scriptedWorkflowDefinitions";
import type { ScriptedWorkflowDescription } from "./scriptedWorkflowActivations";
import { scriptedWorkflowDigest } from "./scriptedWorkflowRunDriver";
import { PROJECT_ID, ScriptedTestHarness } from "./scriptedTestScript.test-support";

/*
 * The definitions service on the layer A test host: real files in a temporary
 * Project folder, the real journal and projection, and a describe port that
 * records every call in place of a worker.
 */

const PERSON: ScriptedWorkflowPrincipal = { kind: "local-user" };
const SOURCE = [
  "export default workflow({",
  '  description: "Triage",',
  '  run: async (w) => { await w.agent("look"); },',
  "});",
  "",
].join("\n");
const SECRET_SOURCE = `${SOURCE}const key = "sk-${"AbCdEfGh12345678".repeat(2)}";\n`;
const CHOICES: ScriptedWorkflowEnableChoices = {
  level: "auto",
  defaultModel: { providerInstanceId: "provider-test", model: "model-test" },
  models: {},
};

class Fixture {
  readonly harness = new ScriptedTestHarness();
  readonly root = realpathSync(mkdtempSync(join(tmpdir(), "octant-workflow-project-")));
  readonly outside = mkdtempSync(join(tmpdir(), "octant-workflow-outside-"));
  readonly describeCalls: string[] = [];
  declaration: unknown = { concurrency: 1 };
  project: Project | undefined;
  describeWith: ((source: string) => ScriptedWorkflowDescription) | undefined;
  switchedOn = true;
  platformSupported = true;
  providerEnabled = true;
  readonly unattendedRefusers = new Set<string>();
  #active = 0;
  maxActiveDescribes = 0;
  #uuid = 0;

  constructor() {
    mkdirSync(join(this.root, ".octant", "workflows"), { recursive: true });
  }

  write(name: string, text: string): void {
    writeFileSync(join(this.root, ".octant", "workflows", `${name}.ts`), text);
  }

  readonly sources: ScriptedWorkflowAuthorityFactSources = {
    hostId: () => "host-1",
    readProject: () => this.project,
    readProviderInstance: () => ({ enabled: this.providerEnabled }),
    offeredModelIds: () => ["model-test"],
    readThread: () => undefined,
  };

  /** The service on the harness's current host, as a restarted host builds it again. */
  service(
    files: ScriptedWorkflowFilePort = liveScriptedWorkflowFilePort,
  ): ScriptedWorkflowDefinitions {
    return new ScriptedWorkflowDefinitions({
      files,
      store: this.harness.store,
      ownership: this.harness.host.ownership,
      projectRoot: () => this.root,
      describe: async (source) => {
        this.describeCalls.push(source);
        this.#active += 1;
        this.maxActiveDescribes = Math.max(this.maxActiveDescribes, this.#active);
        await new Promise((resolve) => setTimeout(resolve, 5));
        this.#active -= 1;
        return (
          this.describeWith?.(source) ?? { status: "described", declaration: this.declaration }
        );
      },
      switchedOn: () => this.switchedOn,
      platformSupported: () => this.platformSupported,
      facts: this.sources,
      providerRefusesUnattended: (id) => this.unattendedRefusers.has(id),
      uuid: () => `00000000-0000-4000-8000-${String((this.#uuid += 1)).padStart(12, "0")}`,
    });
  }

  close(): void {
    this.harness.close();
    rmSync(this.root, { recursive: true, force: true });
    rmSync(this.outside, { recursive: true, force: true });
  }
}

const fixtures: Fixture[] = [];
afterEach(() => {
  for (const f of fixtures.splice(0)) f.close();
});

function newFixture(): Fixture {
  const f = new Fixture();
  fixtures.push(f);
  f.write("triage", SOURCE);
  return f;
}

function projectWithAction(f: Fixture, command: string, directory = "."): Project {
  const now = "2026-12-17T10:00:00.000Z";
  const binding = { canonicalRoot: f.root };
  return decodeProject({
    id: PROJECT_ID,
    type: "work",
    name: "Triage",
    lifecycle: "active",
    pinned: false,
    rank: "0/1",
    version: 1,
    createdAt: now,
    updatedAt: now,
    binding,
    bindingHistory: [
      {
        revisionId: "af100000-1111-4111-8111-111111111111",
        revision: 1,
        currentBinding: binding,
        actor: { kind: "local-user", actorId: PROJECT_ID },
        changedAt: now,
      },
    ],
    actions: [{ id: "af100000-1111-4111-8111-111111111112", name: "Test", command, directory }],
  });
}

type Reviewed = Extract<ScriptedWorkflowReview, { status: "reviewed" }>;

async function reviewed(
  service: ScriptedWorkflowDefinitions,
  choices = CHOICES,
  name = "triage",
): Promise<Reviewed> {
  const review = await service.review(PROJECT_ID, name, { principal: PERSON, choices });
  if (review.status !== "reviewed") throw new Error(`review refused: ${review.status}`);
  return review;
}

/** The Enable request the person's sheet would send for what it showed. */
function requestFor(
  review: Reviewed,
  overrides: Partial<ScriptedWorkflowEnableRequest> = {},
): ScriptedWorkflowEnableRequest {
  if (review.declaration.status !== "described" || review.facts.status !== "read") {
    throw new Error("the review has no declaration or facts to enable");
  }
  return {
    projectId: PROJECT_ID,
    name: "triage",
    sourceDigest: review.file.digest,
    declarationDigest: review.declaration.digest,
    ...(typeof review.declaration.declaration === "object" &&
    review.declaration.declaration !== null &&
    "commands" in review.declaration.declaration
      ? { commandsReviewed: true as const }
      : {}),
    factsDigest: review.facts.factsDigest,
    choices: CHOICES,
    commandId: randomUUID(),
    principal: PERSON,
    admit: () => true,
    ...overrides,
  };
}

describe("workflow definitions", () => {
  it("a new file needs review", async () => {
    const f = newFixture();
    const service = f.service();

    const discovered = await service.discover(PROJECT_ID);

    expect(discovered).toEqual({
      status: "discovered",
      workflows: [
        {
          name: "triage",
          status: "read",
          digest: scriptedWorkflowDigest(SOURCE),
          bytes: SOURCE.length,
          state: "needs-review",
        },
      ],
    });
    // Discovery lists names and digests only: it never starts a worker.
    expect(f.describeCalls).toEqual([]);
  });

  it("the review shows the file's digest", async () => {
    const f = newFixture();
    const service = f.service();

    const review = await reviewed(service);

    expect(review.file.digest).toBe(scriptedWorkflowDigest(SOURCE));
    expect(review.source).toBe(SOURCE);
    expect(review.redactionChanged).toBe(false);
    expect(review.callSites).toEqual({ agent: 1, command: 0, ask: 0, wait: 0, start: 0 });
    expect(review.declaration.status).toBe("described");
    expect(review.facts.status).toBe("read");
    expect(review.enabled).toBeUndefined();
    expect(f.describeCalls).toEqual([SOURCE]);
  });

  it("an enabled file changed on disk shows as changed since review", async () => {
    const f = newFixture();
    const service = f.service();
    expect((await service.enable(requestFor(await reviewed(service)))).status).toBe("enabled");

    f.write("triage", `${SOURCE}// edited\n`);

    const discovered = await service.discover(PROJECT_ID);
    expect(discovered.status === "discovered" && discovered.workflows[0]).toMatchObject({
      status: "read",
      state: "changed-since-review",
    });
  });

  it("refuses enable when the declaration changed but the source did not", async () => {
    const f = newFixture();
    const service = f.service();
    const request = requestFor(await reviewed(service));

    f.declaration = { concurrency: 2 };
    const outcome = await service.enable(request);

    expect(outcome).toMatchObject({
      status: "refused",
      reason: "changed-since-review",
      changed: "declaration",
    });
    expect(f.harness.store.projection.definitionIdByName(PROJECT_ID, "triage")).toBeUndefined();
  });

  it("refuses an older review sheet that did not show the command it would enable", async () => {
    const f = newFixture();
    f.project = projectWithAction(f, "bun run test");
    f.declaration = { commands: { tests: { run: "bun run test" } } };
    const service = f.service();
    const request = requestFor(await reviewed(service));
    const { commandsReviewed, ...older } = request;
    expect(commandsReviewed).toBe(true);
    expect(await service.enable(older)).toMatchObject({
      status: "refused",
      reason: "invalid-choices",
    });
    const enabled = await service.enable(request);
    expect(enabled.status).toBe("enabled");
    expect(await service.enable(older)).toMatchObject({
      status: "refused",
      reason: "command-id-reused",
    });
  });

  it("rechecks a saved action that changed while Enable inspected its folder", async () => {
    const f = newFixture();
    f.project = projectWithAction(f, "bun run test");
    f.declaration = { commands: { tests: { action: "Test" } } };
    const request = requestFor(await reviewed(f.service()));
    let checkedRoot = false;
    const service = f.service({
      ...liveScriptedWorkflowFilePort,
      stat: async (path) => {
        const stat = await liveScriptedWorkflowFilePort.stat(path);
        if (path === f.root) {
          if (checkedRoot) f.project = projectWithAction(f, "bun run changed");
          checkedRoot = true;
        }
        return stat;
      },
    });
    expect(await service.enable(request)).toMatchObject({
      status: "refused",
      reason: "changed-since-review",
      changed: "declaration",
    });
  });

  it("binds a saved action to review, then replays the enabled command after the action changes", async () => {
    const f = newFixture();
    const service = f.service();
    mkdirSync(join(f.root, "client"));
    f.project = projectWithAction(f, "bun run test", "client");
    f.declaration = { commands: { tests: { action: "Test", env: ["CI"] } } };
    const first = await reviewed(service);
    expect(first.declaration).toMatchObject({
      status: "described",
      declaration: {
        commands: { tests: { action: "Test", run: "bun run test", folder: "client", env: ["CI"] } },
      },
    });
    f.project = projectWithAction(f, "bun run test:unit");
    expect(await service.enable(requestFor(first))).toMatchObject({
      status: "refused",
      reason: "changed-since-review",
      changed: "declaration",
    });
    const enabled = await service.enable(requestFor(await reviewed(service)));
    if (enabled.status !== "enabled") throw new Error("expected Enable to succeed");
    f.project = projectWithAction(f, "bun run something-else");
    expect((await reviewed(service)).state).toBe("changed-since-review");
    f.harness.restart();
    expect(f.harness.store.projection.revision(enabled.revisionId)?.commandsReviewed).toBe(true);
    expect(f.harness.store.projection.revision(enabled.revisionId)?.declaration).toMatchObject({
      commands: { tests: { run: "bun run test:unit", folder: "." } },
    });
    const run = await f.harness.start(enabled.definitionId);
    const activation = f.harness.script(run).activationId;
    expect(f.harness.driver.described(run, activation, f.declaration)).toMatchObject({
      type: "begin",
    });
    expect(
      f.harness.driver.described(run, activation, {
        commands: { tests: { action: "Other", env: ["CI"] } },
      }),
    ).toMatchObject({ type: "diverged" });
  });

  it("replays a pre-command revision whose metadata already included an action and run", async () => {
    const { harness } = newFixture();
    const declaration = { commands: { old: { action: "report", run: "metadata" } } };
    const id = harness.enable("triage", "auto", { source: SOURCE, declaration });
    const run = await harness.start(id);
    const activation = harness.script(run).activationId;
    expect(harness.driver.described(run, activation, declaration)).toEqual({ type: "begin" });
  });

  it("detects an extra worker key while replaying a reviewed action reference", async () => {
    const f = newFixture();
    const service = f.service();
    f.project = projectWithAction(f, "bun run test");
    f.declaration = { commands: { tests: { action: "Test" } } };
    const enabled = await service.enable(requestFor(await reviewed(service)));
    if (enabled.status !== "enabled") throw new Error("expected Enable to succeed");
    const run = await f.harness.start(enabled.definitionId);
    const activation = f.harness.script(run).activationId;
    expect(
      f.harness.driver.described(run, activation, {
        commands: { tests: { action: "Test" }, ["__proto__"]: null },
      }),
    ).toMatchObject({ type: "diverged" });
  });

  it("never reuses a cached action across Projects with identical workflow files", async () => {
    const f = newFixture();
    const service = f.service();
    f.project = projectWithAction(f, "bun run test");
    f.declaration = { commands: { tests: { action: "Test" } } };
    await reviewed(service);
    f.switchedOn = false;
    expect(await service.review(randomUUID(), "triage", { principal: PERSON })).toMatchObject({
      declaration: { status: "unavailable", reason: "workflows-off" },
    });
  });

  it("refuses invalid commands before review or validation can approve them", async () => {
    const f = newFixture();
    const service = f.service();
    f.project = projectWithAction(f, "bun run test");
    symlinkSync(f.outside, join(f.root, "link"));
    for (const command of [
      { action: "Unknown" },
      { action: "Test", run: "override" },
      { action: "Test", folder: "." },
      { run: "test", folder: "../sibling" },
      { run: "test", folder: "link" },
      { run: "test", folder: "missing" },
      { run: "test", where: "agent-checkout" },
      { run: "test", env: ["PATH"] },
      { run: "test", env: ["X", "X"] },
      { run: "test", timeout: "61 minutes" },
      { run: "test", extra: true },
      { run: "é".repeat(4097) },
    ]) {
      f.declaration = { commands: { tests: command } };
      expect(
        await service.check(PROJECT_ID, "triage"),
        JSON.stringify(command).slice(0, 80),
      ).toMatchObject({
        status: "refused",
        reason: "invalid",
        message: expect.stringContaining("tests"),
      });
    }
    f.project = projectWithAction(f, `echo sk-${"AbCdEfGh12345678".repeat(2)}`);
    f.declaration = { commands: { tests: { action: "Test" } } };
    const review = await reviewed(service);
    expect(review.declaration.status).toBe("invalid");
    expect(JSON.stringify(review)).not.toContain("AbCdEfGh");
  });

  it("measures the full declaration after expanding saved action references", async () => {
    const f = newFixture();
    const service = f.service();
    f.project = projectWithAction(f, "x".repeat(1000));
    f.declaration = {
      commands: Object.fromEntries(
        Array.from({ length: 32 }, (_, i) => [`test-${i}`, { action: "Test" }]),
      ),
    };
    expect(await service.check(PROJECT_ID, "triage")).toMatchObject({
      status: "refused",
      reason: "too-large",
      part: "declaration",
    });
    expect(await service.enable(requestFor(await reviewed(service)))).toMatchObject({
      status: "refused",
      reason: "too-large",
      part: "declaration",
    });
  });

  it("reviews a Code checkout subfolder without assuming it already exists in the Project", async () => {
    const f = newFixture();
    const service = f.service();
    f.project = decodeProject({
      ...projectWithAction(f, "bun run test"),
      type: "code",
      codeAccessPersistence: "current-session",
    });
    f.declaration = {
      commands: { tests: { run: "bun run test", where: "agent-checkout", folder: "generated" } },
    };
    expect((await service.enable(requestFor(await reviewed(service)))).status).toBe("enabled");
  });

  it("validates a literal command at Auto and refuses it below Auto", async () => {
    const f = newFixture();
    const service = f.service();
    f.project = projectWithAction(f, "bun run test");
    f.declaration = {
      commands: { tests: { run: "bun run test", env: ["CI"], timeout: "1 hour" } },
    };
    const request = requestFor(await reviewed(service));
    expect((await service.validate(request)).status).toBe("valid");
    expect(
      await service.enable({ ...request, choices: { ...CHOICES, level: "auto-accept-edits" } }),
    ).toMatchObject({
      status: "refused",
      reason: "invalid-choices",
    });
  });

  it("refuses enable as changed-since-review when the file changed", async () => {
    const f = newFixture();
    const service = f.service();
    const request = requestFor(await reviewed(service));

    f.write("triage", `${SOURCE}// edited\n`);

    expect(await service.enable(request)).toMatchObject({
      status: "refused",
      reason: "changed-since-review",
      changed: "source",
    });
  });

  it("names a file that went missing between review and enable", async () => {
    const f = newFixture();
    const service = f.service();
    const request = requestFor(await reviewed(service));

    rmSync(join(f.root, ".octant", "workflows", "triage.ts"));

    expect(await service.enable(request)).toMatchObject({
      status: "refused",
      reason: "file-missing",
    });
  });

  it("refuses enable as facts-changed when a fact moved while the sheet was open", async () => {
    const f = newFixture();
    const service = f.service();
    const review = await reviewed(service);
    const request = requestFor(review);

    f.providerEnabled = false;
    const outcome = await service.enable(request);

    expect(outcome.status).toBe("refused");
    if (outcome.status !== "refused" || outcome.reason !== "facts-changed") {
      throw new Error("expected facts-changed");
    }
    // The sheet shows the new facts, and the person acts again on them.
    const factsDigest = outcome.factsDigest ?? "";
    expect(factsDigest).not.toBe("");
    expect(factsDigest).not.toBe(request.factsDigest);
    expect(f.harness.store.projection.definitionIdByName(PROJECT_ID, "triage")).toBeUndefined();
    const again = await service.enable({ ...request, factsDigest });
    expect(again.status).toBe("enabled");
  });

  it("reads the facts again right before the append, after every await", async () => {
    const f = newFixture();
    const service = f.service();
    const request = requestFor(await reviewed(service));
    // The describe is the last await before the commit: a fact that moves during it is caught.
    f.describeWith = () => {
      f.providerEnabled = false;
      return { status: "described", declaration: f.declaration };
    };

    expect(await service.enable(request)).toMatchObject({
      status: "refused",
      reason: "facts-changed",
    });
  });

  it("refuses a source holding a secret before describing it, even when redaction would break the code", async () => {
    for (const source of [
      SECRET_SOURCE,
      `${SOURCE}const apiKey = "abcdef123";\n`,
      "/* authorization: Basic xyz */\nexport default 1;\n",
    ]) {
      const f = newFixture();
      f.write("triage", source);
      // Redaction turns `"abcdef123"` into an array literal and eats a comment's end.
      f.describeWith = (described) =>
        described.includes("[redacted]")
          ? { status: "invalid", message: "The redacted source does not run." }
          : { status: "described", declaration: f.declaration };
      const service = f.service();

      const review = await service.review(PROJECT_ID, "triage", {
        principal: PERSON,
        choices: CHOICES,
      });
      if (review.status !== "reviewed") throw new Error("the review was refused");
      expect(review.redactionChanged).toBe(true);
      expect(review.source).not.toContain("sk-");
      expect(review.declaration).toEqual({ status: "withheld", reason: "source-contains-secret" });

      expect(
        await service.validate({
          projectId: PROJECT_ID,
          name: "triage",
          principal: PERSON,
          choices: CHOICES,
        }),
      ).toMatchObject({ status: "refused", reason: "source-contains-secret" });
      const outcome = await service.enable({
        projectId: PROJECT_ID,
        name: "triage",
        sourceDigest: review.file.digest,
        declarationDigest: "unused",
        factsDigest: "unused",
        choices: CHOICES,
        commandId: randomUUID(),
        principal: PERSON,
        admit: () => true,
      });
      expect(outcome).toMatchObject({ status: "refused", reason: "source-contains-secret" });
      // The worker is never given the secret, or the broken text.
      expect(f.describeCalls).toEqual([]);
      expect(f.harness.store.projection.definitionIdByName(PROJECT_ID, "triage")).toBeUndefined();
    }
  });

  it("refuses a provider that refuses unattended turns", async () => {
    const f = newFixture();
    f.unattendedRefusers.add("provider-test");
    const service = f.service();
    const request = requestFor(await reviewed(service));

    expect(await service.enable(request)).toMatchObject({
      status: "refused",
      reason: "provider-refuses-unattended",
    });
    expect(f.harness.store.projection.definitionIdByName(PROJECT_ID, "triage")).toBeUndefined();
  });

  it("validate refuses a provider that refuses unattended turns, as Enable does", async () => {
    const f = newFixture();
    f.unattendedRefusers.add("provider-test");
    const service = f.service();

    expect(
      await service.validate({
        projectId: PROJECT_ID,
        name: "triage",
        principal: PERSON,
        choices: CHOICES,
      }),
    ).toMatchObject({ status: "refused", reason: "provider-refuses-unattended" });
  });

  it("enable and validate refuse a level above the Project's highest, saying where to change it", async () => {
    const f = newFixture();
    f.project = { ...projectWithAction(f, "true"), accessLimit: "ask-first" } as Project;
    const service = f.service();
    const above = {
      status: "refused",
      reason: "invalid-choices",
      message:
        "Auto is above this Project's highest level, Ask first. Change it on the Project's page.",
    };
    const auto = { ...CHOICES, level: "auto" as const };

    expect(
      await service.enable(requestFor(await reviewed(service, auto), { choices: auto })),
    ).toMatchObject(above);
    expect(
      await service.validate({
        projectId: PROJECT_ID,
        name: "triage",
        principal: PERSON,
        choices: auto,
      }),
    ).toMatchObject(above);
    expect(f.harness.store.projection.definitionIdByName(PROJECT_ID, "triage")).toBeUndefined();

    const asks = { ...CHOICES, level: "ask-first" as const };
    expect(
      await service.enable(requestFor(await reviewed(service, asks), { choices: asks })),
    ).toMatchObject({ status: "enabled" });
  });

  it("refuses choices that do not match the declared models", async () => {
    const f = newFixture();
    f.declaration = { models: { fast: { provider: "p", model: "m" } } };
    const service = f.service();
    const request = requestFor(await reviewed(service));

    expect(await service.enable(request)).toMatchObject({
      status: "refused",
      reason: "invalid-choices",
    });
    const complete = {
      ...CHOICES,
      models: { fast: { providerInstanceId: "provider-test", model: "model-test" } },
    };
    const sheet = await reviewed(service, complete);
    expect((await service.enable(requestFor(sheet, { choices: complete }))).status).toBe("enabled");
  });

  it("a lost Enable answer retried after a restart returns the same revision", async () => {
    const f = newFixture();
    const request = requestFor(await reviewed(f.service()));
    const first = await f.service().enable(request);
    if (first.status !== "enabled") throw new Error("the first Enable was refused");

    f.harness.restart();
    const retried = await f.service().enable(request);

    expect(retried).toMatchObject({
      status: "enabled",
      revisionId: first.revisionId,
      definitionId: first.definitionId,
      repeated: true,
    });
    const definition = f.harness.store.projection.definition(first.definitionId);
    expect(definition?.version).toBe(1);
  });

  it("a lost Enable answer retried while Workflows is off still returns the first outcome", async () => {
    const f = newFixture();
    const service = f.service();
    const request = requestFor(await reviewed(service));
    const first = await service.enable(request);
    if (first.status !== "enabled") throw new Error("the first Enable was refused");

    f.switchedOn = false;
    const retried = await service.enable(request);

    expect(retried).toMatchObject({
      status: "enabled",
      revisionId: first.revisionId,
      repeated: true,
    });
    // The caller's authority is still checked before the first outcome is told.
    expect(await service.enable({ ...request, admit: () => false })).toMatchObject({
      status: "refused",
      reason: "unauthorized",
    });
    // A new command is still refused while off.
    expect(await service.enable({ ...request, commandId: randomUUID() })).toMatchObject({
      status: "refused",
      reason: "workflows-off",
    });
  });

  it("refuses an Enable when Workflows is switched off while the file is described", async () => {
    const f = newFixture();
    const service = f.service();
    const request = requestFor(await reviewed(service));
    f.describeWith = () => {
      f.switchedOn = false;
      return { status: "described", declaration: f.declaration };
    };

    expect(await service.enable(request)).toMatchObject({
      status: "refused",
      reason: "workflows-off",
    });
    expect(f.harness.store.projection.definitionIdByName(PROJECT_ID, "triage")).toBeUndefined();
  });

  it("answers a repeated command id with other content as command-id-reused", async () => {
    const f = newFixture();
    const service = f.service();
    const request = requestFor(await reviewed(service));
    expect((await service.enable(request)).status).toBe("enabled");

    const other = await service.enable({ ...request, choices: { ...CHOICES, level: "ask-first" } });

    expect(other).toMatchObject({ status: "refused", reason: "command-id-reused" });
  });

  it("a refused Enable writes no receipt", async () => {
    const f = newFixture();
    const service = f.service();
    const request = requestFor(await reviewed(service));
    f.write("triage", `${SOURCE}// edited\n`);
    expect((await service.enable(request)).status).toBe("refused");

    f.write("triage", SOURCE);

    expect((await service.enable(request)).status).toBe("enabled");
  });

  it("refuses when the live principal check answers no, and writes nothing", async () => {
    const f = newFixture();
    const service = f.service();
    const request = requestFor(await reviewed(service), { admit: () => false });

    expect(await service.enable(request)).toMatchObject({
      status: "refused",
      reason: "unauthorized",
    });
    expect(f.harness.store.projection.definitionIdByName(PROJECT_ID, "triage")).toBeUndefined();
  });

  it("a cold read of a never-described file while off says the declaration is unavailable, with no worker started", async () => {
    const f = newFixture();
    f.switchedOn = false;
    const service = f.service();

    const review = await service.review(PROJECT_ID, "triage", {
      principal: PERSON,
      choices: CHOICES,
    });

    expect(review.status).toBe("reviewed");
    if (review.status !== "reviewed") return;
    expect(review.declaration).toEqual({ status: "unavailable", reason: "workflows-off" });
    expect(review.file.digest).toBe(scriptedWorkflowDigest(SOURCE));
    expect(f.describeCalls).toEqual([]);
  });

  it("refuses describe-backed work while off or on an unsupported platform, with no worker started", async () => {
    const f = newFixture();
    const service = f.service();
    const request = requestFor(await reviewed(service));
    f.describeCalls.length = 0;

    f.switchedOn = false;
    expect(await service.enable(request)).toMatchObject({
      status: "refused",
      reason: "workflows-off",
    });
    expect(await service.validate(request)).toMatchObject({ status: "refused" });

    f.switchedOn = true;
    f.platformSupported = false;
    expect(await service.enable(request)).toMatchObject({
      status: "refused",
      reason: "unsupported-platform",
    });
    expect(f.describeCalls).toEqual([]);
  });

  it("runs one describe at a time, host-wide", async () => {
    const f = newFixture();
    f.write("other", SOURCE);
    const service = f.service();

    await Promise.all([
      service.review(PROJECT_ID, "triage", { principal: PERSON, choices: CHOICES }),
      service.review(PROJECT_ID, "other", { principal: PERSON, choices: CHOICES }),
      service.review(PROJECT_ID, "triage", { principal: PERSON, choices: CHOICES }),
    ]);

    expect(f.describeCalls).toHaveLength(3);
    expect(f.maxActiveDescribes).toBe(1);
  });

  it("shows a describe failure as Invalid with its message", async () => {
    const f = newFixture();
    f.describeWith = () => ({ status: "invalid", message: "boom at the top level" });
    const service = f.service();

    const review = await service.review(PROJECT_ID, "triage", {
      principal: PERSON,
      choices: CHOICES,
    });

    expect(review).toMatchObject({
      status: "reviewed",
      declaration: { status: "invalid", message: "boom at the top level" },
    });
  });

  it("checking a file needs no model choices and returns its shape, never its source", async () => {
    const f = newFixture();
    f.declaration = { models: { fast: {}, deep: {} }, input: { type: "object" } };
    const service = f.service();

    const check = await service.check(PROJECT_ID, "triage");

    expect(check).toEqual({
      status: "valid",
      callSites: { agent: 1, command: 0, ask: 0, wait: 0, start: 0 },
      models: ["fast", "deep"],
      declarationBytes: expect.any(Number),
      input: true,
      output: false,
    });
    const text = JSON.stringify(check);
    for (const line of SOURCE.split("\n").filter((line) => line.length > 4)) {
      expect(text).not.toContain(line);
    }
  });

  it("checking an invalid file returns its diagnostic, and checking while Workflows is off is refused without a worker", async () => {
    const f = newFixture();
    f.describeWith = () => ({ status: "invalid", message: "boom at the top level" });
    const service = f.service();

    expect(await service.check(PROJECT_ID, "triage")).toEqual({
      status: "refused",
      reason: "invalid",
      message: "boom at the top level",
    });

    f.describeCalls.length = 0;
    f.switchedOn = false;
    expect(await service.check(PROJECT_ID, "triage")).toEqual({
      status: "refused",
      reason: "workflows-off",
    });
    expect(f.describeCalls).toEqual([]);
  });

  it("validates the whole payload Enable would journal and names the part that is too large", async () => {
    const f = newFixture();
    const service = f.service();
    const ok = await service.validate({
      projectId: PROJECT_ID,
      name: "triage",
      principal: PERSON,
      choices: CHOICES,
    });
    expect(ok.status).toBe("valid");

    f.declaration = { description: "x".repeat(33 * 1024) };
    const tooLarge = await service.validate({
      projectId: PROJECT_ID,
      name: "triage",
      principal: PERSON,
      choices: CHOICES,
    });

    expect(tooLarge).toMatchObject({ status: "refused", reason: "too-large", part: "declaration" });
    expect(f.harness.store.projection.definitionIdByName(PROJECT_ID, "triage")).toBeUndefined();
  });

  it("refuses a symbolic link in the folder or on the path to it", async () => {
    const f = newFixture();
    writeFileSync(join(f.outside, "secret.ts"), SOURCE);
    symlinkSync(join(f.outside, "secret.ts"), join(f.root, ".octant", "workflows", "linked.ts"));
    const service = f.service();

    const discovered = await service.discover(PROJECT_ID);
    expect(discovered.status === "discovered" && discovered.workflows).toContainEqual({
      name: "linked",
      status: "link",
    });
    expect(await service.review(PROJECT_ID, "linked", { principal: PERSON })).toMatchObject({
      status: "file-link",
    });

    // A folder that is itself a link, to a folder that holds a real file.
    rmSync(join(f.root, ".octant"), { recursive: true });
    mkdirSync(join(f.outside, "workflows"));
    writeFileSync(join(f.outside, "workflows", "triage.ts"), SOURCE);
    symlinkSync(f.outside, join(f.root, ".octant"));
    expect(await service.discover(PROJECT_ID)).toEqual({ status: "folder-link" });
    expect(await service.review(PROJECT_ID, "triage", { principal: PERSON })).toMatchObject({
      status: "folder-link",
    });
    expect(f.describeCalls).toEqual([]);
  });

  it("refuses a file over 128 KiB", async () => {
    const f = newFixture();
    f.write("big", "a".repeat(128 * 1024 + 1));
    const service = f.service();

    const discovered = await service.discover(PROJECT_ID);
    expect(discovered.status === "discovered" && discovered.workflows).toContainEqual({
      name: "big",
      status: "too-large",
    });
    expect(await service.review(PROJECT_ID, "big", { principal: PERSON })).toMatchObject({
      status: "file-too-large",
    });
    expect(f.describeCalls).toEqual([]);
  });

  it("refuses a file holding a control character other than tab, line feed or carriage return", async () => {
    const f = newFixture();
    // Each one is six bytes in JSON, so 128 KiB of them could not fit the 2 MiB answer.
    f.write("controls", "\u0001".repeat(128 * 1024));
    f.write("nul", `${SOURCE}\u0000`);
    f.write("tabbed", `${SOURCE}\t// tab, carriage return\r\n`);
    const service = f.service();

    const discovered = await service.discover(PROJECT_ID);
    const workflows = discovered.status === "discovered" ? discovered.workflows : [];
    expect(workflows).toContainEqual({ name: "controls", status: "invalid-text" });
    expect(workflows).toContainEqual({ name: "nul", status: "invalid-text" });
    expect(workflows.find((workflow) => workflow.name === "tabbed")?.status).toBe("read");
    expect(await service.review(PROJECT_ID, "controls", { principal: PERSON })).toMatchObject({
      status: "file-invalid-text",
    });
    expect(f.describeCalls).toEqual([]);
  });

  it("names a missing folder and a missing file", async () => {
    const f = newFixture();
    const service = f.service();
    expect(await service.review(PROJECT_ID, "absent", { principal: PERSON })).toMatchObject({
      status: "file-missing",
    });

    rmSync(join(f.root, ".octant"), { recursive: true });
    expect(await service.discover(PROJECT_ID)).toEqual({ status: "no-folder" });
  });

  it("refuses an Enable during an erasure of its Project", async () => {
    const f = newFixture();
    const service = f.service();
    const request = requestFor(await reviewed(service));

    const release = f.harness.host.ownership.raiseBarrier({
      kind: "project",
      projectId: PROJECT_ID,
    });
    expect(await service.enable(request)).toMatchObject({ status: "refused", reason: "erasing" });
    expect(f.harness.store.projection.definitionIdByName(PROJECT_ID, "triage")).toBeUndefined();

    release();
    expect((await service.enable(request)).status).toBe("enabled");
  });

  it("gives a definition recreated after an erasure a new identity and refuses starts bound to the old one", async () => {
    const f = newFixture();
    const service = f.service();
    const first = await service.enable(requestFor(await reviewed(service)));
    if (first.status !== "enabled") throw new Error("the first Enable was refused");

    // The purge's step after it erased the Project's records.
    f.harness.store.projection.forgetAggregates([
      {
        aggregateType: SCRIPTED_WORKFLOW_DEFINITION_AGGREGATE_TYPE,
        aggregateId: first.definitionId,
      },
    ]);
    const second = await service.enable(requestFor(await reviewed(service)));
    if (second.status !== "enabled") throw new Error("the second Enable was refused");

    expect(second.definitionId).not.toBe(first.definitionId);
    expect(second.revisionId).not.toBe(first.revisionId);
    const delayed = f.harness.driver.startRun({
      definitionId: first.definitionId,
      input: {},
      origin: "person",
      commandId: "delayed-start",
      principal: PERSON,
    });
    expect(delayed).toEqual({ status: "refused", reason: "not-enabled" });
    expect(
      f.harness.driver.startRun({
        definitionId: second.definitionId,
        input: {},
        origin: "person",
        commandId: "fresh-start",
        principal: PERSON,
      }).status,
    ).toBe("started");
  });

  it("keeps the definition id and epoch across a re-Enable, and Disable raises the epoch while off", async () => {
    const f = newFixture();
    const service = f.service();
    const first = await service.enable(requestFor(await reviewed(service)));
    if (first.status !== "enabled") throw new Error("the first Enable was refused");
    const projection = f.harness.store.projection;
    expect(projection.definition(first.definitionId)?.epoch).toBe(1);

    f.switchedOn = false;
    const disable = {
      projectId: PROJECT_ID,
      name: "triage",
      commandId: "disable-1",
      principal: PERSON,
      admit: () => true,
    };
    const disabled = await service.disable(disable);
    expect(disabled).toMatchObject({ status: "disabled", epoch: 2 });
    expect(projection.definition(first.definitionId)).toMatchObject({ active: false, epoch: 2 });
    // A lost answer retried gets the first one, and writes no second event.
    expect(await service.disable(disable)).toMatchObject({ status: "disabled", repeated: true });
    expect(projection.definition(first.definitionId)?.version).toBe(2);

    f.switchedOn = true;
    f.write("triage", `${SOURCE}// v2\n`);
    const again = await service.enable(requestFor(await reviewed(service)));
    expect(again).toMatchObject({ status: "enabled", definitionId: first.definitionId });
    // A re-Enable keeps the epoch Disable raised, so older runs stay Revoked.
    expect(projection.definition(first.definitionId)).toMatchObject({ active: true, epoch: 2 });
  });
});

it("publishes the reviewed revision and trigger plan together and retains it across replay", async () => {
  const f = newFixture();
  const service = f.service();
  f.declaration = {
    triggers: [{ kind: "weekly-local", weekdays: [1], localTime: "07:00" }],
    input: { type: "object", required: ["label"], properties: { label: { type: "string" } } },
  };
  const review = await reviewed(service);
  const schedule = { trigger: { kind: "weekly-local", weekdays: [1], localTime: "07:00" } };
  const invalid = decodeScriptedWorkflowTriggerChoices([schedule]);
  expect(await service.enable(requestFor(review, { triggers: invalid }))).toMatchObject({
    status: "refused",
    reason: "invalid-choices",
  });
  expect(f.harness.store.projection.definitionIdByName(PROJECT_ID, "triage")).toBeUndefined();
  const triggers = decodeScriptedWorkflowTriggerChoices([
    { ...schedule, input: { label: "report" } },
  ]);
  const request = requestFor(review, { triggers });
  const enabled = await service.enable(request);
  if (enabled.status !== "enabled") throw new Error(JSON.stringify(enabled));
  f.harness.restart();
  const definition = f.harness.store.projection.definition(enabled.definitionId);
  expect(definition?.triggerPlan).toMatchObject({ generation: 1, items: triggers });
  expect(definition?.enabled?.revisionId).toBe(enabled.revisionId);
  expect(await f.service().enable(request)).toMatchObject({ ...enabled, repeated: true });
  const changed = f.service().changeTriggers({
    projectId: PROJECT_ID,
    name: "triage",
    expectedRevisionId: enabled.revisionId,
    expectedGeneration: 1,
    triggers: [],
    principal: PERSON,
    admit: () => true,
  });
  expect(changed.status).toBe("changed");
  expect(f.harness.store.projection.definition(enabled.definitionId)).toMatchObject({
    enabled: { revisionId: enabled.revisionId },
    triggerPlan: { generation: 2, items: [] },
  });
});

it("refuses a first trigger reviewed before the workflow was re-enabled with Full access", async () => {
  const f = newFixture();
  const service = f.service();
  const original = await service.enable(requestFor(await reviewed(service)));
  if (original.status !== "enabled") throw new Error(JSON.stringify(original));
  const definition = () => f.harness.store.projection.definition(original.definitionId);
  const expectedGeneration = definition()?.triggerPlan?.generation ?? 0;
  const triggers = decodeScriptedWorkflowTriggerChoices([
    { trigger: { kind: "interval", minutes: 30 } },
  ]);
  const choices = { ...CHOICES, level: "full-access" } as const;
  const replacement = await service.enable(
    requestFor(await reviewed(service, choices), { choices, expectedGeneration }),
  );
  expect(replacement.status).toBe("enabled");
  expect(definition()?.enabled?.snapshot.level).toBe("full-access");
  expect(
    service.changeTriggers({
      projectId: PROJECT_ID,
      name: "triage",
      expectedRevisionId: original.revisionId,
      expectedGeneration,
      triggers,
      principal: PERSON,
      admit: () => true,
    }),
  ).toEqual({ status: "refused", reason: "stale-generation" });
  expect(definition()?.triggerPlan?.items ?? []).toEqual([]);
});

it("refuses Enable when a trigger was added while the person was enabling an edited file", async () => {
  const f = newFixture();
  const service = f.service();
  const originalChoices = { ...CHOICES, level: "ask-first" } as const;
  const original = await service.enable(
    requestFor(await reviewed(service, originalChoices), { choices: originalChoices }),
  );
  if (original.status !== "enabled") throw new Error(JSON.stringify(original));
  f.write("triage", `${SOURCE}// revised\n`);
  const stale = requestFor(await reviewed(service), { expectedGeneration: 0 });
  const enabling = service.enable(stale);
  const triggers = decodeScriptedWorkflowTriggerChoices([
    { trigger: { kind: "interval", minutes: 30 } },
  ]);

  expect(
    service.changeTriggers({
      ...stale,
      expectedRevisionId: original.revisionId,
      expectedGeneration: 0,
      triggers,
    }),
  ).toEqual({
    status: "changed",
  });
  expect(await enabling).toMatchObject({ status: "refused", reason: "stale-generation" });
  const { expectedGeneration: _generation, ...missingGeneration } = stale;
  expect(await service.enable(missingGeneration)).toMatchObject({
    status: "refused",
    reason: "stale-generation",
  });
  expect(f.harness.store.projection.definition(original.definitionId)).toMatchObject({
    enabled: { revisionId: original.revisionId, snapshot: { level: "ask-first" } },
    triggerPlan: { generation: 1, items: triggers },
  });

  const fresh = requestFor(await reviewed(service), { expectedGeneration: 1 });
  const enabled = await service.enable(fresh);
  expect(enabled).toMatchObject({ status: "enabled" });
  expect(f.harness.store.projection.definition(original.definitionId)?.triggerPlan).toMatchObject({
    generation: 2,
    items: triggers,
  });
  expect(await service.enable(fresh)).toMatchObject({ ...enabled, repeated: true });
  expect(await service.enable({ ...fresh, expectedGeneration: 2 })).toMatchObject({
    status: "refused",
    reason: "command-id-reused",
  });
});

it("refuses a stale Enable that would restore a removed trigger and a stale save of matching items", async () => {
  const f = newFixture();
  const service = f.service();
  const triggers = decodeScriptedWorkflowTriggerChoices([
    { trigger: { kind: "interval", minutes: 30 } },
  ]);
  const original = await service.enable(requestFor(await reviewed(service), { triggers }));
  if (original.status !== "enabled") throw new Error(JSON.stringify(original));
  const stale = requestFor(await reviewed(service), { expectedGeneration: 1, triggers });
  const remove = {
    ...stale,
    expectedRevisionId: original.revisionId,
    expectedGeneration: 1,
    triggers: [],
  };
  expect(service.changeTriggers(remove)).toEqual({ status: "changed" });
  expect(service.changeTriggers(remove)).toEqual({ status: "refused", reason: "stale-generation" });
  expect(await service.enable(stale)).toMatchObject({
    status: "refused",
    reason: "stale-generation",
  });
  expect(f.harness.store.projection.definition(original.definitionId)).toMatchObject({
    enabled: { revisionId: original.revisionId },
    triggerPlan: { generation: 2, items: [] },
  });
});

it("refuses a file-origin declaration that tries to propose an interactive source", async () => {
  const f = newFixture();
  f.declaration = { triggers: [{ kind: "file-arrival", directory: "." }] };
  expect((await reviewed(f.service())).declaration).toMatchObject({ status: "invalid" });
});

it("describes a readable edit for review while the enabled trigger keeps its pinned source", async () => {
  const f = newFixture();
  const original = f.service();
  const enabled = await original.enable(requestFor(await reviewed(original)));
  if (enabled.status !== "enabled") throw new Error(JSON.stringify(enabled));
  const revision = f.harness.store.projection.definition(enabled.definitionId)?.enabled;
  if (revision === undefined) throw new Error("The enabled revision is absent.");

  f.write("triage", "workflow({ async run() { return 5; } });");
  const edits = f.describeCalls.length;
  expect(await original.readTriggerSource(PROJECT_ID, "triage", revision.sourceDigest)).toBe(
    "readable",
  );
  expect(f.describeCalls.length).toBeGreaterThan(edits);
  expect(f.harness.store.projection.definition(enabled.definitionId)?.enabled).toEqual(revision);
  expect((await reviewed(original)).state).toBe("changed-since-review");

  rmSync(join(f.root, ".octant", "workflows", "triage.ts"));
  expect(await original.readTriggerSource(PROJECT_ID, "triage", revision.sourceDigest)).toBe(
    "unavailable",
  );
});
