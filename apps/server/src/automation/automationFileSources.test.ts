import { folderExternalInputReceipt } from "../folder/workExternalInput";
import { randomUUID } from "node:crypto";
import { mkdtemp, mkdir, realpath, rm, writeFile, rename } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  AggregateVersion,
  DEFAULT_AUTOMATION_FILE_ACTIVITY_WINDOW,
  EventActor,
  decodeAutomationCommand,
  type AutomationClientPrincipal,
  type AutomationThreadDefinition,
} from "@octant/contracts";
import { routineFileSourceAfterClear } from "@octant/domain/routine-file-source-presentation";
import { Schema } from "effect";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite } from "../persistence/sqlitePort";
import { liveWorkFilesystem, type WorkFilesystemPort } from "../folder/workFilesystemPort";
import { AutomationEventStore } from "./automationEventStore";
import { AutomationProjection } from "./automationProjection";
import { hydrateAutomationProjection } from "./automationProjection";
import { AutomationCommandService } from "./automationCommandService";
import { AutomationSchedulerService } from "./automationSchedulerService";
import { AutomationFileSources } from "./automationFileSources";
import {
  prepareAutomationFileRunAdmission,
  prepareAutomationFileDefinition,
} from "./automationFileSourceAuthority";
import { prepareAutomationFileSource } from "./automationFileSourceScan";
import { initialAutomationFileCheckpoint } from "./automationFileSourceState";
import {
  automationDefinitionFixture,
  automationDefinitionDraftFixture,
  automationLocalWindowPrincipal,
  automationRemoteDevicePrincipal,
  AUTOMATION_TEST_IDS,
} from "./automationTestFixtures";
import type { AutomationDispatchOffer } from "./automationDispatchPort";

import {
  Project,
  ProviderInstance,
  decodeAutomationId,
  decodeWindowId,
  decodeThreadId,
  type AutomationThreadRun,
} from "@octant/contracts";
import {
  decodeStartFolderThreadTurnCommand,
  decodeFolderTurnAccepted,
  decodeFolderTurnUpdated,
  FOLDER_TURN_CAPABILITIES,
} from "@octant/contracts/folder-turns";
import { createAutomationClient } from "../../../../packages/client-runtime/src/automationClient";
import { WindowAuthorityStore } from "../windowAuthorityStore";
import { FolderTurnProjection } from "../folder/folderTurnProjection";
import {
  AutomationDispatchService,
  buildAutomationAuthorityFactsFromHost,
} from "./automationDispatchService";
import { createAutomationFolderDispatchPort } from "./automationFolderDispatchPort";
import { createAutomationRouteHandler } from "./automationRoutes";
import { bindPrincipalRouteContext } from "../principalRouteContext";

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});
async function fixture(
  filesystem: WorkFilesystemPort = liveWorkFilesystem,
  missedRunPolicy: "skip" | "run-once" = "skip",
  resumeDirectory?: string,
  automaticStartLimit = 8,
) {
  const directory =
    resumeDirectory ?? (await realpath(await mkdtemp(join(tmpdir(), "octant-file-source-"))));
  if (resumeDirectory === undefined) {
    cleanups.push(() => rm(directory, { recursive: true, force: true }));
    await mkdir(join(directory, "Inbox"));
  }
  const connection = openSqlite(join(directory, "events.sqlite3"));
  let databaseClosed = false;
  const closeDatabase = () => {
    if (databaseClosed) return;
    connection.close();
    databaseClosed = true;
  };
  cleanups.push(async () => {
    closeDatabase();
  });
  const initialDefinition = automationDefinitionFixture({
    missedRunPolicy,
    trigger: {
      kind: "file-arrival",
      directory: "Inbox",
      includeExtensions: ["txt"],
      excludeDirectories: [],
      settleSeconds: 2,
      automaticStartLimit,
    },
    nextDueAt: null,
  });
  applyMigrations(connection, MIGRATIONS, () => initialDefinition.createdAt);
  const runtime = createPhase1RuntimeRegistries();
  const journal = new Journal({
    connection,
    registry: runtime.events,
    projections: runtime.projections,
    clock: () => initialDefinition.createdAt,
  });
  const store = new AutomationEventStore({
    journal,
    uuid: randomUUID,
    actor: Schema.decodeUnknownSync(EventActor)({
      kind: "local-user",
      actorId: AUTOMATION_TEST_IDS.actor,
    }),
  });
  const projection = runtime.automationProjection;
  if (resumeDirectory !== undefined && hydrateAutomationProjection({ store, projection }) !== "ok")
    throw new Error("Could not reload the original file source journal.");
  const definition = projection.getThreadDefinition(initialDefinition.id) ?? initialDefinition;
  let allowed = true;
  let folderBack = false;
  let monotonic = 0;
  let activity: "quiet" | "busy" | "unknown" = "quiet";
  let activityObserver: (() => Promise<"quiet" | "busy" | "unknown">) | undefined;
  let hint: (() => void) | undefined;
  let watchClosed = 0;
  const offers: AutomationDispatchOffer[] = [];
  const scheduler = new AutomationSchedulerService({
    store,
    projection,
    dispatch: {
      offer: (offer) => {
        offers.push(offer);
      },
    },
    now: () => definition.createdAt,
  });
  if (definition.trigger.kind !== "file-arrival") throw new Error("Expected file trigger");
  const root = await prepareAutomationFileSource({
    filesystem: liveWorkFilesystem,
    canonicalRoot: directory,
    bindingIdentity: "actual-host-project-binding",
    trigger: definition.trigger,
    signal: new AbortController().signal,
    current: () => true,
  });
  if (resumeDirectory === undefined)
    store.appendDefinitionCreated({
      automation: definition,
      fileSource: initialAutomationFileCheckpoint(root.sourceIdentity, definition.createdAt),
    });
  const sources = new AutomationFileSources({
    projection,
    scheduler,
    filesystem,
    watch: {
      watch: (_root, changed) => {
        hint = () => changed(undefined);
        return {
          close: () => {
            watchClosed += 1;
          },
        };
      },
    },
    recheckBoundFolder: async () => {
      if (folderBack) allowed = true;
    },
    authority: () =>
      allowed
        ? {
            canonicalRoot: directory,
            bindingIdentity: "actual-host-project-binding",
            current: () => allowed,
          }
        : undefined,
    activity: async () => (activityObserver === undefined ? activity : activityObserver()),
    now: () => definition.createdAt,
    monotonic: () => monotonic,
    wake: () => undefined,
  });
  cleanups.push(async () => {
    sources.close();
  });
  return {
    directory,
    closeDatabase,
    journal,
    definition,
    store,
    projection,
    scheduler,
    sources,
    offers,
    commands: new AutomationCommandService({
      store,
      projection,
      hostId: "local",
      clock: () => definition.createdAt,
    }),
    advance: () => {
      monotonic += 2_001;
    },
    hint: () => hint?.(),
    revoke: () => {
      allowed = false;
    },
    allow: () => {
      allowed = true;
    },
    /** The folder is there; the host has only not looked since it started. */
    findFolderOnNextLook: () => {
      folderBack = true;
    },
    observeActivity: (next: typeof activityObserver) => {
      activityObserver = next;
    },
    activity: (next: typeof activity) => {
      activity = next;
    },
    closed: () => watchClosed,
  };
}

async function heldFixture() {
  const host = await fixture();
  await host.sources.reconcile();
  host.advance();
  await host.sources.reconcile();
  await writeFile(join(host.directory, "Inbox/first.txt"), "first arrival");
  await host.sources.reconcile();
  host.advance();
  await host.sources.reconcile();
  const run = host.projection.latestRun(host.definition.id);
  if (run === undefined) throw new Error("Expected the ordinary automatic claim");
  host.store.appendRunStatusChanged({
    automationId: run.automationId,
    runId: run.id,
    previousLifecycle: run.lifecycle,
    lifecycle: "failed",
    failure: { reason: "runtime-failed", message: "Controlled fixture terminal result" },
    version: run.version + 1,
    expectedVersion: run.version,
    updatedAt: run.updatedAt,
  });
  await writeFile(
    join(host.directory, "Inbox/held.txt"),
    "changed through the retained busy window",
  );
  await host.sources.reconcile();
  host.advance();
  await host.sources.reconcile();
  expect(host.projection.getFileSource(host.definition.id)).toMatchObject({
    phase: "held",
    automaticStarts: 1,
    held: { files: ["held.txt"] },
  });
  return host;
}

