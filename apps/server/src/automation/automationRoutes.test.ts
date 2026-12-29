import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Schema } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  decodeAutomationCommandResult,
  decodeAutomationQueryResponse,
  decodeWindowId,
  UtcTimestamp,
  type AutomationCommand,
  type AutomationId,
} from "@octant/contracts";
import { EventActor } from "@octant/contracts/events";
import { decodeStableHostId } from "@octant/contracts/remote-access";
import { AggregateHeadsProjection } from "../persistence/aggregateHeadsProjection";
import { EventRegistry } from "../persistence/eventRegistry";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { ProjectionRegistry } from "../persistence/projection";
import { openSqlite, type SqliteConnection } from "../persistence/sqlitePort";
import { bindPrincipalRouteContext } from "../principalRouteContext";
import type { SpokeWebhookLogEntry } from "../hub/hubStateStore";
import { WindowAuthorityStore } from "../windowAuthorityStore";
import { AutomationCommandService } from "./automationCommandService";
import { AutomationEventStore, registerAutomationEvents } from "./automationEventStore";
import { prepareAutomationEventDefinition } from "./automationEventSources";
import { AutomationProjection } from "./automationProjection";
import { createAutomationRouteHandler, type AutomationRouteDependencies } from "./automationRoutes";
import { prepareAutomationFileDefinition } from "./automationFileSourceAuthority";
import { buildAutomationRunForOccurrence } from "./automationRunIdentity";
import { liveWorkFilesystem } from "../folder/workFilesystemPort";
import {
  AUTOMATION_TEST_IDS,
  AUTOMATION_TEST_NOW,
  automationDefinitionDraftFixture,
  automationDefinitionFixture,
  automationRunForDefinition,
  automationWorkflowDraftFixture,
  automationWorkflowDefinitionFixture,
} from "./automationTestFixtures";

const directories: Array<string> = [];
afterEach(() => {
  while (directories.length > 0) {
    const directory = directories.pop();
    if (directory !== undefined) rmSync(directory, { recursive: true, force: true });
  }
});

const now = AUTOMATION_TEST_NOW;
const windowCapability = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const windowId = decodeWindowId("00000000-0000-4000-8000-000000000401");
const remoteDeviceId = "00000000-0000-4000-8000-000000000402";
const listenerHostId = decodeStableHostId("00000000-0000-4000-8000-000000000404");

const actor = Schema.decodeUnknownSync(EventActor)({
  kind: "local-user",
  actorId: AUTOMATION_TEST_IDS.actor,
});

let uuidCounter = 9_000;
function nextUuid(): string {
  uuidCounter += 1;
  return `ef000000-0000-4000-8000-${String(uuidCounter).padStart(12, "0")}`;
}

function automationId(suffix: string): AutomationId {
  return `fa000000-0000-4000-8000-00000000${suffix}` as AutomationId;
}