function reviewCommand(
  host: Awaited<ReturnType<typeof fixture>>,
  disposition: "skip" | "run-once",
  principal: AutomationClientPrincipal = automationLocalWindowPrincipal(),
) {
  const definition = host.projection.getDefinition(host.definition.id);
  const source = host.projection.getFileSource(host.definition.id);
  if (definition === undefined || source === undefined) throw new Error("Missing held source");
  const command = decodeAutomationCommand({
    kind: "rearm-file-automation",
    automationId: definition.id,
    expectedVersion: definition.version,
    principal,
    origin: { kind: "interactive" },
    sourceIdentity: source.sourceIdentity,
    observationRevision: source.observationRevision,
    batchDigest: source.held?.digest ?? source.baselineDigest,
    disposition,
  });
  if (command.kind !== "rearm-file-automation") throw new Error("Expected review command");
  return command;
}

/** One change the person makes from the automation's page, at its current version. */
function personChange(
  host: Awaited<ReturnType<typeof fixture>>,
  change:
    | { readonly kind: "pause-automation" | "resume-automation" }
    | { readonly kind: "run-now-automation"; readonly runNowRequestId: string }
    | {
        readonly kind: "change-file-automation-activity-window";
        readonly change: { readonly kind: "clear" };
      },
  id = host.definition.id,
) {
  const definition = host.projection.getDefinition(id);
  if (definition === undefined) throw new Error("Missing definition");
  return host.commands.execute(
    decodeAutomationCommand({
      ...change,
      automationId: definition.id,
      expectedVersion: definition.version,
      principal: automationLocalWindowPrincipal(),
      origin: { kind: "interactive" },
    }),
  );
}

/** Two looks far enough apart that what stands in the folder counts as settled. */
async function settle(host: Awaited<ReturnType<typeof fixture>>) {
  await host.sources.reconcile();
  host.advance();
  await host.sources.reconcile();
}

/** An automation whose first file has just started a run. */
async function startedFixture(automaticStartLimit = 8) {
  const host = await fixture(liveWorkFilesystem, "skip", undefined, automaticStartLimit);
  await settle(host);
  await writeFile(join(host.directory, "Inbox/first.txt"), "first arrival");
  await settle(host);
  expect(host.offers).toHaveLength(1);
  return host;
}

function endLatestRun(
  host: Awaited<ReturnType<typeof fixture>>,
  run = host.projection.latestRun(host.definition.id),
) {
  if (run === undefined) throw new Error("Expected a run to end");
  host.store.appendRunStatusChanged({
    automationId: run.automationId,
    runId: run.id,
    previousLifecycle: run.lifecycle,
    lifecycle: "failed",
    failure: { reason: "runtime-failed", message: "Controlled fixture terminal result" },
    version: run.version + 1,
    expectedVersion: run.version,
    updatedAt: run.updatedAt,
  });
}

/** The person's choice about what the automation's page shows now. */
async function review(host: Awaited<ReturnType<typeof fixture>>, disposition: "skip" | "run-once") {
  const command = reviewCommand(host, disposition);
  const proof = await host.sources.prepareRearm({
    command,
    current: () => true,
    signal: new AbortController().signal,
  });
  return host.commands.execute(command, undefined, proof);
}

/** The person renames the automation in its editor, which checks its folder as every save does. */
async function saveEdit(host: Awaited<ReturnType<typeof fixture>>, id = host.definition.id) {
  const definition = host.projection.getDefinition(id);
  if (definition === undefined) throw new Error("Missing definition");
  const draft = automationDefinitionDraftFixture({
    trigger: definition.trigger,
    missedRunPolicy: definition.missedRunPolicy,
    displayName: "Edited input routine",
  });
  const prepared = await prepareAutomationFileDefinition({
    automationId: id,
    expectedVersion: definition.version,
    filesystem: liveWorkFilesystem,
    authority: {
      canonicalRoot: host.directory,
      bindingIdentity: "actual-host-project-binding",
      current: () => true,
    },
    definition: draft,
    current: () => true,
    signal: new AbortController().signal,
    now: () => host.definition.createdAt,
  });
  return host.commands.execute(
    decodeAutomationCommand({
      kind: "update-automation",
      automationId: id,
      expectedVersion: definition.version,
      principal: automationLocalWindowPrincipal(),
      origin: { kind: "interactive" },
      definition: draft,
    }),
    undefined,
    prepared,
  );
}

/** The files on disk, with an input folder that can be out for a while. */
function removableInput() {
  const input = { out: false };
  const filesystem: WorkFilesystemPort = {
    ...liveWorkFilesystem,
    lstat: async (path) => {
      if (input.out && path.endsWith("/Inbox")) throw new Error("The drive is out.");
      return liveWorkFilesystem.lstat(path);
    },
  };
  return { input, filesystem };
}

/** One finished run more than the automation's activity history holds. */
function fillHistory(host: Awaited<ReturnType<typeof fixture>>) {
  for (let run = 0; run <= DEFAULT_AUTOMATION_FILE_ACTIVITY_WINDOW; run += 1) {
    expect(
      personChange(host, { kind: "run-now-automation", runNowRequestId: randomUUID() }).kind,
    ).toBe("automation-run-accepted");
    endLatestRun(host, host.projection.activeRun(host.definition.id));
  }
  expect(host.projection.getFileSource(host.definition.id)).toMatchObject({
    phase: "needs-rearm",
    reason: "activity-history-limit",
  });
}

function clearHistory(host: Awaited<ReturnType<typeof fixture>>) {
  return personChange(host, {
    kind: "change-file-automation-activity-window",
    change: { kind: "clear" },
  });
}

describe("file input reconciliation on the host routine owner", () => {
  it.each([
    ["skip", true],
    ["skip", false],
    ["run-once", true],
    ["run-once", false],
  ] as const)(
    "retains an edited baseline's review across unavailable journal reload and %s recovery; arrivals=%s",
    async (missedRunPolicy, arrives) => {
      let unavailable = false;
      const filesystem: WorkFilesystemPort = {
        ...liveWorkFilesystem,
        lstat: async (path) => {
          if (unavailable && path.endsWith("/Inbox"))
            throw new Error("Transient input unavailable.");
          return liveWorkFilesystem.lstat(path);
        },
      };
      let host = await fixture(filesystem, missedRunPolicy);
      await writeFile(join(host.directory, "Inbox/baseline.txt"), "existing input");
      await host.sources.reconcile();
      host.advance();
      await host.sources.reconcile();
      const before = host.projection.getFileSource(host.definition.id);
      expect(before).toMatchObject({ baselineReady: true, phase: "watching", automaticStarts: 0 });
      const draft = automationDefinitionDraftFixture({
        trigger: host.definition.trigger,
        missedRunPolicy,
        displayName: "Edited input routine",
      });
      const currentDefinition = host.projection.getDefinition(host.definition.id);
      if (currentDefinition === undefined) throw new Error("Missing current definition.");
      const prepared = await prepareAutomationFileDefinition({
        automationId: host.definition.id,
        expectedVersion: currentDefinition.version,
        filesystem,
        authority: {
          canonicalRoot: host.directory,
          bindingIdentity: "actual-host-project-binding",
          current: () => true,
        },
        definition: draft,
        current: () => true,
        signal: new AbortController().signal,
        now: () => host.definition.createdAt,
      });
      const update = decodeAutomationCommand({
        kind: "update-automation",
        automationId: host.definition.id,
        expectedVersion: currentDefinition.version,
        principal: automationLocalWindowPrincipal(),
        origin: { kind: "interactive" },
        definition: draft,
      });
      expect(host.commands.execute(update, undefined, prepared)).toMatchObject({
        kind: "automation-updated",
      });
      expect(host.projection.getFileSource(host.definition.id)).toMatchObject({
        phase: "needs-rearm",
        reason: "definition-changed",
      });
      unavailable = true;
      await host.sources.reconcile();
      expect(host.projection.getFileSource(host.definition.id)?.phase).toBe("unavailable");
      const failedRevision = host.projection.getFileSource(host.definition.id)?.observationRevision;
      await host.sources.reconcile();
      expect(host.projection.getFileSource(host.definition.id)?.observationRevision).toBe(
        failedRevision,
      );
      host.sources.close();
      host.closeDatabase();
      host = await fixture(filesystem, missedRunPolicy, host.directory);
      expect(host.projection.getFileSource(host.definition.id)).toMatchObject({
        phase: "unavailable",
        reason: "definition-changed",
      });
      unavailable = false;
      if (arrives)
        await writeFile(join(host.directory, "Inbox/arrived.txt"), "arrived after editing");
      await host.sources.reconcile();
      host.advance();
      await host.sources.reconcile();
      expect(host.offers).toEqual([]);
      expect(host.projection.latestRun(host.definition.id)).toBeUndefined();
      expect(host.projection.getFileSource(host.definition.id)).toMatchObject({
        phase: "held",
        reason: "definition-changed",
        automaticStarts: 0,
        armGeneration: before?.armGeneration,
        baseline: before?.baseline,
        held: { files: arrives ? ["arrived.txt"] : [] },
      });
      const command = reviewCommand(host, "skip");
      const rearm = await host.sources.prepareRearm({
        command,
        current: () => true,
        signal: new AbortController().signal,
      });
      expect(host.commands.execute(command, undefined, rearm)).toMatchObject({
        kind: "automation-resumed",
      });
      expect(host.projection.getFileSource(host.definition.id)).toMatchObject({
        phase: "watching",
        armGeneration: 2,
        automaticStarts: 0,
      });
    },
  );

  it("delivers a settled source through normal Work dispatch, holds its output, and admits only an explicit protected reviewed batch", async () => {
    const host = await fixture();
    const definition = host.definition;
    const project = Schema.decodeUnknownSync(Project)({
      id: definition.projectId,
      name: "Local input Project",
      type: "work",
      lifecycle: "active",
      pinned: false,
      rank: "0/1",
      version: definition.projectVersion,
      createdAt: definition.createdAt,
      updatedAt: definition.updatedAt,
      binding: { canonicalRoot: host.directory },
      bindingHistory: [
        {
          revisionId: AUTOMATION_TEST_IDS.bindingRevision,
          revision: 1,
          currentBinding: { canonicalRoot: host.directory },
          actor: { kind: "local-user", actorId: AUTOMATION_TEST_IDS.actor },
          changedAt: definition.createdAt,
        },
      ],
    });
    if (project.type !== "work") throw new Error("Expected a Work Project");
    const projectSummary = { ...project, bindingRevisionId: project.bindingHistory[0].revisionId };
    const provider = Schema.decodeUnknownSync(ProviderInstance)({
      id: definition.executionProfile.providerInstanceId,
      displayName: "Controlled provider",
      driverKind: "codex",
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: definition.createdAt,
      updatedAt: definition.createdAt,
      configuration: { kind: "codex-cli", binaryPath: "/fixture/not-launched" },
    });
    const turns = new FolderTurnProjection();
    const delivered: string[] = [];
    const marked: string[] = [];
    const current = (run: AutomationThreadRun) =>
      host.projection.getDefinition(run.automationId)?.lifecycle === "enabled" &&
      host.projection.getRun(run.id)?.cancellationTombstone === undefined;
    const work = createAutomationFolderDispatchPort({
      threads: {
        bootstrap: async () => ({ threads: [] }),
        execute: async (_scope, raw) => {
          if (typeof raw !== "object" || raw === null || !("threadId" in raw))
            throw new Error("Missing ordinary thread creation");
          return { kind: "thread-created", thread: { id: decodeThreadId(raw.threadId) } };
        },
      },
      turns: {
        startFirstTurn: async (_scope, raw, options) => {
          const command = decodeStartFolderThreadTurnCommand(raw);
          expect(options?.admissionCurrent?.()).toBe(true);
          expect(command.prompt).toBe(definition.taskPrompt);
          expect(options?.accessCeiling).toBe("ask-first");
          delivered.push(options?.externalData?.content.text ?? "missing file data");
          const accepted = decodeFolderTurnAccepted({
            kind: "turn-accepted",
            requestId: command.requestId,
            threadId: command.threadId,
            turnId: command.turnId,
            projectId: definition.projectId,
            authority: command.authority,
            ...(options?.externalData === undefined
              ? {}
              : { externalInput: folderExternalInputReceipt(options.externalData) }),
            providerSessionId: command.requestId,
            prompt: command.prompt,
            capabilities: FOLDER_TURN_CAPABILITIES,
            acceptedAt: definition.createdAt,
          });
          const completed = decodeFolderTurnUpdated({
            kind: "turn-updated",
            requestId: command.requestId,
            threadId: command.threadId,
            turnId: command.turnId,
            status: "completed",
            response: "Controlled first turn finished",
            updatedAt: definition.createdAt,
          });
          host.journal.append({
            aggregate: { aggregateType: "work-turn", aggregateId: command.requestId },
            expectedVersion: 0,
            events: [accepted, completed].map((payload) => ({
              eventId: randomUUID(),
              eventName:
                payload.kind === "turn-accepted"
                  ? "thread.folder.turn-accepted@1"
                  : "thread.folder.turn-updated@1",
              eventVersion: 1,
              correlationId: randomUUID(),
              actor: Schema.decodeUnknownSync(EventActor)({
                kind: "local-user",
                actorId: AUTOMATION_TEST_IDS.actor,
              }),
              payload,
              occurredAt: definition.createdAt,
            })),
          });
          turns.apply(accepted);
          turns.apply(completed);
          // A normal task writes into the selected input. Filesystem hints do not prove authorship.
          await writeFile(join(host.directory, "Inbox/result.txt"), "task output");
          const turn = turns.lookup(command.requestId);
          if (turn === undefined) throw new Error("Missing actual persisted Work turn");
          return { kind: "accepted", turn };
        },
      },
      clock: () => definition.createdAt,
      uuid: randomUUID,
      readTurn: (requestId) => turns.lookup(requestId),
      prepareFileInput: (run, signal) =>
        prepareAutomationFileRunAdmission({
          run,
          filesystem: liveWorkFilesystem,
          authority: {
            canonicalRoot: host.directory,
            bindingIdentity: "actual-host-project-binding",
            current: () => current(run),
          },
          current: () => current(run),
          signal,
        }),
      markFileInput: ({ contentReference }) => {
        marked.push(contentReference);
        return true;
      },
    });
    const dispatch = new AutomationDispatchService({
      store: host.store,
      projection: host.projection,
      work,
      code: {
        createApprovalGatedThread: async () => ({
          kind: "failed",
          reason: "unavailable",
          message: "Not Code",
        }),
        startOrRecoverFirstTurn: async () => ({
          kind: "failed",
          reason: "provider-launch-failed",
          message: "Not Code",
        }),
      },
      capacity: { admit: () => ({ kind: "admitted", release: () => undefined }) },
      resolveFacts: () =>
        buildAutomationAuthorityFactsFromHost({
          hostId: "local",
          project,
          providerInstance: provider,
          providerSupportsModel: true,
          executionProfileMatches: true,
          authorityDigestMatches: true,
          codeBindingMatches: true,
          workBindingMatches: true,
        }),
      now: () => definition.createdAt,
    });
    const terminalObserver = new AutomationSchedulerService({
      store: host.store,
      projection: host.projection,
      dispatch: { offer: () => undefined },
      now: () => definition.createdAt,
      readFolderTurn: (id) => turns.lookup(id),
    });
    await writeFile(join(host.directory, "Inbox/existing.txt"), "baseline");
    await host.sources.reconcile();
    host.advance();
    await host.sources.reconcile();
    expect(host.offers).toHaveLength(0);
    await writeFile(join(host.directory, "Inbox/new.txt"), "arrival bytes stay on disk");
    await host.sources.reconcile();
    host.advance();
    await host.sources.reconcile();
    const first = host.projection.latestRun(definition.id);
    if (first === undefined) throw new Error("Expected durable automatic occurrence");
    await dispatch.dispatchNow(definition.id, first.id);
    expect(host.projection.getRun(first.id)?.lifecycle).toBe("running");
    terminalObserver.runPass();
    expect(host.projection.getRun(first.id)?.lifecycle).toBe("completed");
    await host.sources.reconcile();
    host.advance();
    await host.sources.reconcile();
    expect(host.projection.getFileSource(definition.id)).toMatchObject({
      phase: "held",
      automaticStarts: 1,
      held: { files: ["result.txt"] },
    });
    expect(host.offers).toHaveLength(1);
    expect(delivered[0]).toContain("new.txt");
    expect(delivered[0]).not.toContain("arrival bytes stay on disk");
    expect(marked).toHaveLength(1);

    const window = decodeWindowId(randomUUID());
    const capability = "A".repeat(43);
    const authority = new WindowAuthorityStore();
    authority.register({ windowId: window, capability, now: 0 });
    let holdReview = false;
    let reviewEntered: (() => void) | undefined;
    let releaseReview: (() => void) | undefined;
    const enteredReview = new Promise<void>((resolve) => {
      reviewEntered = resolve;
    });
    const pendingReview = new Promise<void>((resolve) => {
      releaseReview = resolve;
    });
    const route = createAutomationRouteHandler({
      projection: host.projection,
      commands: host.commands,
      windowAuthorityStore: authority,
      projects: {
        bootstrap: async () => ({
          active: [projectSummary],
          archived: [],
          availability: [],
          memory: [],
        }),
      },
      hostId: "local",
      now: () => 1,
      prepareFileRearm: async (input) => {
        const proof = await host.sources.prepareRearm(input);
        if (holdReview) {
          reviewEntered?.();
          await pendingReview;
        }
        return proof;
      },
    });
    const fetch = new Proxy(globalThis.fetch, {
      apply: async (_target, _receiver, args: Parameters<typeof globalThis.fetch>) => {
        const response = await route(new Request(args[0], args[1]));
        if (response === undefined) throw new Error("Actual route did not handle request");
        return response;
      },
    });
    let client = createAutomationClient({
      baseUrl: "http://127.0.0.1",
      fetch,
      windowCapability: capability,
    });
    const shown = await client.get(definition.id, undefined, { fileSourceReview: true });
    expect(shown.fileSource).toMatchObject({
      phase: "held",
      heldFiles: ["result.txt"],
      remainingStarts: 7,
    });
    if (
      shown.fileSource?.sourceIdentity === undefined ||
      shown.fileSource.reviewDigest === undefined
    )
      throw new Error("Missing displayed review binding");
    const decision = {
      kind: "rearm-file-automation" as const,
      automationId: definition.id,
      expectedVersion: shown.automation.version,
      sourceIdentity: shown.fileSource.sourceIdentity,
      observationRevision: shown.fileSource.observationRevision,
      batchDigest: shown.fileSource.reviewDigest,
      disposition: "run-once" as const,
    };
    expect(await client.execute({ ...decision, batchDigest: "f".repeat(64) })).toMatchObject({
      kind: "automation-command-failed",
      reason: "blocked",
    });
    expect(host.projection.getFileSource(definition.id)?.automaticStarts).toBe(1);
    holdReview = true;
    const oldDecision = client.execute(decision);
    await enteredReview;
    authority.revoke(window);
    const replacementCapability = `${"B".repeat(42)}A`;
    authority.register({ windowId: window, capability: replacementCapability, now: 1 });
    releaseReview?.();
    expect(await oldDecision).toMatchObject({
      kind: "automation-command-failed",
      reason: "stale-version",
    });
    expect(host.projection.getFileSource(definition.id)?.automaticStarts).toBe(1);
    expect(delivered).toHaveLength(1);
    holdReview = false;
    client = createAutomationClient({
      baseUrl: "http://127.0.0.1",
      fetch,
      windowCapability: replacementCapability,
    });
    const result = await client.execute(decision);
    expect(result.kind).toBe("automation-run-accepted");
    expect(await client.execute(decision)).toMatchObject({
      kind: "automation-command-failed",
      reason: "blocked",
    });
    const second = host.projection.latestRun(definition.id);
    if (second === undefined || second.id === first.id)
      throw new Error("Missing explicit new occurrence");
    await dispatch.dispatchNow(definition.id, second.id);
    expect(delivered).toHaveLength(2);
    expect(delivered[1]).toContain("result.txt");
    expect(host.projection.getFileSource(definition.id)).toMatchObject({
      armGeneration: 2,
      automaticStarts: 1,
    });
    authority.revoke(window);
    await expect(
      client.get(definition.id, undefined, { fileSourceReview: true }),
    ).rejects.toThrow();
    expect(delivered).toHaveLength(2);
  });

  it("explicitly skips the held batch and resets only the reviewed arm, without a hidden run", async () => {
    const host = await heldFixture();
    const command = reviewCommand(host, "skip");
    const proof = await host.sources.prepareRearm({
      command,
      current: () => true,
      signal: new AbortController().signal,
    });
    expect(host.commands.execute(command, undefined, proof).kind).toBe("automation-resumed");
    expect(host.projection.getFileSource(host.definition.id)).toMatchObject({
      phase: "watching",
      armGeneration: 2,
      automaticStarts: 0,
    });
    expect(host.projection.getFileSource(host.definition.id)?.held).toBeUndefined();
    host.scheduler.runPass();
    expect(host.offers).toHaveLength(1);
    await writeFile(join(host.directory, "Inbox/next.txt"), "next arm");
    await host.sources.reconcile();
    host.advance();
    await host.sources.reconcile();
    expect(host.offers).toHaveLength(2);
    expect(host.projection.getFileSource(host.definition.id)).toMatchObject({
      armGeneration: 2,
      automaticStarts: 1,
    });
  });

  it("runs the reviewed surviving batch once under a new arm and refuses a stale repeated decision", async () => {
    const host = await heldFixture();
    const command = reviewCommand(host, "run-once");
    const proof = await host.sources.prepareRearm({
      command,
      current: () => true,
      signal: new AbortController().signal,
    });
    const result = host.commands.execute(command, undefined, proof);
    expect(result.kind).toBe("automation-run-accepted");
    host.scheduler.runPass();
    host.scheduler.runPass();
    expect(host.offers).toHaveLength(2);
    expect(host.offers[1]?.run.occurrence).toMatchObject({
      source: {
        files: ["held.txt"],
        rearm: {
          disposition: "run-once",
          previousObservationRevision: command.observationRevision,
        },
      },
    });
    expect(host.commands.execute(command, undefined, proof)).toMatchObject({
      kind: "automation-command-failed",
      reason: "stale-version",
    });
    expect(host.projection.getFileSource(host.definition.id)).toMatchObject({
      armGeneration: 2,
      automaticStarts: 1,
    });
  });

  it("re-arms a held batch for a device the host's own person paired, journaled as that device, and refuses unproved and restricted devices", async () => {
    const host = await heldFixture();
    const deviceId = "ba000000-0000-4000-8000-0000000000de";
    const route = createAutomationRouteHandler({
      projection: host.projection,
      commands: host.commands,
      windowAuthorityStore: new WindowAuthorityStore(),
      projects: {
        bootstrap: async () => ({
          active: [
            {
              id: host.definition.projectId,
              type: "work",
              lifecycle: "active",
            } as never,
          ],
          archived: [],
          availability: [],
          memory: [],
        }),
      },
      hostId: "local",
      now: () => 1,
      personPairedDeviceCurrent: () => true,
      prepareFileRearm: (input) => host.sources.prepareRearm(input),
    });
    const command = reviewCommand(host, "run-once");
    const fromDevice = (admittedBy: "host-person" | "hub-roster" | undefined) => {
      const request = new Request("http://127.0.0.1/api/automations/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: command.kind,
          automationId: command.automationId,
          expectedVersion: command.expectedVersion,
          sourceIdentity: command.sourceIdentity,
          observationRevision: command.observationRevision,
          batchDigest: command.batchDigest,
          disposition: command.disposition,
        }),
      });
      bindPrincipalRouteContext(request, {
        principal: {
          kind: "remote-device",
          hostId: "local" as never,
          deviceId: deviceId as never,
          credentialGeneration: 1,
          origin: "https://remote.example",
          protocolVersion: 1,
          capabilityDigest: "d".repeat(64),
          sessionId: "00000000-0000-4000-8000-000000000403" as never,
          ...(admittedBy === undefined ? {} : { admittedBy }),
        },
        scopeId: decodeWindowId(deviceId),
      });
      return request;
    };

    for (const restricted of ["hub-roster", undefined] as const) {
      expect(await (await route(fromDevice(restricted)))?.json()).toMatchObject({
        kind: "automation-command-failed",
        reason: "unauthorized",
        // A device paired below Full access is refused too, so the level is named.
        message:
          "Only you can turn this automation on again, from a window on this computer or a device you paired at Full access.",
      });
    }
    expect(host.projection.getFileSource(host.definition.id)).toMatchObject({ phase: "held" });

    expect(await (await route(fromDevice("host-person")))?.json()).toMatchObject({
      kind: "automation-run-accepted",
    });
    expect(host.projection.getDefinition(host.definition.id)?.updatedBy).toMatchObject({
      kind: "remote-device",
      deviceId,
    });
    expect(host.projection.latestRun(host.definition.id)?.occurrence).toMatchObject({
      source: { files: ["held.txt"], rearm: { reviewedDevice: { deviceId } } },
    });
    const rearmed = host.journal
      .replay({ afterSequence: 0 as never, limit: 1_000 } as never)
      .filter((event) => (event.payload as { fileSourceReview?: unknown }).fileSourceReview);
    expect(rearmed.map((event) => event.actor)).toEqual([
      { kind: "remote-device", actorId: deviceId, deviceId },
    ]);
    // The device's review replays into the same routine on a fresh projection.
    const reloaded = new AutomationProjection();
    expect(hydrateAutomationProjection({ store: host.store, projection: reloaded })).toBe("ok");
    expect(reloaded.getFileSource(host.definition.id)).toEqual(
      host.projection.getFileSource(host.definition.id),
    );
  });

  it.each(["final activity await", "returned proof"] as const)(
    "refuses selected-directory replacement at the re-arm %s boundary",
    async (stage) => {
      const host = await heldFixture();
      const command = reviewCommand(host, "run-once");
      const replace = async () => {
        await rename(join(host.directory, "Inbox"), join(host.directory, "prior-input"));
        await mkdir(join(host.directory, "Inbox"));
      };
      let observations = 0;
      if (stage === "final activity await")
        host.observeActivity(async () => {
          observations++;
          if (observations === 2) await replace();
          return "quiet";
        });
      const prepared = host.sources.prepareRearm({
        command,
        current: () => true,
        signal: new AbortController().signal,
      });
      if (stage === "final activity await") await expect(prepared).rejects.toThrow();
      else {
        const proof = await prepared;
        await replace();
        expect(host.commands.execute(command, undefined, proof)).toMatchObject({
          kind: "automation-command-failed",
          reason: "stale-version",
        });
      }
      expect(host.projection.getFileSource(host.definition.id)).toMatchObject({
        phase: "held",
        automaticStarts: 1,
        armGeneration: 1,
      });
      expect(host.offers).toHaveLength(1);
    },
  );

  it.each(["before coordinator", "after coordinator"])(
    "keeps paused held input reachable for an explicit current review %s, and ordinary Resume drops none of it",
    async (timing) => {
      const host = await heldFixture();
      expect(personChange(host, { kind: "pause-automation" }).kind).toBe("automation-paused");
      if (timing === "after coordinator") await host.sources.reconcile();
      const command = reviewCommand(host, "skip");
      const proof = await host.sources.prepareRearm({
        command,
        current: () => true,
        signal: new AbortController().signal,
      });
      expect(personChange(host, { kind: "resume-automation" }).kind).toBe("automation-resumed");
      expect(host.projection.getDefinition(host.definition.id)?.lifecycle).toBe("enabled");
      expect(host.projection.getFileSource(host.definition.id)).toMatchObject({
        phase: "held",
        automaticStarts: 1,
        armGeneration: 1,
        held: { files: ["held.txt"] },
      });
      expect(host.commands.execute(command, undefined, proof)).toMatchObject({
        reason: "stale-version",
      });
      expect((await review(host, "skip")).kind).toBe("automation-resumed");
      expect(host.projection.getFileSource(host.definition.id)).toMatchObject({
        phase: "watching",
        automaticStarts: 0,
        armGeneration: 2,
      });
      expect(host.offers).toHaveLength(1);
    },
  );

  it("says that a paused automation is paused, and what waits as soon as it is resumed", async () => {
    const host = await heldFixture();
    personChange(host, { kind: "pause-automation" });
    expect(host.projection.getFileSourceSummary(host.definition.id)).toMatchObject({
      phase: "paused",
      remainingStarts: 7,
    });
    personChange(host, { kind: "resume-automation" });
    expect(host.projection.getFileSourceSummary(host.definition.id)).toMatchObject({
      phase: "held",
      heldFiles: ["held.txt"],
      remainingStarts: 7,
    });
  });

  it.each(["skip", "run-once"] as const)(
    "holds a file that arrives in a pause with the ones already held, and %s takes them all",
    async (disposition) => {
      const host = await heldFixture();
      personChange(host, { kind: "pause-automation" });
      await writeFile(join(host.directory, "Inbox/late.txt"), "arrived in the pause");
      await settle(host);
      expect(personChange(host, { kind: "resume-automation" }).kind).toBe("automation-resumed");
      await settle(host);
      host.scheduler.runPass();
      expect(host.offers).toHaveLength(1);
      expect(host.projection.getFileSource(host.definition.id)).toMatchObject({
        phase: "held",
        automaticStarts: 1,
        held: { files: ["held.txt", "late.txt"] },
      });
      expect((await review(host, disposition)).kind).toBe(
        disposition === "skip" ? "automation-resumed" : "automation-run-accepted",
      );
      host.scheduler.runPass();
      const reviewed = host.offers.slice(1).map((offer) => offer.run.occurrence);
      expect(reviewed).toMatchObject(
        disposition === "skip" ? [] : [{ source: { files: ["held.txt", "late.txt"] } }],
      );
      expect(host.projection.getFileSource(host.definition.id)).toMatchObject({
        armGeneration: 2,
        automaticStarts: disposition === "skip" ? 0 : 1,
      });
    },
  );

  it.each([
    ["with runs left", 8, "after a look", true],
    ["with runs left", 8, "before any look", false],
    ["with its only run", 1, "after a look", true],
    ["with its only run", 1, "before any look", false],
  ])(
    "comes back %s (%i) from a pause %s in which its run moved the file away",
    async (_runs, automaticStartLimit, _when, looked) => {
      const host = await startedFixture(automaticStartLimit);
      host.activity("busy");
      if (looked) await host.sources.reconcile();
      personChange(host, { kind: "pause-automation" });
      await rename(join(host.directory, "Inbox/first.txt"), join(host.directory, "first.done"));
      endLatestRun(host);
      host.activity("quiet");
      expect(personChange(host, { kind: "resume-automation" }).kind).toBe("automation-resumed");
      await settle(host);
      expect(host.offers).toHaveLength(1);
      expect(host.projection.getFileSource(host.definition.id)).toMatchObject({
        phase: "held",
        automaticStarts: 1,
        held: { files: [] },
      });
      expect((await review(host, "skip")).kind).toBe("automation-resumed");
      await writeFile(join(host.directory, "Inbox/next.txt"), "the next arrival");
      await settle(host);
      expect(host.offers).toHaveLength(2);
    },
  );

  it.each([
    ["with an untouched folder", false],
    ["with a file that arrived meanwhile", true],
  ])("resumes out of runs %s and starts none until the review", async (_name, arrives) => {
    const host = await startedFixture(1);
    endLatestRun(host);
    await settle(host);
    personChange(host, { kind: "pause-automation" });
    if (arrives) await writeFile(join(host.directory, "Inbox/late.txt"), "arrived in the pause");
    expect(personChange(host, { kind: "resume-automation" }).kind).toBe("automation-resumed");
    expect(host.projection.getFileSourceSummary(host.definition.id)).toMatchObject({
      phase: "needs-rearm",
      reason: "automatic-start-limit",
      remainingStarts: 0,
    });
    await settle(host);
    expect(host.offers).toHaveLength(1);
    expect(host.projection.getFileSource(host.definition.id)).toMatchObject({
      phase: arrives ? "held" : "needs-rearm",
      reason: "automatic-start-limit",
      automaticStarts: 1,
    });
    expect((await review(host, "skip")).kind).toBe("automation-resumed");
    expect(host.projection.getFileSourceSummary(host.definition.id)).toMatchObject({
      phase: "watching",
      remainingStarts: 1,
    });
    await writeFile(join(host.directory, "Inbox/next.txt"), "the next arrival");
    await settle(host);
    expect(host.offers).toHaveLength(2);
  });

  it.each(["not cleared", "cleared in the pause", "cleared after Resume"])(
    "asks for the review of an edit made in a pause, its history %s",
    async (history) => {
      const host = await startedFixture();
      endLatestRun(host);
      await settle(host);
      const clear = () =>
        expect(
          personChange(host, {
            kind: "change-file-automation-activity-window",
            change: { kind: "clear" },
          }).kind,
        ).toBe("automation-updated");
      personChange(host, { kind: "pause-automation" });
      expect((await saveEdit(host)).kind).toBe("automation-updated");
      if (history === "cleared in the pause") clear();
      expect(personChange(host, { kind: "resume-automation" }).kind).toBe("automation-resumed");
      if (history === "cleared after Resume") clear();
      await settle(host);
      await writeFile(join(host.directory, "Inbox/late.txt"), "arrived after the edit");
      await settle(host);
      expect(host.offers).toHaveLength(1);
      expect(host.projection.getFileSource(host.definition.id)).toMatchObject({
        phase: "held",
        reason: "definition-changed",
        automaticStarts: 1,
        held: { files: ["late.txt"] },
      });
      expect((await review(host, "run-once")).kind).toBe("automation-run-accepted");
    },
  );

  // Missed runs is set to run once, the choice that starts a run after a gap.
  it.each([
    ["was out", "when it was paused"],
    ["held too many files", "when it was paused"],
    ["was out", "at the first look after Resume"],
    ["held too many files", "at the first look after Resume"],
  ] as const)("starts no run for a file from a pause when the folder %s %s", async (why, when) => {
    const { input, filesystem } = removableInput();
    const host = await fixture(filesystem, "run-once");
    const crowd = join(host.directory, "crowd");
    await mkdir(crowd);
    for (let file = 0; file <= 256; file += 1) await writeFile(join(crowd, `${file}.txt`), "");
    const unreadable = async (now: boolean) => {
      const inside = join(host.directory, "Inbox/crowd");
      if (why === "was out") input.out = now;
      else await (now ? rename(crowd, inside) : rename(inside, crowd));
    };
    const reason = why === "was out" ? "source-unavailable" : "source-limit";
    await settle(host);
    if (when === "when it was paused") {
      await unreadable(true);
      await settle(host);
      expect(host.projection.getFileSource(host.definition.id)).toMatchObject({
        phase: "unavailable",
        reason,
      });
      personChange(host, { kind: "pause-automation" });
      await unreadable(false);
    } else personChange(host, { kind: "pause-automation" });
    await writeFile(join(host.directory, "Inbox/in-the-pause.txt"), "arrived in the pause");
    expect(personChange(host, { kind: "resume-automation" }).kind).toBe("automation-resumed");
    if (when === "at the first look after Resume") {
      await unreadable(true);
      await settle(host);
      expect(host.projection.getFileSource(host.definition.id)).toMatchObject({
        phase: "arming",
        reason,
      });
      await unreadable(false);
    }
    await settle(host);
    expect(host.offers).toHaveLength(0);
    expect(host.projection.getFileSource(host.definition.id)).toMatchObject({
      phase: "watching",
      automaticStarts: 0,
      baseline: [{ path: "in-the-pause.txt" }],
    });
    await writeFile(join(host.directory, "Inbox/next.txt"), "the next arrival");
    await settle(host);
    expect(host.offers.map((offer) => offer.run.occurrence)).toMatchObject([
      { source: { files: ["next.txt"] } },
    ]);
  });

  it.each(["before a restart", "after a restart"])(
    "starts no run for a file from a pause of Octant's own, resumed %s",
    async (when) => {
      let host = await fixture(liveWorkFilesystem, "run-once");
      await settle(host);
      const definition = host.projection.getDefinition(host.definition.id);
      if (definition === undefined) throw new Error("Missing definition");
      // What an import of Octant's data records for every automation that was on.
      host.store.appendOccurrenceLedger({
        automationId: definition.id,
        expectedVersion: definition.version,
        events: [{ kind: "blocked", reason: "host-mismatch", at: definition.updatedAt }],
      });
      await writeFile(join(host.directory, "Inbox/in-the-pause.txt"), "arrived in the pause");
      if (when === "after a restart") {
        host.sources.close();
        host.closeDatabase();
        host = await fixture(liveWorkFilesystem, "run-once", host.directory);
      }
      await settle(host);
      expect(personChange(host, { kind: "resume-automation" }).kind).toBe("automation-resumed");
      await settle(host);
      expect(host.offers).toHaveLength(0);
      expect(host.projection.getFileSource(host.definition.id)).toMatchObject({
        phase: "watching",
        automaticStarts: 0,
        baseline: [{ path: "in-the-pause.txt" }],
      });
    },
  );

  it("keeps watching after a restart when the host has not looked at the folder yet", async () => {
    const host = await fixture();
    await settle(host);
    host.revoke();
    host.findFolderOnNextLook();
    await settle(host);
    expect(host.projection.getFileSource(host.definition.id)?.phase).toBe("watching");
  });

  it.each([
    ["another folder", "while it is on"],
    ["another folder", "in a pause"],
    ["another access", "while it is on"],
    ["another access", "in a pause"],
  ] as const)("keeps the review %s asks for when its history is cleared %s", async (what, when) => {
    const host = await fixture(liveWorkFilesystem, "run-once");
    await settle(host);
    personChange(host, { kind: "run-now-automation", runNowRequestId: randomUUID() });
    endLatestRun(host);
    const inbox = join(host.directory, "Inbox");
    const first = join(host.directory, "first-input");
    if (what === "another folder") {
      await rename(inbox, first);
      await mkdir(inbox);
    } else host.revoke();
    await settle(host);
    const waits = {
      phase: "needs-rearm",
      reason: what === "another folder" ? "source-changed" : "authority-changed",
    } as const;
    expect(host.projection.getFileSource(host.definition.id)).toMatchObject(waits);
    if (what === "another folder") {
      await rm(inbox, { recursive: true });
      await rename(first, inbox);
    } else host.allow();
    if (when === "in a pause") personChange(host, { kind: "pause-automation" });
    expect(clearHistory(host).kind).toBe("automation-updated");
    if (when === "in a pause") personChange(host, { kind: "resume-automation" });
    await settle(host);
    await writeFile(join(inbox, "late.txt"), "arrived after the clear");
    await settle(host);
    expect(host.offers).toHaveLength(0);
    expect(host.projection.getFileSource(host.definition.id)).toMatchObject({
      ...waits,
      activityWindow: [],
    });
  });

  it.each([
    ["pause, fill, edit, clear, resume"],
    ["fill, edit, pause, clear, resume"],
    ["pause, fill, edit, resume, clear"],
    ["pause, edit, fill, clear, resume"],
    ["pause, edit, fill, resume, clear"],
  ])("asks for the review of an edit that stands behind a full history: %s", async (order) => {
    const host = await fixture(liveWorkFilesystem, "run-once");
    await settle(host);
    for (const step of order.split(", ")) {
      if (step === "fill") fillHistory(host);
      else if (step === "edit") expect((await saveEdit(host)).kind).toBe("automation-updated");
      else if (step === "clear") {
        const source = host.projection.getFileSourceSummary(host.definition.id);
        if (source === undefined) throw new Error("Missing source");
        expect(routineFileSourceAfterClear(source)).toBe(
          order.endsWith("clear") ? "needs-review" : "paused",
        );
        expect(clearHistory(host).kind).toBe("automation-updated");
      } else
        personChange(host, { kind: step === "pause" ? "pause-automation" : "resume-automation" });
    }
    await settle(host);
    await writeFile(join(host.directory, "Inbox/late.txt"), "arrived after the edit");
    await settle(host);
    expect(host.offers).toHaveLength(0);
    expect(host.projection.getFileSource(host.definition.id)).toMatchObject({
      phase: "held",
      automaticStarts: 0,
      held: { files: ["late.txt"] },
    });
    expect((await review(host, "run-once")).kind).toBe("automation-run-accepted");
  });

  it("says that an edited automation's folder cannot be read, its history cleared, and holds what came", async () => {
    const { input, filesystem } = removableInput();
    const host = await fixture(filesystem, "run-once");
    await settle(host);
    expect((await saveEdit(host)).kind).toBe("automation-updated");
    expect(clearHistory(host).kind).toBe("automation-updated");
    input.out = true;
    await settle(host);
    expect(host.projection.getFileSource(host.definition.id)).toMatchObject({
      phase: "unavailable",
      reason: "definition-changed",
    });
    await writeFile(join(host.directory, "Inbox/late.txt"), "arrived after the edit");
    input.out = false;
    await settle(host);
    expect(host.offers).toHaveLength(0);
    expect(host.projection.getFileSource(host.definition.id)).toMatchObject({
      phase: "held",
      reason: "definition-changed",
      held: { files: ["late.txt"] },
    });
  });

  it("watches again once a full history with no edit behind it is cleared", async () => {
    const host = await fixture(liveWorkFilesystem, "run-once");
    await settle(host);
    fillHistory(host);
    const source = host.projection.getFileSourceSummary(host.definition.id);
    if (source === undefined) throw new Error("Missing source");
    expect(routineFileSourceAfterClear(source)).toBe("watches");
    clearHistory(host);
    await settle(host);
    await writeFile(join(host.directory, "Inbox/next.txt"), "the next arrival");
    await settle(host);
    expect(host.offers).toHaveLength(1);
  });

  it.each([
    ["held files", 8, "before any look", false],
    ["held files", 8, "after an unsettled look", true],
    ["no runs left", 1, "before any look", false],
    ["no runs left", 1, "after an unsettled look", true],
  ])(
    "starts a run for the first file after a review on Resume, with %s (%i) and %s",
    async (_waits, automaticStartLimit, _when, looked) => {
      const host = automaticStartLimit === 1 ? await startedFixture(1) : await heldFixture();
      if (automaticStartLimit === 1) {
        endLatestRun(host);
        await settle(host);
      }
      personChange(host, { kind: "pause-automation" });
      await host.sources.reconcile();
      personChange(host, { kind: "resume-automation" });
      if (looked) await host.sources.reconcile();
      expect((await review(host, "skip")).kind).toBe("automation-resumed");
      await writeFile(join(host.directory, "Inbox/next.txt"), "the first file after the review");
      await settle(host);
      expect(host.offers).toHaveLength(2);
      expect(host.projection.getFileSource(host.definition.id)).toMatchObject({
        automaticStarts: 1,
        coverageGap: false,
      });
    },
  );

  it("sends an automation without a recorded folder to its editor, and resumes once it is saved", async () => {
    const host = await fixture();
    const id = decodeAutomationId(randomUUID());
    host.store.appendDefinitionCreated({
      automation: { ...host.definition, id, lifecycle: "paused" },
    });
    expect(personChange(host, { kind: "resume-automation" }, id)).toMatchObject({
      reason: "blocked",
      message:
        "Octant has no record of this automation's input folder. Choose Edit, then Save changes, then Resume.",
    });
    expect((await saveEdit(host, id)).kind).toBe("automation-updated");
    expect(personChange(host, { kind: "resume-automation" }, id).kind).toBe("automation-resumed");
    expect(host.projection.getFileSourceSummary(id)).toMatchObject({ phase: "arming" });
  });

  it("cannot clear a changed batch or commit after the review's person authority is revoked", async () => {
    const host = await heldFixture();
    const command = reviewCommand(host, "run-once");
    await writeFile(join(host.directory, "Inbox/held.txt"), "changed again");
    await expect(
      host.sources.prepareRearm({
        command,
        current: () => true,
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow("input changed");
    expect(host.projection.getFileSource(host.definition.id)).toMatchObject({
      phase: "held",
      armGeneration: 1,
      automaticStarts: 1,
    });
    await writeFile(
      join(host.directory, "Inbox/held.txt"),
      "changed through the retained busy window",
    );
    let current = true;
    const proof = await host.sources.prepareRearm({
      command,
      current: () => current,
      signal: new AbortController().signal,
    });
    current = false;
    expect(host.commands.execute(command, undefined, proof)).toMatchObject({
      kind: "automation-command-failed",
      reason: "stale-version",
    });
    expect(host.offers).toHaveLength(1);
  });

  it.each([
    ["window", false],
    ["window", true],
    ["paired device", false],
  ] as const)(
    "repairs the run-first reviewed intent of a %s without duplicate dispatch; superseded=%s",
    async (reviewer, superseded) => {
      const host = await heldFixture();
      const deviceId = "ba000000-0000-4000-8000-0000000000de";
      const device: AutomationClientPrincipal = {
        ...automationRemoteDevicePrincipal(),
        admittedBy: "host-person",
      } as AutomationClientPrincipal;
      const command = reviewCommand(
        host,
        "run-once",
        reviewer === "window" ? automationLocalWindowPrincipal() : device,
      );
      const proof = await host.sources.prepareRearm({
        command,
        current: () => true,
        signal: new AbortController().signal,
      });
      const crashing = new AutomationCommandService({
        projection: host.projection,
        hostId: "local",
        clock: () => host.definition.createdAt,
        store: {
          appendDefinitionCreated: (input) => host.store.appendDefinitionCreated(input),
          appendDefinitionUpdated: (input) => host.store.appendDefinitionUpdated(input),
          appendDefinitionLifecycleChanged: (input) =>
            host.store.appendDefinitionLifecycleChanged(input),
          appendRunCreated: (input) => host.store.appendRunCreated(input),
          appendRunStatusChanged: (input) => host.store.appendRunStatusChanged(input),
          appendRunCancellation: (input) => host.store.appendRunCancellation(input),
          appendFileSourceWindowChanged: (input) => host.store.appendFileSourceWindowChanged(input),
          appendOccurrenceLedger: () => {
            throw new Error("Injected re-arm ledger interruption");
          },
        },
      });
      expect(() => crashing.execute(command, undefined, proof)).toThrow(
        "Injected re-arm ledger interruption",
      );
      const queued = host.projection.latestRun(host.definition.id);
      expect(queued?.lifecycle).toBe("queued");
      await host.sources.reconcile();
      expect(host.projection.getFileSource(host.definition.id)?.observationRevision).toBe(
        command.observationRevision,
      );
      if (superseded) {
        const definition = host.projection.getDefinition(host.definition.id);
        if (definition === undefined) throw new Error("Missing definition");
        host.store.appendDefinitionLifecycleChanged({
          automation: {
            ...definition,
            lifecycle: "paused",
            version: Schema.decodeUnknownSync(AggregateVersion)(definition.version + 1),
          },
          previousLifecycle: definition.lifecycle,
          expectedVersion: definition.version,
        });
      }
      expect(host.scheduler.runPass().errors).toEqual([]);
      host.scheduler.runPass();
      expect(host.offers).toHaveLength(superseded ? 1 : 2);
      expect(host.projection.getFileSource(host.definition.id)).toMatchObject({
        automaticStarts: 1,
        armGeneration: superseded ? 1 : 2,
      });
      if (queued !== undefined)
        expect(host.projection.getRun(queued.id)?.lifecycle).toBe(superseded ? "failed" : "queued");
      if (superseded)
        expect(host.projection.getDefinition(host.definition.id)?.lifecycle).toBe("paused");
      if (reviewer === "paired device") {
        // Recovery rebuilds the routine's author, and the journal's actor, as the device.
        expect(host.projection.getDefinition(host.definition.id)?.updatedBy).toEqual(device);
        const rearmed = host.journal
          .replay({ afterSequence: 0 as never, limit: 1_000 } as never)
          .filter((event) => (event.payload as { fileSourceReview?: unknown }).fileSourceReview);
        expect(rearmed.map((event) => event.actor)).toEqual([
          { kind: "remote-device", actorId: deviceId, deviceId },
        ]);
      }
    },
  );

  it("baselines an intentional paused interval on Resume without offline catch-up or resetting the allowance", async () => {
    const host = await fixture(liveWorkFilesystem, "run-once");
    await host.sources.reconcile();
    host.advance();
    await host.sources.reconcile();
    await writeFile(join(host.directory, "Inbox/first.txt"), "arrival");
    await host.sources.reconcile();
    host.advance();
    await host.sources.reconcile();
    const run = host.projection.latestRun(host.definition.id);
    if (run === undefined) throw new Error("Expected first claim");
    host.store.appendRunStatusChanged({
      automationId: run.automationId,
      runId: run.id,
      previousLifecycle: run.lifecycle,
      lifecycle: "failed",
      failure: { reason: "runtime-failed", message: "Controlled terminal result" },
      version: run.version + 1,
      expectedVersion: run.version,
      updatedAt: run.updatedAt,
    });
    await host.sources.reconcile();
    host.advance();
    await host.sources.reconcile();
    const lifecycle = (kind: "pause-automation" | "resume-automation") => {
      const definition = host.projection.getDefinition(host.definition.id);
      if (definition === undefined) throw new Error("Missing definition");
      return host.commands.execute(
        decodeAutomationCommand({
          kind,
          automationId: definition.id,
          expectedVersion: definition.version,
          principal: automationLocalWindowPrincipal(),
          origin: { kind: "interactive" },
        }),
      );
    };
    expect(lifecycle("pause-automation").kind).toBe("automation-paused");
    const replayed = new AutomationProjection();
    host.store.replayEach((frame) => replayed.applyEnvelope(frame));
    expect(replayed.getFileSource(host.definition.id)).toMatchObject({
      phase: "arming",
      baselineReady: true,
      automaticStarts: 1,
    });
    await host.sources.reconcile();
    await writeFile(join(host.directory, "Inbox/paused.txt"), "intentional non-observation");
    expect(lifecycle("resume-automation").kind).toBe("automation-resumed");
    await host.sources.reconcile();
    host.advance();
    await host.sources.reconcile();
    expect(host.offers).toHaveLength(1);
    expect(host.projection.getFileSource(host.definition.id)).toMatchObject({
      phase: "watching",
      automaticStarts: 1,
      baseline: [{ path: "first.txt" }, { path: "paused.txt" }],
    });
  });

  it("keeps an unrelated source observing while another confined file read is held", async () => {
    let release: (() => void) | undefined;
    let entered: (() => void) | undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const reading = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const host = await fixture({
      ...liveWorkFilesystem,
      openFile: async (path) => {
        const file = await liveWorkFilesystem.openFile(path);
        return {
          ...file,
          read: async (maximum) => {
            if (path.endsWith("/Inbox/held.txt")) {
              entered?.();
              await held;
            }
            return file.read(maximum);
          },
        };
      },
    });
    await writeFile(join(host.directory, "Inbox/held.txt"), "slow source");
    const original = host.sources.reconcile();
    await reading;
    await mkdir(join(host.directory, "Other"));
    const sibling = automationDefinitionFixture({
      id: decodeAutomationId(AUTOMATION_TEST_IDS.otherAutomation),
      trigger: {
        kind: "file-arrival",
        directory: "Other",
        includeExtensions: ["txt"],
        excludeDirectories: [],
        settleSeconds: 2,
        automaticStartLimit: 8,
      },
      nextDueAt: null,
    });
    if (sibling.trigger.kind !== "file-arrival") throw new Error("Expected file trigger");
    const root = await prepareAutomationFileSource({
      filesystem: liveWorkFilesystem,
      canonicalRoot: host.directory,
      bindingIdentity: "actual-host-project-binding",
      trigger: sibling.trigger,
      current: () => true,
      signal: new AbortController().signal,
    });
    host.store.appendDefinitionCreated({
      automation: sibling,
      fileSource: initialAutomationFileCheckpoint(root.sourceIdentity, sibling.createdAt),
    });
    await host.sources.reconcile();
    host.advance();
    await host.sources.reconcile();
    expect(host.projection.getFileSource(sibling.id)?.baselineReady).toBe(true);
    expect(host.projection.getFileSource(host.definition.id)?.baselineReady).toBe(false);
    release?.();
    await original;
  });

  it("baselines existing files, settles atomic input hints, then journals exactly one ordinary dispatch offer", async () => {
    const host = await fixture();
    await writeFile(join(host.directory, "Inbox/old.txt"), "already here");
    await host.sources.reconcile();
    expect(host.projection.getFileSource(host.definition.id)?.baselineReady).toBe(false);
    host.advance();
    await host.sources.reconcile();
    expect(host.projection.getFileSource(host.definition.id)).toMatchObject({
      baselineReady: true,
      baseline: [{ path: "old.txt" }],
    });
    expect(host.offers).toHaveLength(0);
    await writeFile(join(host.directory, "Inbox/new.txt"), "new arrival");
    host.hint();
    host.hint();
    await host.sources.reconcile();
    expect(host.offers).toHaveLength(0);
    host.advance();
    await host.sources.reconcile();
    expect(host.offers).toHaveLength(1);
    expect(host.offers[0]?.run.occurrence).toMatchObject({
      kind: "file-arrival",
      source: { files: ["new.txt"], automaticStartOrdinal: 1 },
    });
    await host.sources.reconcile();
    expect(host.offers).toHaveLength(1);
    expect(host.projection.getFileSource(host.definition.id)?.automaticStarts).toBe(1);
  });
  it.each(["busy", "unknown"] as const)(
    "holds a late change through the first settled quiet scan after %s activity",
    async (activity) => {
      const host = await fixture();
      await host.sources.reconcile();
      host.advance();
      await host.sources.reconcile();
      host.activity(activity);
      await host.sources.reconcile();
      expect(host.projection.getFileSource(host.definition.id)?.reason).toBe(
        activity === "busy" ? "known-activity" : "activity-unknown",
      );
      host.activity("quiet");
      await writeFile(
        join(host.directory, "Inbox/late-output.txt"),
        "writer unknown after known activity",
      );
      await host.sources.reconcile();
      host.advance();
      await host.sources.reconcile();
      expect(host.offers).toHaveLength(0);
      expect(host.projection.getFileSource(host.definition.id)).toMatchObject({
        phase: "held",
        automaticStarts: 0,
        held: { files: ["late-output.txt"] },
      });
    },
  );

  it("durably holds observed busy output instead of treating it as a fresh arrival", async () => {
    const host = await fixture();
    await host.sources.reconcile();
    host.advance();
    await host.sources.reconcile();
    host.activity("busy");
    await writeFile(join(host.directory, "Inbox/maybe-own-output.txt"), "unknown author");
    await host.sources.reconcile();
    host.activity("quiet");
    host.advance();
    await host.sources.reconcile();
    host.advance();
    await host.sources.reconcile();
    expect(host.projection.getFileSource(host.definition.id)).toMatchObject({
      phase: "held",
      reason: "input-changed-while-running",
      held: { files: ["maybe-own-output.txt"] },
    });
    expect(host.offers).toHaveLength(0);
  });
  it.each(["revoke", "close", "pause"])("cannot publish a held scan after %s", async (action) => {
    let release: (() => void) | undefined;
    let start: (() => void) | undefined;
    const entered = new Promise<void>((resolve) => {
      start = resolve;
    });
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    const host = await fixture({
      ...liveWorkFilesystem,
      openFile: async (path) => {
        const file = await liveWorkFilesystem.openFile(path);
        return {
          ...file,
          read: async (maximum) => {
            start?.();
            await hold;
            return file.read(maximum);
          },
        };
      },
    });
    await writeFile(join(host.directory, "Inbox/input.txt"), "held input");
    const pending = host.sources.reconcile();
    await entered;
    if (action === "revoke") host.revoke();
    else if (action === "close") host.sources.close();
    else {
      const current = host.projection.getThreadDefinition(host.definition.id);
      if (current === undefined) throw new Error("Missing definition");
      const paused: AutomationThreadDefinition = {
        ...current,
        lifecycle: "paused",
        version: Schema.decodeUnknownSync(AggregateVersion)(current.version + 1),
      };
      host.store.appendDefinitionLifecycleChanged({
        automation: paused,
        previousLifecycle: current.lifecycle,
        expectedVersion: current.version,
      });
    }
    release?.();
    await pending;
    expect(host.projection.getFileSource(host.definition.id)?.baselineReady).toBe(false);
    expect(host.offers).toHaveLength(0);
    host.sources.close();
    expect(host.closed()).toBe(1);
  });
});