function openConnection(): SqliteConnection {
  const directory = mkdtempSync(join(tmpdir(), "octant-automation-routes-"));
  directories.push(directory);
  const connection = openSqlite(join(directory, "events.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => now);
  return connection;
}

interface Harness {
  readonly store: AutomationEventStore;
  readonly handler: (request: Request) => Promise<Response | undefined>;
  readonly service: AutomationCommandService;
  readonly projection: AutomationProjection;
  readonly authority: WindowAuthorityStore;
}

function activeProject(id: string, name: string) {
  return {
    id: id as never,
    name,
    type: "work" as const,
    binding: null as never,
    bindingRevisionId: "66666666-6666-4666-8666-666666666666" as never,
    lifecycle: "active" as const,
    pinned: false,
    rank: "0/1" as never,
    version: 1 as never,
    createdAt: now as never,
    updatedAt: now as never,
  };
}

function createHarness(
  options: {
    readonly historyAvailable?: () => boolean;
    readonly prepareFileSource?: AutomationRouteDependencies["prepareFileSource"];
    readonly projectAccessible?: () => boolean;
    readonly personPairedDeviceCurrent?: AutomationRouteDependencies["personPairedDeviceCurrent"];
    readonly serverProjects?: AutomationRouteDependencies["serverProjects"];
  } = {},
): Harness {
  const connection = openConnection();
  const registry = registerAutomationEvents(new EventRegistry());
  const projection = new AutomationProjection();
  const journal = new Journal({
    connection,
    registry,
    projections: new ProjectionRegistry()
      .register(new AggregateHeadsProjection())
      .register(projection),
    clock: () => now,
  });
  const store = new AutomationEventStore({ journal, uuid: nextUuid, actor });
  const service = new AutomationCommandService({
    store,
    projection,
    hostId: "local",
    remoteHostId: () => listenerHostId,
    clock: () => now,
  });
  const authority = new WindowAuthorityStore();
  authority.register({ windowId, capability: windowCapability, now: 0 });
  const handler = createAutomationRouteHandler({
    projection,
    commands: service,
    windowAuthorityStore: authority,
    projects: {
      bootstrap: async () => ({
        // Only the fixture Project is accessible; AUTOMATION_TEST_IDS.otherProject is not.
        active:
          options.projectAccessible?.() === false
            ? []
            : [activeProject(AUTOMATION_TEST_IDS.project, "Automation Project")],
        archived: [],
        availability: [],
        memory: [],
      }),
    },
    hostId: "local",
    remoteHostId: () => listenerHostId,
    ...(options.prepareFileSource === undefined
      ? {}
      : { prepareFileSource: options.prepareFileSource }),
    ...(options.historyAvailable === undefined
      ? {}
      : { historyAvailable: options.historyAvailable }),
    ...(options.personPairedDeviceCurrent === undefined
      ? {}
      : { personPairedDeviceCurrent: options.personPairedDeviceCurrent }),
    ...(options.serverProjects === undefined ? {} : { serverProjects: options.serverProjects }),
    now: () => 1,
  });
  return { handler, service, store, projection, authority };
}

const localPrincipal = {
  kind: "local-window",
  windowId: "automation-window-1",
  capabilityGeneration: 0,
} as const;

function seedAutomation(
  harness: Harness,
  id: AutomationId,
  overrides: Record<string, unknown> = {},
) {
  const result = harness.service.execute({
    kind: "create-automation",
    automationId: id,
    expectedVersion: 0,
    principal: localPrincipal,
    origin: { kind: "interactive" },
    definition: automationDefinitionDraftFixture(),
    ...overrides,
  } as unknown as AutomationCommand);
  expect(result.kind).toBe("automation-created");
}

function seedInaccessibleAutomation(harness: Harness, id: AutomationId) {
  const draft = automationDefinitionDraftFixture();
  seedAutomation(harness, id, {
    definition: {
      ...draft,
      displayName: "Hidden automation",
      projectId: AUTOMATION_TEST_IDS.otherProject,
      binding: { ...draft.binding, projectId: AUTOMATION_TEST_IDS.otherProject },
      executionProfile: {
        ...draft.executionProfile,
        projectId: AUTOMATION_TEST_IDS.otherProject,
      },
    },
  });
}

function getRequest(path: string): Request {
  return new Request(`http://127.0.0.1${path}`, {
    headers: { "x-octant-window-capability": windowCapability },
  });
}

function postCommand(body: unknown): Request {
  return new Request("http://127.0.0.1/api/automations/commands", {
    method: "POST",
    headers: {
      "x-octant-window-capability": windowCapability,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

async function json(response: Response | undefined): Promise<unknown> {
  expect(response).toBeDefined();
  return (response as Response).json();
}

describe("automation routes", () => {
  it("saves file setup through actual protected folder preparation without reading files or claiming readiness", async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "octant-file-save-")));
    directories.push(root);
    mkdirSync(join(root, "Inbox"));
    writeFileSync(join(root, "Inbox/already.txt"), "not an arrival");
    let reads = 0;
    const { handler, projection } = createHarness({
      prepareFileSource: (input) =>
        prepareAutomationFileDefinition({
          automationId: input.command.automationId,
          expectedVersion: input.command.expectedVersion,
          filesystem: {
            ...liveWorkFilesystem,
            openFile: async () => {
              reads += 1;
              throw new Error("Save must not read file content");
            },
          },
          authority: {
            canonicalRoot: root,
            bindingIdentity: "fixture host-owned Project binding",
            current: input.current,
          },
          definition: input.command.definition,
          current: input.current,
          signal: input.signal,
          now: () => Schema.decodeUnknownSync(UtcTimestamp)(now),
        }),
    });
    const body = {
      kind: "create-automation",
      automationId: automationId("6001"),
      expectedVersion: 0,
      definition: automationDefinitionDraftFixture({
        trigger: {
          kind: "file-arrival",
          directory: "Inbox",
          includeExtensions: ["txt"],
          excludeDirectories: [],
          settleSeconds: 2,
          automaticStartLimit: 8,
        },
      }),
    };
    expect(await json(await handler(postCommand(body)))).toMatchObject({
      kind: "automation-created",
    });
    expect(projection.getFileSource(body.automationId)).toMatchObject({
      baselineReady: false,
      phase: "arming",
      automaticStarts: 0,
    });
    expect(reads).toBe(0);
    expect(projection.latestRun(body.automationId)).toBeUndefined();
  });

  it.each(["window", "rotated window", "Project"])(
    "refuses a late prepared Save after its %s ownership was revoked",
    async (owner) => {
      const root = realpathSync(mkdtempSync(join(tmpdir(), "octant-file-save-revoke-")));
      directories.push(root);
      mkdirSync(join(root, "Inbox"));
      let release: (() => void) | undefined;
      let start: (() => void) | undefined;
      const entered = new Promise<void>((resolve) => {
        start = resolve;
      });
      const hold = new Promise<void>((resolve) => {
        release = resolve;
      });
      let accessible = true;
      const harness = createHarness({
        projectAccessible: () => accessible,
        prepareFileSource: async (input) => {
          const proof = await prepareAutomationFileDefinition({
            automationId: input.command.automationId,
            expectedVersion: input.command.expectedVersion,
            filesystem: liveWorkFilesystem,
            authority: {
              canonicalRoot: root,
              bindingIdentity: "fixture Project binding",
              current: input.current,
            },
            definition: input.command.definition,
            current: input.current,
            signal: input.signal,
            now: () => Schema.decodeUnknownSync(UtcTimestamp)(now),
          });
          start?.();
          await hold;
          return proof;
        },
      });
      const id = automationId("6002");
      const pending = harness.handler(
        postCommand({
          kind: "create-automation",
          automationId: id,
          expectedVersion: 0,
          definition: automationDefinitionDraftFixture({
            trigger: {
              kind: "file-arrival",
              directory: "Inbox",
              includeExtensions: [],
              excludeDirectories: [],
              settleSeconds: 2,
              automaticStartLimit: 8,
            },
          }),
        }),
      );
      await entered;
      if (owner === "window" || owner === "rotated window") {
        harness.authority.revoke(windowId);
        if (owner === "rotated window")
          harness.authority.register({ windowId, capability: `${"B".repeat(42)}A`, now: 1 });
      } else accessible = false;
      release?.();
      expect(await json(await pending)).toMatchObject({
        kind: "automation-command-failed",
        reason: "unauthorized",
      });
      expect(harness.projection.getDefinition(id)).toBeUndefined();
      expect(harness.projection.getFileSource(id)).toBeUndefined();
    },
  );

  function fromDevice(request: Request, admittedBy: "host-person" | "hub-roster"): Request {
    request.headers.delete("x-octant-window-capability");
    bindPrincipalRouteContext(request, {
      principal: {
        kind: "remote-device",
        hostId: listenerHostId,
        deviceId: remoteDeviceId as never,
        credentialGeneration: 1,
        origin: "https://remote.example",
        protocolVersion: 1,
        capabilityDigest: "d".repeat(64),
        sessionId: "00000000-0000-4000-8000-000000000403" as never,
        admittedBy,
      },
      scopeId: decodeWindowId(remoteDeviceId),
    });
    return request;
  }

  it("sends a run's event without its data in a routine's detail and history", async () => {
    const definition = automationDefinitionFixture({
      trigger: {
        kind: "integration-event",
        integrationId: "fixture",
        sourceId: "deliveries",
        filters: {},
        pollMinutes: 1,
        automaticStartLimit: 8,
        sourceIdentity: "a".repeat(64),
        sourceLabel: "Deliveries",
      },
    } as never);
    const large = `{"body":"${"x".repeat(100_000)}"}`;
    const delivery = (id: string) => ({
      id,
      label: `Delivery ${id}`,
      occurredAt: now,
      data: large,
      routineOutput: false,
    });
    const run = buildAutomationRunForOccurrence({
      definition,
      occurrence: {
        kind: "integration-event",
        automationId: definition.id,
        definitionRevision: definition.definitionRevision,
        source: {
          checkpoint: {
            sourceIdentity: "a".repeat(64),
            observationRevision: 2,
            automaticStarts: 1,
            baselineReady: true,
            seen: ["one"],
            pending: [delivery("two")],
            observedAt: now,
            phase: "watching",
            coverageGap: false,
          },
          event: delivery("one"),
        },
      },
      now,
    } as never);
    const authority = new WindowAuthorityStore();
    authority.register({ windowId, capability: windowCapability, now: 0 });
    const handler = createAutomationRouteHandler({
      projection: {
        getThreadDefinition: (id: AutomationId) =>
          String(id) === String(definition.id) ? definition : undefined,
        listRuns: () => ({ runs: [run] }),
        getFileSourceSummary: () => undefined,
        getEventSource: () => undefined,
        getEventSourceNotRun: () => undefined,
        getFinishWait: () => undefined,
      } as never,
      commands: { execute: () => undefined } as never,
      windowAuthorityStore: authority,
      projects: {
        bootstrap: async () => ({
          active: [activeProject(AUTOMATION_TEST_IDS.project, "Automation Project")],
          archived: [],
          availability: [],
          memory: [],
        }),
      },
      hostId: "local",
      personPairedDeviceCurrent: () => true,
      now: () => 1,
    });
    for (const path of ["get", "history"]) {
      const response = await handler(
        getRequest(`/api/automations/${path}?automationId=${String(definition.id)}`),
      );
      expect(response?.status).toBe(200);
      const text = (await response?.text()) ?? "";
      expect(text).toContain("Delivery one");
      expect(text).not.toContain("x".repeat(100));
    }
  });

  it("shows a delivery's stored request and the prompt its run received to the host's person and refuses a restricted device", async () => {
    const endpointId = "AAAAAAAAAAAAAAAAAAAAAA";
    const definition = automationDefinitionFixture({
      taskPrompt: "Review the pull request.",
      trigger: {
        kind: "integration-event",
        integrationId: "octant.webhooks",
        sourceId: "endpoint",
        filters: { endpoint: endpointId },
        pollMinutes: 1,
        automaticStartLimit: 8,
        sourceIdentity: "a".repeat(64),
        sourceLabel: "Pull requests",
      },
    } as never);
    let lifecycle = "completed";
    const run = {
      ...automationRunForDefinition(definition),
      get lifecycle() {
        return lifecycle;
      },
      occurrence: {
        kind: "integration-event",
        automationId: definition.id,
        definitionRevision: definition.definitionRevision,
        source: {
          checkpoint: { observedAt: now },
          event: {
            id: `${endpointId}:delivery-1`,
            label: "GitHub pull_request delivery",
            occurredAt: now,
            data: '{"action":"opened"}',
            routineOutput: false,
          },
        },
      },
    };
    const storedLog: ReadonlyArray<SpokeWebhookLogEntry> = [
      { at: 3, endpointId, outcome: "accepted", deliveryId: "delivery-3" },
      { at: 2, endpointId, outcome: "accepted", deliveryId: "delivery-2" },
      { at: 1, endpointId, outcome: "accepted", deliveryId: "delivery-1" },
      { at: 0, endpointId, outcome: "bad-signature" },
    ];
    const asked: unknown[] = [];
    const authority = new WindowAuthorityStore();
    authority.register({ windowId, capability: windowCapability, now: 0 });
    const handler = createAutomationRouteHandler({
      projection: {
        getThreadDefinition: (id: AutomationId) =>
          String(id) === String(definition.id) ? definition : undefined,
        listRuns: () => ({ runs: [run] }),
        getEventSource: () => undefined,
        getUnstartedEvents: () => [{ id: `${endpointId}:delivery-2`, at: now, why: "rules" }],
      } as never,
      commands: { execute: () => undefined } as never,
      windowAuthorityStore: authority,
      projects: {
        bootstrap: async () => ({
          active: [activeProject(AUTOMATION_TEST_IDS.project, "Automation Project")],
          archived: [],
          availability: [],
          memory: [],
        }),
      },
      hostId: "local",
      remoteHostId: () => listenerHostId,
      personPairedDeviceCurrent: () => true,
      webhookDeliveries: {
        // Rows of the shape the spoke stores, so the answer must name only the contract's fields.
        log: () =>
          storedLog.map((entry) =>
            entry.deliveryId === undefined
              ? entry
              : { ...entry, eventId: `${endpointId}:${entry.deliveryId}` },
          ),
        leftOutReasons: async (input) => {
          asked.push(input);
          return new Map(input.events.map((event) => [event.id, "conditions" as const]));
        },
        detail: (endpoint, deliveryId) =>
          endpoint === endpointId && deliveryId.startsWith("delivery-")
            ? {
                eventId: `${endpointId}:${deliveryId}`,
                request: {
                  contentType: "application/json",
                  headers: { "x-github-event": "pull_request" },
                  query: {},
                  body: '{"action":"opened"}',
                  bodyCut: false,
                },
              }
            : undefined,
      },
      now: () => 1,
    });
    const path = (query: string) =>
      `/api/automations/webhook-deliveries?automationId=${String(definition.id)}${query}`;
    const listed = await handler(getRequest(path("")));
    expect(listed?.status).toBe(200);
    expect(await json(listed)).toEqual({
      kind: "automation-webhook-deliveries",
      automationId: String(definition.id),
      deliveries: [
        // One the routine has not looked at says no more than that it was accepted.
        { at: 3, outcome: "accepted", deliveryId: "delivery-3" },
        { at: 2, outcome: "accepted", deliveryId: "delivery-2", result: "conditions" },
        { at: 1, outcome: "accepted", deliveryId: "delivery-1", result: "started" },
        { at: 0, outcome: "bad-signature" },
      ],
    });
    expect(asked).toEqual([
      {
        endpointId,
        filters: { endpoint: endpointId },
        events: [{ id: `${endpointId}:delivery-2`, at: Date.parse(now) }],
      },
    ]);
    const opened = (await json(await handler(getRequest(path("&deliveryId=delivery-1"))))) as {
      readonly prompt?: string;
    };
    expect(opened).toMatchObject({
      kind: "automation-webhook-delivery",
      deliveryId: "delivery-1",
      request: { body: '{"action":"opened"}', bodyCut: false },
      promptCut: false,
    });
    expect(opened.prompt).toContain("Review the pull request.");
    expect(opened.prompt).toContain("GitHub pull_request delivery");
    // A run that still waits for the person's confirmation has received nothing.
    lifecycle = "awaiting-confirmation";
    expect(
      await json(await handler(getRequest(path("&deliveryId=delivery-1")))),
    ).not.toHaveProperty("prompt");
    lifecycle = "completed";
    // A delivery that started no run of this routine shows no prompt.
    expect(
      await json(await handler(getRequest(path("&deliveryId=delivery-2")))),
    ).not.toHaveProperty("prompt");
    expect((await handler(getRequest(path("&deliveryId=gone"))))?.status).toBe(404);
    const fromHostPerson = await handler(
      fromDevice(new Request(`http://127.0.0.1${path("&deliveryId=delivery-1")}`), "host-person"),
    );
    expect(fromHostPerson?.status).toBe(200);
    const restricted = await handler(
      fromDevice(new Request(`http://127.0.0.1${path("&deliveryId=delivery-1")}`), "hub-roster"),
    );
    expect(restricted?.status).toBe(403);
    expect(await restricted?.text()).not.toContain("opened");
    const restrictedList = await handler(
      fromDevice(new Request(`http://127.0.0.1${path("")}`), "hub-roster"),
    );
    expect(restrictedList?.status).toBe(403);
    expect(asked).toHaveLength(1);
  });

  it("saves a file routine for a device the host's own person paired, while its pairing stands, and refuses a restricted device", async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "octant-file-save-device-")));
    directories.push(root);
    mkdirSync(join(root, "Inbox"));
    let paired = true;
    const { handler, projection } = createHarness({
      personPairedDeviceCurrent: () => paired,
      prepareFileSource: (input) =>
        prepareAutomationFileDefinition({
          automationId: input.command.automationId,
          expectedVersion: input.command.expectedVersion,
          filesystem: liveWorkFilesystem,
          authority: {
            canonicalRoot: root,
            bindingIdentity: "fixture host-owned Project binding",
            current: input.current,
          },
          definition: input.command.definition,
          current: input.current,
          signal: input.signal,
          now: () => Schema.decodeUnknownSync(UtcTimestamp)(now),
        }),
    });
    const save = (id: string) =>
      postCommand({
        kind: "create-automation",
        automationId: automationId(id),
        expectedVersion: 0,
        definition: automationDefinitionDraftFixture({
          trigger: {
            kind: "file-arrival",
            directory: "Inbox",
            includeExtensions: ["txt"],
            excludeDirectories: [],
            settleSeconds: 2,
            automaticStartLimit: 8,
          },
        }),
      });
    expect(await json(await handler(fromDevice(save("6101"), "hub-roster")))).toMatchObject({
      kind: "automation-command-failed",
      reason: "unauthorized",
    });
    expect(projection.getDefinition(automationId("6101"))).toBeUndefined();

    expect(await json(await handler(fromDevice(save("6102"), "host-person")))).toMatchObject({
      kind: "automation-created",
    });
    expect(projection.getDefinition(automationId("6102"))?.updatedBy).toMatchObject({
      kind: "remote-device",
      deviceId: remoteDeviceId,
    });
    expect(projection.getFileSource(automationId("6102"))).toMatchObject({ phase: "arming" });

    // The session's principal still says host-person, but the pairing was
    // revoked on the host: the stand-in for a window's capability refuses.
    paired = false;
    expect(await json(await handler(fromDevice(save("6103"), "host-person")))).toMatchObject({
      kind: "automation-command-failed",
    });
    expect(projection.getDefinition(automationId("6103"))).toBeUndefined();
  });

  it("raises a file routine's activity history for the host's own person and refuses a restricted device", async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "octant-file-window-device-")));
    directories.push(root);
    mkdirSync(join(root, "Inbox"));
    const { handler, projection } = createHarness({
      personPairedDeviceCurrent: () => true,
      prepareFileSource: (input) =>
        prepareAutomationFileDefinition({
          automationId: input.command.automationId,
          expectedVersion: input.command.expectedVersion,
          filesystem: liveWorkFilesystem,
          authority: {
            canonicalRoot: root,
            bindingIdentity: "fixture host-owned Project binding",
            current: input.current,
          },
          definition: input.command.definition,
          current: input.current,
          signal: input.signal,
          now: () => Schema.decodeUnknownSync(UtcTimestamp)(now),
        }),
    });
    const id = automationId("6111");
    await handler(
      fromDevice(
        postCommand({
          kind: "create-automation",
          automationId: id,
          expectedVersion: 0,
          definition: automationDefinitionDraftFixture({
            trigger: {
              kind: "file-arrival",
              directory: "Inbox",
              includeExtensions: ["txt"],
              excludeDirectories: [],
              settleSeconds: 2,
              automaticStartLimit: 8,
            },
          }),
        }),
        "host-person",
      ),
    );
    const raise = () =>
      postCommand({
        kind: "change-file-automation-activity-window",
        automationId: id,
        expectedVersion: projection.getDefinition(id)?.version ?? 0,
        change: { kind: "raise", activityWindowLimit: 256 },
      });
    expect(await json(await handler(fromDevice(raise(), "hub-roster")))).toMatchObject({
      kind: "automation-command-failed",
      reason: "unauthorized",
    });
    expect(projection.getFileSource(id)?.activityWindowLimit).toBeUndefined();
    expect(await json(await handler(fromDevice(raise(), "host-person")))).toMatchObject({
      kind: "automation-updated",
    });
    expect(projection.getFileSource(id)?.activityWindowLimit).toBe(256);
  });

  it("saves a routine in a server Project for the host's own person, refuses a restricted device, and refuses a file trigger there", async () => {
    let prepared = 0;
    const { handler, projection } = createHarness({
      serverProjects: () => [{ id: AUTOMATION_TEST_IDS.otherProject, mode: "work" }],
      personPairedDeviceCurrent: () => true,
      prepareFileSource: async () => {
        prepared += 1;
        throw new Error("A server Project has no folder on this host.");
      },
    });
    const draft = automationDefinitionDraftFixture();
    const onServer = (id: string, trigger?: unknown) =>
      postCommand({
        kind: "create-automation",
        automationId: automationId(id),
        expectedVersion: 0,
        definition: {
          ...draft,
          ...(trigger === undefined ? {} : { trigger }),
          projectId: AUTOMATION_TEST_IDS.otherProject,
          binding: { ...draft.binding, projectId: AUTOMATION_TEST_IDS.otherProject },
          executionProfile: {
            ...draft.executionProfile,
            projectId: AUTOMATION_TEST_IDS.otherProject,
          },
        },
      });

    expect(await json(await handler(onServer("6201")))).toMatchObject({
      kind: "automation-created",
    });
    expect(await json(await handler(fromDevice(onServer("6202"), "host-person")))).toMatchObject({
      kind: "automation-created",
    });
    expect(await json(await handler(fromDevice(onServer("6203"), "hub-roster")))).toMatchObject({
      kind: "automation-command-failed",
      reason: "unauthorized",
    });
    expect(projection.getDefinition(automationId("6203"))).toBeUndefined();

    const fileRoutine = await json(
      await handler(
        onServer("6204", {
          kind: "file-arrival",
          directory: "Inbox",
          includeExtensions: ["txt"],
          excludeDirectories: [],
          settleSeconds: 2,
          automaticStartLimit: 8,
        }),
      ),
    );
    expect(fileRoutine).toMatchObject({
      kind: "automation-command-failed",
      reason: "blocked",
      message:
        "A file automation watches a folder on this computer, so it cannot run in a Project on a server.",
    });
    expect(prepared).toBe(0);
    expect(projection.getDefinition(automationId("6204"))).toBeUndefined();
  });

  it("lists event sources for a device the host's own person paired and refuses a restricted device", async () => {
    const { handler } = createHarness({ personPairedDeviceCurrent: () => true });
    const sources = () => new Request("http://127.0.0.1/api/automations/event-sources");
    expect((await handler(fromDevice(sources(), "hub-roster")))?.status).toBe(403);
    const response = await handler(fromDevice(sources(), "host-person"));
    expect(response?.status).toBe(200);
    expect(await response?.json()).toEqual([]);
  });

  it("refuses a caller-supplied source proof or a Save without host folder preparation", async () => {
    const { handler, projection } = createHarness();
    const id = automationId("6003");
    const body = {
      kind: "create-automation",
      automationId: id,
      expectedVersion: 0,
      definition: automationDefinitionDraftFixture({
        trigger: {
          kind: "file-arrival",
          directory: "Inbox",
          includeExtensions: [],
          excludeDirectories: [],
          settleSeconds: 2,
          automaticStartLimit: 8,
        },
      }),
    };
    expect(
      await json(
        await handler(postCommand({ ...body, fileSource: { sourceIdentity: "a".repeat(64) } })),
      ),
    ).toMatchObject({ kind: "automation-command-failed", reason: "invalid" });
    expect(await json(await handler(postCommand(body)))).toMatchObject({
      kind: "automation-command-failed",
      reason: "blocked",
    });
    expect(projection.getDefinition(id)).toBeUndefined();
  });

  it("keeps the owner of a colliding workflow trigger private across Projects", async () => {
    const { handler, store } = createHarness();
    const bound = automationWorkflowDefinitionFixture(AUTOMATION_TEST_IDS.otherProject);
    store.appendDefinitionCreated({ automation: bound });
    const result = await json(
      await handler(
        postCommand({
          kind: "create-automation",
          automationId: bound.id,
          expectedVersion: 0,
          definition: automationDefinitionDraftFixture(),
        }),
      ),
    );
    expect(result).toMatchObject({ kind: "automation-command-failed", reason: "unauthorized" });
    expect(JSON.stringify(result)).not.toContain(automationWorkflowDraftFixture().workflow.name);
  });

  it("refuses a workflow trigger on the routine route before preparing its input folder", async () => {
    const prepareFileSource = vi.fn();
    const { handler, projection } = createHarness({ prepareFileSource });
    const id = automationId("6010");
    const draft = automationWorkflowDraftFixture();
    const response = await handler(
      postCommand({
        kind: "create-automation",
        automationId: id,
        expectedVersion: 0,
        definition: {
          ...draft,
          trigger: {
            kind: "file-arrival",
            directory: "Inbox",
            includeExtensions: [],
            excludeDirectories: [],
            settleSeconds: 2,
            automaticStartLimit: 8,
          },
        },
      }),
    );
    expect(await json(response)).toMatchObject({
      kind: "automation-command-failed",
      reason: "blocked",
      message: expect.stringContaining(draft.workflow.name),
    });
    expect(prepareFileSource).not.toHaveBeenCalled();
    expect(projection.getDefinition(id)).toBeUndefined();
  });

  it("passes through unrelated paths", async () => {
    const { handler } = createHarness();
    expect(await handler(getRequest("/api/unrelated"))).toBeUndefined();
    expect(await handler(getRequest("/api/automations/unknown"))).toBeDefined();
    const unknown = await handler(getRequest("/api/automations/unknown"));
    expect(unknown?.status).toBe(400);
  });

  it("rejects non-loopback requests and disallowed origins before authentication", async () => {
    const { handler } = createHarness();
    const nonLoopback = await handler(
      new Request("http://automation.example/api/automations/list?mode=all"),
    );
    expect(nonLoopback?.status).toBe(400);
    const badOrigin = await handler(
      new Request("http://127.0.0.1/api/automations/list?mode=all", {
        headers: { origin: "https://automation.example" },
      }),
    );
    expect(badOrigin?.status).toBe(400);
  });

  it("answers CORS preflight without exposing state", async () => {
    const { handler } = createHarness();
    const response = await handler(
      new Request("http://127.0.0.1/api/automations/list", {
        method: "OPTIONS",
        headers: { origin: "http://127.0.0.1:3000" },
      }),
    );
    expect(response?.status).toBe(204);
  });

  it("rejects requests without a valid window capability", async () => {
    const { handler } = createHarness();
    const missing = await handler(new Request("http://127.0.0.1/api/automations/list?mode=all"));
    expect(missing?.status).toBe(401);
    const wrong = await handler(
      new Request("http://127.0.0.1/api/automations/list?mode=all", {
        headers: { "x-octant-window-capability": "B".repeat(43) },
      }),
    );
    expect(wrong?.status).toBe(401);
  });

  it("rejects principal identity smuggled through the query string", async () => {
    const { handler } = createHarness();
    const response = await handler(getRequest("/api/automations/list?mode=all&hostId=evil"));
    expect(response?.status).toBe(400);
  });

  it("lists bounded sanitized summaries for accessible Projects only", async () => {
    const harness = createHarness();
    seedAutomation(harness, automationId("aa01"));
    seedInaccessibleAutomation(harness, automationId("aa02"));

    const body = await json(await harness.handler(getRequest("/api/automations/list?mode=all")));
    const decoded = decodeAutomationQueryResponse(body);
    expect(decoded.kind).toBe("automation-list");
    if (decoded.kind !== "automation-list") return;
    expect(decoded.items.map((item) => String(item.id))).toEqual([automationId("aa01")]);
    expect(decoded.items[0]?.nextDueAt).not.toBeNull();
    // Totals cover only Automations the caller may see, never the hidden one.
    expect(decoded.totals).toEqual({
      automations: 1,
      enabled: 1,
      windowDays: 30,
      runs: 0,
      succeeded: 0,
      ended: 0,
    });
    // Sanitized: no prompts, bindings, profiles, or delivery targets on the wire.
    const raw = JSON.stringify(body);
    expect(raw).not.toContain("taskPrompt");
    expect(raw).not.toContain("Summarize the Project's open work.");
    expect(raw).not.toContain("binding");
    expect(raw).not.toContain("authorityProfile");
  });

  it("marks the list as unloaded and refuses commands when start-up could not read the history", async () => {
    const harness = createHarness({ historyAvailable: () => false });
    seedAutomation(harness, automationId("aa01"));

    const list = decodeAutomationQueryResponse(
      await json(await harness.handler(getRequest("/api/automations/list?mode=all"))),
    );
    expect(list).toEqual({ kind: "automation-list", items: [], historyUnavailable: true });

    const refused = await json(
      await harness.handler(
        postCommand({
          kind: "run-now-automation",
          automationId: automationId("aa01"),
          expectedVersion: 1,
        }),
      ),
    );
    expect(refused).toMatchObject({ kind: "automation-command-failed", reason: "unsupported" });
  });

  it("filters lists by mode and requested Project, failing closed on foreign Projects", async () => {
    const harness = createHarness();
    seedAutomation(harness, automationId("ab01"));

    const codeOnly = decodeAutomationQueryResponse(
      await json(await harness.handler(getRequest("/api/automations/list?mode=code"))),
    );
    if (codeOnly.kind !== "automation-list") throw new Error("expected list");
    expect(codeOnly.items).toHaveLength(0);

    const foreign = decodeAutomationQueryResponse(
      await json(
        await harness.handler(
          getRequest(
            `/api/automations/list?mode=all&projectId=${AUTOMATION_TEST_IDS.otherProject}`,
          ),
        ),
      ),
    );
    if (foreign.kind !== "automation-list") throw new Error("expected list");
    expect(foreign.items).toHaveLength(0);
  });

  it("pages summaries newest-first with an opaque cursor", async () => {
    const harness = createHarness();
    seedAutomation(harness, automationId("ac01"));
    seedAutomation(harness, automationId("ac02"));
    seedAutomation(harness, automationId("ac03"));

    const first = decodeAutomationQueryResponse(
      await json(await harness.handler(getRequest("/api/automations/list?mode=all&limit=2"))),
    );
    if (first.kind !== "automation-list") throw new Error("expected list");
    expect(first.items).toHaveLength(2);
    expect(first.nextCursor).toBeDefined();

    const second = decodeAutomationQueryResponse(
      await json(
        await harness.handler(
          getRequest(
            `/api/automations/list?mode=all&limit=2&cursor=${encodeURIComponent(first.nextCursor ?? "")}`,
          ),
        ),
      ),
    );
    if (second.kind !== "automation-list") throw new Error("expected list");
    expect(second.items).toHaveLength(1);
    expect(second.nextCursor).toBeUndefined();
    const ids = [...first.items, ...second.items].map((item) => String(item.id));
    expect(new Set(ids).size).toBe(3);
  });

  it("returns detail with bounded run history and 404s unknown or foreign automations", async () => {
    const harness = createHarness();
    seedAutomation(harness, automationId("ad01"));
    seedInaccessibleAutomation(harness, automationId("ad02"));
    const accepted = harness.service.execute({
      kind: "run-now-automation",
      automationId: automationId("ad01"),
      expectedVersion: 1,
      principal: localPrincipal,
      origin: { kind: "interactive" },
      runNowRequestId: AUTOMATION_TEST_IDS.runNowRequest,
    } as unknown as AutomationCommand);
    expect(accepted.kind).toBe("automation-run-accepted");

    const detail = decodeAutomationQueryResponse(
      await json(
        await harness.handler(
          getRequest(`/api/automations/get?automationId=${automationId("ad01")}`),
        ),
      ),
    );
    expect(detail.kind).toBe("automation-detail");
    if (detail.kind !== "automation-detail") return;
    expect(String(detail.automation.id)).toBe(automationId("ad01"));
    expect(detail.runs).toHaveLength(1);

    const missing = await harness.handler(
      getRequest("/api/automations/get?automationId=fa000000-0000-4000-8000-0000000000ff"),
    );
    expect(missing?.status).toBe(404);
    const foreign = await harness.handler(
      getRequest(`/api/automations/get?automationId=${automationId("ad02")}`),
    );
    expect(foreign?.status).toBe(404);
  });

  it("pages run history newest-first and keeps archived history readable", async () => {
    const harness = createHarness();
    seedAutomation(harness, automationId("ae01"));
    const first = harness.service.execute({
      kind: "run-now-automation",
      automationId: automationId("ae01"),
      expectedVersion: 1,
      principal: localPrincipal,
      origin: { kind: "interactive" },
      runNowRequestId: "fb000000-0000-4000-8000-000000000001",
    } as unknown as AutomationCommand);
    if (first.kind !== "automation-run-accepted") throw new Error("expected run");
    const cancelled = harness.service.execute({
      kind: "cancel-current-automation-run",
      automationId: automationId("ae01"),
      expectedVersion: 1,
      principal: localPrincipal,
      origin: { kind: "interactive" },
      runId: first.run.id,
      cancelRunRequestId: "fb000000-0000-4000-8000-000000000002",
      expectedRunVersion: first.run.version,
    } as unknown as AutomationCommand);
    expect(cancelled.kind).toBe("automation-run-cancelled");
    const second = harness.service.execute({
      kind: "run-now-automation",
      automationId: automationId("ae01"),
      expectedVersion: 1,
      principal: localPrincipal,
      origin: { kind: "interactive" },
      runNowRequestId: "fb000000-0000-4000-8000-000000000003",
    } as unknown as AutomationCommand);
    expect(second.kind).toBe("automation-run-accepted");
    const archive = harness.service.execute({
      kind: "archive-automation",
      automationId: automationId("ae01"),
      expectedVersion: 1,
      principal: localPrincipal,
      origin: { kind: "interactive" },
    } as unknown as AutomationCommand);
    expect(archive.kind).toBe("automation-archived");

    const page = decodeAutomationQueryResponse(
      await json(
        await harness.handler(
          getRequest(`/api/automations/history?automationId=${automationId("ae01")}&limit=1`),
        ),
      ),
    );
    expect(page.kind).toBe("automation-history");
    if (page.kind !== "automation-history") return;
    expect(page.runs).toHaveLength(1);
    expect(page.nextCursor).toBeDefined();

    const rest = decodeAutomationQueryResponse(
      await json(
        await harness.handler(
          getRequest(
            `/api/automations/history?automationId=${automationId("ae01")}&limit=1&cursor=${encodeURIComponent(page.nextCursor ?? "")}`,
          ),
        ),
      ),
    );
    if (rest.kind !== "automation-history") throw new Error("expected history");
    expect(rest.runs).toHaveLength(1);
    expect(String(rest.runs[0]?.id)).not.toBe(String(page.runs[0]?.id));
  });

  it("executes create and run-now commands with the authenticated principal injected", async () => {
    const harness = createHarness();
    const createResponse = await harness.handler(
      postCommand({
        kind: "create-automation",
        automationId: automationId("af01"),
        expectedVersion: 0,
        definition: automationDefinitionDraftFixture(),
      }),
    );
    const created = decodeAutomationCommandResult(await json(createResponse));
    expect(created.kind).toBe("automation-created");
    if (created.kind !== "automation-created") return;
    // The route injects the transport-authenticated window principal, not body data.
    expect(created.automation.createdBy).toEqual({
      kind: "local-window",
      windowId: String(windowId),
      capabilityGeneration: 0,
    });

    const runResponse = await harness.handler(
      postCommand({
        kind: "run-now-automation",
        automationId: automationId("af01"),
        expectedVersion: 1,
        runNowRequestId: AUTOMATION_TEST_IDS.runNowRequest,
      }),
    );
    const run = decodeAutomationCommandResult(await json(runResponse));
    expect(run.kind).toBe("automation-run-accepted");
  });

  it("refuses to save a webhook condition on a value no delivery carries, and names it", async () => {
    const harness = createHarness();
    const result = decodeAutomationCommandResult(
      await json(
        await harness.handler(
          postCommand({
            kind: "create-automation",
            automationId: automationId("af03"),
            expectedVersion: 0,
            definition: {
              ...automationDefinitionDraftFixture(),
              trigger: {
                kind: "integration-event",
                integrationId: "octant.webhooks",
                sourceId: "endpoint",
                filters: {
                  endpoint: "AAAAAAAAAAAAAAAAAAAAAA",
                  "when-1": "headers.webhook-signature exists",
                },
                pollMinutes: 1,
                automaticStartLimit: 8,
              },
            },
          }),
        ),
      ),
    );
    expect(result).toMatchObject({
      kind: "automation-command-failed",
      message: expect.stringMatching(
        /"headers\.webhook-signature exists" can never hold: the webhook-signature header/,
      ),
    });
  });

  it("refuses to save a webhook condition no delivery can satisfy, and says why", async () => {
    const harness = createHarness();
    const result = decodeAutomationCommandResult(
      await json(
        await harness.handler(
          postCommand({
            kind: "create-automation",
            automationId: automationId("af03"),
            expectedVersion: 0,
            definition: {
              ...automationDefinitionDraftFixture(),
              trigger: {
                kind: "integration-event",
                integrationId: "octant.webhooks",
                sourceId: "endpoint",
                filters: {
                  endpoint: "AAAAAAAAAAAAAAAAAAAAAA",
                  "when-1": "headers.authorization exists",
                },
                pollMinutes: 1,
                automaticStartLimit: 8,
              },
            },
          }),
        ),
      ),
    );
    expect(result).toMatchObject({
      kind: "automation-command-failed",
      message: expect.stringMatching(
        /"headers\.authorization exists" can never hold: the public entrance drops the authorization header/,
      ),
    });
  });

  it.each([
    [
      "when-1",
      "body.action equals opened",
      "“body.action equals opened” is not a condition Octant can read. Choose its field, comparison and value again, or remove it.",
    ],
    [
      "fold-seconds",
      "ten",
      "“Wait and start one run for all that come within” takes a whole number of seconds from 1 to 604,800.",
    ],
    [
      "fold-by",
      "number",
      "“Wait only for deliveries with the same” takes a field, like body.pull_request.number.",
    ],
    [
      "max-age-minutes",
      "0",
      "“Skip deliveries older than” takes a whole number of minutes from 1 to 10,080.",
    ],
    [
      "replay-key",
      "body.id",
      "“Skip repeats within seven days, told apart by” takes a value from the delivery in double braces, like {{body.id}}.",
    ],
  ])(
    "says which field of a webhook automation a save cannot read: %s",
    async (key, value, words) => {
      const harness = createHarness();
      const result = decodeAutomationCommandResult(
        await json(
          await harness.handler(
            postCommand({
              kind: "create-automation",
              automationId: automationId("af03"),
              expectedVersion: 0,
              definition: {
                ...automationDefinitionDraftFixture(),
                trigger: {
                  kind: "integration-event",
                  integrationId: "octant.webhooks",
                  sourceId: "endpoint",
                  filters: { endpoint: "AAAAAAAAAAAAAAAAAAAAAA", [key]: value },
                  pollMinutes: 1,
                  automaticStartLimit: 8,
                },
              },
            }),
          ),
        ),
      );
      expect(result).toMatchObject({ kind: "automation-command-failed", message: words });
    },
  );

  it.each([
    [
      "a new automation",
      "create-automation",
      "repo-connector",
      undefined,
      /connection and filters\.$/,
    ],
    [
      "an edit",
      "update-automation",
      "repo-connector",
      undefined,
      /To watch another source or use other filters, make a new automation\.$/,
    ],
    [
      "a webhook's edit",
      "update-automation",
      "octant.webhooks",
      undefined,
      /To watch another source, make a new automation\.$/,
    ],
    [
      "an automation to turn on again",
      "update-automation",
      "repo-connector",
      true,
      /Finish and review the threads it has started, .* then turn the automation on again\.$/,
    ],
  ] as const)(
    "says what helps when the host cannot take the event source of %s",
    async (_name, kind, integrationId, rearmEvents, message) => {
      const harness = createHarness();
      const id = automationId("af04");
      if (kind === "update-automation") seedAutomation(harness, id);
      const response = await harness.handler(
        postCommand({
          kind,
          automationId: id,
          expectedVersion: kind === "update-automation" ? 1 : 0,
          definition: automationDefinitionDraftFixture({
            trigger: {
              kind: "integration-event",
              integrationId,
              sourceId: "endpoint",
              filters: { endpoint: "AAAAAAAAAAAAAAAAAAAAAA" },
              pollMinutes: 1,
              automaticStartLimit: 8,
            },
          }),
          ...(rearmEvents === undefined ? {} : { rearmEvents }),
        }),
      );
      expect(await json(response)).toMatchObject({
        reason: "blocked",
        message: expect.stringMatching(message),
      });
    },
  );

  it.each([
    [
      "sets one up",
      "create-automation",
      undefined,
      "Configure an event automation from a window on this computer or a device you paired at Full access.",
    ],
    [
      "changes one",
      "update-automation",
      undefined,
      "Configure an event automation from a window on this computer or a device you paired at Full access.",
    ],
    [
      "turns one on again",
      "update-automation",
      true,
      "Only you can turn this automation on again, from a window on this computer or a device you paired at Full access.",
    ],
  ] as const)(
    "names the access an event automation takes when a device below it %s",
    async (_act, kind, rearmEvents, message) => {
      const harness = createHarness();
      const id = automationId("af05");
      if (kind === "update-automation") seedAutomation(harness, id);
      const response = await harness.handler(
        fromDevice(
          postCommand({
            kind,
            automationId: id,
            expectedVersion: kind === "update-automation" ? 1 : 0,
            definition: automationDefinitionDraftFixture({
              trigger: {
                kind: "integration-event",
                integrationId: "repo-connector",
                sourceId: "endpoint",
                filters: { endpoint: "AAAAAAAAAAAAAAAAAAAAAA" },
                pollMinutes: 1,
                automaticStartLimit: 8,
              },
            }),
            ...(rearmEvents === undefined ? {} : { rearmEvents }),
          }),
          "hub-roster",
        ),
      );
      expect(await json(response)).toMatchObject({ reason: "unauthorized", message });
    },
  );

  it("rejects command bodies that smuggle principal or origin", async () => {
    const harness = createHarness();
    const withPrincipal = await harness.handler(
      postCommand({
        kind: "create-automation",
        automationId: automationId("b001"),
        expectedVersion: 0,
        principal: localPrincipal,
        definition: automationDefinitionDraftFixture(),
      }),
    );
    expect(withPrincipal?.status).toBe(400);
    const withOrigin = await harness.handler(
      postCommand({
        kind: "run-now-automation",
        automationId: automationId("b001"),
        expectedVersion: 1,
        origin: { kind: "automation-run" },
        runNowRequestId: AUTOMATION_TEST_IDS.runNowRequest,
      }),
    );
    expect(withOrigin?.status).toBe(400);
  });

  it("denies mutations against unknown or inaccessible Projects before side effects", async () => {
    const harness = createHarness();
    seedInaccessibleAutomation(harness, automationId("b101"));
    const draft = automationDefinitionDraftFixture();

    const foreignCreate = decodeAutomationCommandResult(
      await json(
        await harness.handler(
          postCommand({
            kind: "create-automation",
            automationId: automationId("b102"),
            expectedVersion: 0,
            definition: {
              ...draft,
              projectId: AUTOMATION_TEST_IDS.otherProject,
              binding: { ...draft.binding, projectId: AUTOMATION_TEST_IDS.otherProject },
              executionProfile: {
                ...draft.executionProfile,
                projectId: AUTOMATION_TEST_IDS.otherProject,
              },
            },
          }),
        ),
      ),
    );
    expect(foreignCreate).toMatchObject({
      kind: "automation-command-failed",
      reason: "unauthorized",
    });
    expect(harness.projection.getDefinition(automationId("b102"))).toBeUndefined();

    const foreignPause = decodeAutomationCommandResult(
      await json(
        await harness.handler(
          postCommand({
            kind: "pause-automation",
            automationId: automationId("b101"),
            expectedVersion: 1,
          }),
        ),
      ),
    );
    expect(foreignPause).toMatchObject({
      kind: "automation-command-failed",
      reason: "unauthorized",
    });

    const unknown = decodeAutomationCommandResult(
      await json(
        await harness.handler(
          postCommand({
            kind: "pause-automation",
            automationId: "fa000000-0000-4000-8000-0000000000fe",
            expectedVersion: 1,
          }),
        ),
      ),
    );
    expect(unknown).toMatchObject({ kind: "automation-command-failed", reason: "not-found" });
  });

  it("refuses a paired device opting a routine into its Project's level, and lets a local window", async () => {
    const harness = createHarness();
    const create = (id: string) =>
      postCommand({
        kind: "create-automation",
        automationId: automationId(id),
        expectedVersion: 0,
        definition: { ...automationDefinitionDraftFixture(), projectLevel: "opted-in" },
      });
    const remote = create("b301");
    bindPrincipalRouteContext(remote, {
      principal: {
        kind: "remote-device",
        hostId: listenerHostId,
        deviceId: remoteDeviceId as never,
        credentialGeneration: 1,
        origin: "https://remote.example",
        protocolVersion: 1,
        capabilityDigest: "d".repeat(64),
        sessionId: "00000000-0000-4000-8000-000000000403" as never,
      },
      scopeId: decodeWindowId(remoteDeviceId),
    });
    expect(decodeAutomationCommandResult(await json(await harness.handler(remote)))).toMatchObject({
      kind: "automation-command-failed",
      reason: "unauthorized",
    });
    expect(harness.projection.getDefinition(automationId("b301"))).toBeUndefined();

    const local = decodeAutomationCommandResult(await json(await harness.handler(create("b302"))));
    expect(local.kind).not.toBe("automation-command-failed");
    expect(harness.projection.getDefinition(automationId("b302"))?.projectLevel).toBe("opted-in");
  });

  it("refuses a paired device letting a routine merge its pull requests, and lets a local window", async () => {
    const harness = createHarness();
    const create = (id: string) =>
      postCommand({
        kind: "create-automation",
        automationId: automationId(id),
        expectedVersion: 0,
        definition: { ...automationDefinitionDraftFixture(), agentMerge: "allowed" },
      });
    const remote = create("b311");
    bindPrincipalRouteContext(remote, {
      principal: {
        kind: "remote-device",
        hostId: listenerHostId,
        deviceId: remoteDeviceId as never,
        credentialGeneration: 1,
        origin: "https://remote.example",
        protocolVersion: 1,
        capabilityDigest: "d".repeat(64),
        sessionId: "00000000-0000-4000-8000-000000000403" as never,
      },
      scopeId: decodeWindowId(remoteDeviceId),
    });
    expect(decodeAutomationCommandResult(await json(await harness.handler(remote)))).toMatchObject({
      kind: "automation-command-failed",
      reason: "unauthorized",
    });
    expect(harness.projection.getDefinition(automationId("b311"))).toBeUndefined();

    const local = decodeAutomationCommandResult(await json(await harness.handler(create("b312"))));
    expect(local.kind).not.toBe("automation-command-failed");
    expect(harness.projection.getDefinition(automationId("b312"))?.agentMerge).toBe("allowed");
  });

  it("rejects a remote-device principal from another host and allows the owning host", async () => {
    const harness = createHarness();
    const foreignHostId = decodeStableHostId("00000000-0000-4000-8000-000000000405");
    seedAutomation(harness, automationId("b201"));

    const list = await harness.handler(
      fromDevice(getRequest("/api/automations/list?mode=all"), "host-person"),
    );
    expect(await json(list)).toMatchObject({ items: [{ id: automationId("b201") }] });

    const foreignRequest = postCommand({
      kind: "run-now-automation",
      automationId: automationId("b201"),
      expectedVersion: 1,
      runNowRequestId: AUTOMATION_TEST_IDS.runNowRequest,
    });
    bindPrincipalRouteContext(foreignRequest, {
      principal: {
        kind: "remote-device",
        hostId: foreignHostId,
        deviceId: remoteDeviceId as never,
        credentialGeneration: 1,
        origin: "https://remote.example",
        protocolVersion: 1,
        capabilityDigest: "d".repeat(64),
        sessionId: "00000000-0000-4000-8000-000000000403" as never,
      },
      scopeId: decodeWindowId(remoteDeviceId),
    });
    const denied = await harness.handler(foreignRequest);
    expect(denied?.status).toBe(401);

    const owningRequest = postCommand({
      kind: "run-now-automation",
      automationId: automationId("b201"),
      expectedVersion: 1,
      runNowRequestId: AUTOMATION_TEST_IDS.runNowRequest,
    });
    bindPrincipalRouteContext(owningRequest, {
      principal: {
        kind: "remote-device",
        hostId: listenerHostId,
        deviceId: remoteDeviceId as never,
        credentialGeneration: 1,
        origin: "https://remote.example",
        protocolVersion: 1,
        capabilityDigest: "d".repeat(64),
        sessionId: "00000000-0000-4000-8000-000000000403" as never,
      },
      scopeId: decodeWindowId(remoteDeviceId),
    });
    const accepted = decodeAutomationCommandResult(
      await json(await harness.handler(owningRequest)),
    );
    expect(accepted.kind).toBe("automation-run-accepted");

    const foreignRead = getRequest(`/api/automations/get?automationId=${automationId("b201")}`);
    bindPrincipalRouteContext(foreignRead, {
      principal: {
        kind: "remote-device",
        hostId: foreignHostId,
        deviceId: remoteDeviceId as never,
        credentialGeneration: 1,
        origin: "https://remote.example",
        protocolVersion: 1,
        capabilityDigest: "d".repeat(64),
        sessionId: "00000000-0000-4000-8000-000000000403" as never,
      },
      scopeId: decodeWindowId(remoteDeviceId),
    });
    const deniedRead = await harness.handler(foreignRead);
    expect(deniedRead?.status).toBe(401);
  });

  it("withholds a Full access webhook routine's endpoint from a device below Full and shows it to the person", async () => {
    const harness = createHarness();
    const endpoint = "70000000-0000-4000-8000-000000000001";
    // A webhook routine is saved only with its event source prepared on the host.
    const preparation = await prepareAutomationEventDefinition({
      definition: automationDefinitionDraftFixture({
        trigger: {
          kind: "integration-event",
          integrationId: "octant.webhooks",
          sourceId: "delivery",
          filters: { endpoint },
          pollMinutes: 1,
          automaticStartLimit: 8,
        } as never,
        runLevel: "full-access",
      }),
      sources: {
        choices: async () => [],
        bind: async () => ({
          identity: "a".repeat(64),
          label: "Webhook deliveries",
          semantics: "append",
          current: () => true,
          read: async () => ({ kind: "complete", events: [] }),
        }),
      },
      rearm: false,
      current: () => true,
      signal: new AbortController().signal,
      now: () => Schema.decodeUnknownSync(UtcTimestamp)(now),
    });
    if (preparation === undefined) throw new Error("Expected source preparation");
    const seeded = harness.service.execute(
      {
        kind: "create-automation",
        automationId: automationId("b301"),
        expectedVersion: 0,
        principal: localPrincipal,
        origin: { kind: "interactive" },
        definition: preparation.definition,
      } as unknown as AutomationCommand,
      undefined,
      undefined,
      preparation,
    );
    expect(seeded.kind).toBe("automation-created");
    const read = async (path: string, device: boolean) => {
      const request = getRequest(path);
      if (device)
        bindPrincipalRouteContext(request, {
          principal: {
            kind: "remote-device",
            hostId: listenerHostId,
            deviceId: remoteDeviceId as never,
            credentialGeneration: 1,
            origin: "https://remote.example",
            protocolVersion: 1,
            capabilityDigest: "d".repeat(64),
            sessionId: "00000000-0000-4000-8000-000000000403" as never,
            admittedBy: "host-person",
            accessLevel: "approve-and-steer",
          },
          scopeId: decodeWindowId(remoteDeviceId),
        });
      return JSON.stringify(await json(await harness.handler(request)));
    };
    for (const path of [
      "/api/automations/list?mode=all",
      `/api/automations/get?automationId=${automationId("b301")}`,
    ]) {
      expect(await read(path, false)).toContain(endpoint);
      expect(await read(path, true)).not.toContain(endpoint);
    }
    // Nor does a command it may send hand the routine back with it.
    const pause = postCommand({
      kind: "pause-automation",
      automationId: automationId("b301"),
      expectedVersion: 1,
    });
    bindPrincipalRouteContext(pause, {
      principal: {
        kind: "remote-device",
        hostId: listenerHostId,
        deviceId: remoteDeviceId as never,
        credentialGeneration: 1,
        origin: "https://remote.example",
        protocolVersion: 1,
        capabilityDigest: "d".repeat(64),
        sessionId: "00000000-0000-4000-8000-000000000403" as never,
        admittedBy: "host-person",
        accessLevel: "approve-and-steer",
      },
      scopeId: decodeWindowId(remoteDeviceId),
    });
    const paused = JSON.stringify(await json(await harness.handler(pause)));
    expect(paused).toContain("automation-paused");
    expect(paused).not.toContain(endpoint);
  });

  it("rejects malformed query parameters and oversized command bodies", async () => {
    const harness = createHarness();
    const badMode = await harness.handler(getRequest("/api/automations/list?mode=bogus"));
    expect(badMode?.status).toBe(400);
    const badLimit = await harness.handler(getRequest("/api/automations/list?mode=all&limit=zero"));
    expect(badLimit?.status).toBe(400);
    const badId = await harness.handler(getRequest("/api/automations/get?automationId=nope"));
    expect(badId?.status).toBe(400);
    const unknownParam = await harness.handler(
      getRequest("/api/automations/list?mode=all&extra=1"),
    );
    expect(unknownParam?.status).toBe(400);

    const oversized = await harness.handler(
      new Request("http://127.0.0.1/api/automations/commands", {
        method: "POST",
        headers: {
          "x-octant-window-capability": windowCapability,
          "content-type": "application/json",
        },
        body: JSON.stringify({ kind: "create-automation", padding: "x".repeat(1_100_000) }),
      }),
    );
    expect(oversized?.status).toBe(413);
    const notJson = await harness.handler(
      new Request("http://127.0.0.1/api/automations/commands", {
        method: "POST",
        headers: {
          "x-octant-window-capability": windowCapability,
          "content-type": "application/json",
        },
        body: "{not json",
      }),
    );
    expect(notJson?.status).toBe(400);
  });
});
