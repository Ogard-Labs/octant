import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Schema } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import {
  EventActor,
  LOCAL_HOST_ID,
  NATIVE_HARNESS_ROUTING_AGGREGATE_TYPE,
  decodeNativeHarnessSlotCandidate,
  decodeProjectId,
  decodeWindowId,
} from "@octant/contracts";
import { DeviceId, RemoteSessionId, StableHostId } from "@octant/contracts/remote-access";
import { createAuthenticatedProductDispatch } from "../authenticatedProductRoutes";
import { AGENT_ACCESS_ORIGIN } from "../clientPrincipal";
import { AggregateHeadsProjection } from "../persistence/aggregateHeadsProjection";
import { EventRegistry } from "../persistence/eventRegistry";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { ProjectionRegistry } from "../persistence/projection";
import { openSqlite } from "../persistence/sqlitePort";
import { bindPrincipalRouteContext } from "../principalRouteContext";
import { WindowAuthorityStore } from "../windowAuthorityStore";
import { registerNativeHarnessEvents } from "./nativeHarnessEvents";
import { createNativeHarnessRoutingRouteHandler } from "./nativeHarnessRoutingRoutes";
import { NativeHarnessRoutingStore } from "./nativeHarnessRoutingStore";

const directories: string[] = [];
const now = "2026-11-15T12:00:00.000Z";
const windowId = decodeWindowId("00000000-0000-4000-8000-000000000611");
const actor = Schema.decodeUnknownSync(EventActor)({
  kind: "local-user",
  actorId: "77777777-7777-4777-8777-777777777777",
});
const model = decodeNativeHarnessSlotCandidate({
  hostId: "00000000-0000-4000-8000-0000000000aa",
  providerInstanceId: "00000000-0000-4000-8000-000000000001",
  modelId: "big",
});
const device = {
  kind: "remote-device",
  hostId: Schema.decodeUnknownSync(StableHostId)("00000000-0000-4000-8000-000000000111"),
  deviceId: Schema.decodeUnknownSync(DeviceId)("00000000-0000-4000-8000-000000000222"),
  sessionId: Schema.decodeUnknownSync(RemoteSessionId)("00000000-0000-4000-8000-000000000333"),
  credentialGeneration: 1,
  protocolVersion: 1,
  origin: "https://remote.example",
  capabilityDigest: "a".repeat(64),
} as const;
const person = { ...device, admittedBy: "host-person" } as const;
const routingPath = "/api/native-harness/routing";
const change = {
  method: "PUT",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    configuration: {
      slots: [
        { id: "deep", candidates: [{ ...model, hostId: LOCAL_HOST_ID }], askBeforeUsing: true },
      ],
      jobSlots: [],
    },
    expectedVersion: 0,
  }),
};

afterEach(() => {
  while (directories.length > 0) rmSync(directories.pop()!, { recursive: true, force: true });
});

function fixture(seen: ReadonlyArray<string> = []) {
  const directory = mkdtempSync(join(tmpdir(), "octant-routing-routes-"));
  directories.push(directory);
  const connection = openSqlite(join(directory, "events.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => now);
  let counter = 0;
  const journal = new Journal({
    connection,
    registry: registerNativeHarnessEvents(new EventRegistry()),
    projections: new ProjectionRegistry().register(new AggregateHeadsProjection()),
    clock: () => now,
  });
  const store = new NativeHarnessRoutingStore({
    journal,
    uuid: () => `aaaaaaaa-aaaa-4aaa-8aaa-${(++counter).toString(16).padStart(12, "0")}`,
    actor,
    clock: () => now,
  });
  const asked: unknown[] = [];
  const handler = createNativeHarnessRoutingRouteHandler({
    windowAuthorityStore: new WindowAuthorityStore(),
    store,
    seesImages: (input) => {
      asked.push(input);
      return { kind: "available", describedBy: { model: "Haiku 5.5", provider: "Anthropic" } };
    },
    windowSeesProject: (_window, projectId) => seen.includes(String(projectId)),
  });
  const seesImages = (query: string) => {
    const request = new Request(`http://127.0.0.1/api/native-harness/routing/sees-images?${query}`);
    bindPrincipalRouteContext(request, {
      principal: { kind: "local-window" } as never,
      scopeId: windowId,
    });
    return handler(request);
  };
  const put = (authenticated: boolean) => {
    const request = new Request(`http://127.0.0.1${routingPath}`, change);
    if (authenticated) {
      bindPrincipalRouteContext(request, {
        principal: { kind: "local-window" } as never,
        scopeId: windowId,
      });
    }
    return handler(request);
  };
  const projectRead = (projectId: string) => {
    const request = new Request(
      `http://127.0.0.1/api/native-harness/routing/projects/${projectId}`,
    );
    bindPrincipalRouteContext(request, {
      principal: { kind: "local-window" } as never,
      scopeId: windowId,
    });
    return handler(request);
  };
  return { store, journal, handler, put, projectRead, seesImages, asked };
}

describe("native harness role routes", () => {
  it("refuses to say whether Sees images works for a Project the window cannot see", async () => {
    const visible = "00000000-0000-4000-8000-0000000000e1";
    const hidden = "00000000-0000-4000-8000-0000000000e2";
    const { seesImages, asked } = fixture([visible]);
    const model = "providerInstanceId=00000000-0000-4000-8000-000000000001&modelId=luna";
    expect((await seesImages(`projectId=${hidden}&${model}`))?.status).toBe(403);
    expect(asked).toEqual([]);
    const answer = await seesImages(`projectId=${visible}&${model}`);
    expect(answer?.status).toBe(200);
    expect(await answer?.json()).toMatchObject({ kind: "available" });
    expect((await seesImages(model))?.status).toBe(200);
  });

  it("refuses an unauthenticated role change and changes nothing", async () => {
    const { store, put } = fixture();
    const response = await put(false);
    expect(response?.status).toBe(401);
    expect(store.host().version).toBe(0);
  });

  it("saves a role and its flags when a person's window asks", async () => {
    const { store, put } = fixture();
    const response = await put(true);
    expect(response?.status).toBe(200);
    expect(store.host().configuration.slots[0]?.askBeforeUsing).toBe(true);
  });

  it("lets a Full pairing edit host roles, records the device and refuses stale edits", async () => {
    const { handler, journal, store } = fixture();
    const dispatch = createAuthenticatedProductDispatch({ dispatch: handler });
    const send = (init?: RequestInit) =>
      dispatch({
        request: new Request(device.origin + routingPath, init),
        principal: person,
      });
    expect((await send(change))?.status).toBe(200);
    expect(await (await send())?.json()).toEqual({ settings: store.host() });
    expect(store.host().configuration.slots[0]?.candidates[0]?.hostId).toBe(LOCAL_HOST_ID);
    expect((await send(change))?.status).toBe(409);
    const events = journal.replayAggregateType({
      aggregateType: NATIVE_HARNESS_ROUTING_AGGREGATE_TYPE,
      afterSequence: 0,
      limit: 10,
    });
    expect(events).toHaveLength(1);
    expect(events[0]?.actor).toEqual({
      kind: "remote-device",
      actorId: device.deviceId,
      deviceId: device.deviceId,
    });
  });

  it("refuses restricted, hub, unproved and agent sessions and keeps Project controls local", async () => {
    const { handler, store, asked } = fixture();
    const scopeId = decodeWindowId(device.deviceId);
    for (const principal of [
      device,
      { ...device, admittedBy: "hub-roster" },
      { ...person, accessLevel: "read-only" },
      { ...person, accessLevel: "approve-and-steer" },
      { ...person, origin: AGENT_ACCESS_ORIGIN },
    ] as const) {
      for (const init of [undefined, change]) {
        const request = new Request(`http://127.0.0.1${routingPath}`, init);
        bindPrincipalRouteContext(request, { principal, scopeId });
        expect((await handler(request))?.status).toBe(403);
      }
    }
    for (const suffix of ["/projects/00000000-0000-4000-8000-0000000000ee", "/sees-images"]) {
      const request = new Request(`http://127.0.0.1${routingPath}${suffix}`);
      bindPrincipalRouteContext(request, { principal: person, scopeId });
      expect((await handler(request))?.status).toBe(403);
    }
    expect(store.host().version).toBe(0);
    expect(asked).toEqual([]);
  });

  it("saves a person's choice for helpers of the threads they start, journals it with their device, and keeps it when a later role change leaves it out", async () => {
    const { handler, journal, store } = fixture();
    const dispatch = createAuthenticatedProductDispatch({ dispatch: handler });
    const send = (body: object) =>
      dispatch({
        request: new Request(device.origin + routingPath, {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
        principal: person,
      });
    const configuration = { slots: [], jobSlots: [] };
    expect(store.host()).not.toHaveProperty("helpersOfStartedThreads");
    expect(
      (await send({ configuration, helpersOfStartedThreads: "model-roles", expectedVersion: 0 }))
        ?.status,
    ).toBe(200);
    expect(store.host().helpersOfStartedThreads).toBe("model-roles");
    expect((await send({ configuration, expectedVersion: 1 }))?.status).toBe(200);
    expect(store.host()).toMatchObject({ helpersOfStartedThreads: "model-roles", version: 2 });
    expect(
      (await send({ configuration, helpersOfStartedThreads: "sometimes", expectedVersion: 2 }))
        ?.status,
    ).toBe(400);
    expect(store.host().version).toBe(2);
    const events = journal.replayAggregateType({
      aggregateType: NATIVE_HARNESS_ROUTING_AGGREGATE_TYPE,
      afterSequence: 0,
      limit: 10,
    });
    expect(events.map((event) => event.actor)).toEqual(
      [1, 2].map(() => ({
        kind: "remote-device",
        actorId: device.deviceId,
        deviceId: device.deviceId,
      })),
    );
    expect(events.map((event) => event.payload)).toMatchObject([
      { helpersOfStartedThreads: "model-roles", version: 1 },
      { helpersOfStartedThreads: "model-roles", version: 2 },
    ]);
  });

  it("saves the switch that lets a thread choose its agents' model, journals it with the person's device, and refuses it from anyone else", async () => {
    const { handler, journal, store } = fixture();
    const dispatch = createAuthenticatedProductDispatch({ dispatch: handler });
    const send = (body: object) =>
      dispatch({
        request: new Request(device.origin + routingPath, {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
        principal: person,
      });
    const configuration = { slots: [], jobSlots: [] };
    expect(store.host()).not.toHaveProperty("helperModelsPerThread");
    expect(
      (await send({ configuration, helperModelsPerThread: true, expectedVersion: 0 }))?.status,
    ).toBe(200);
    expect(store.host().helperModelsPerThread).toBe(true);
    // A later role change that leaves the switch out keeps it.
    expect((await send({ configuration, expectedVersion: 1 }))?.status).toBe(200);
    expect(store.host()).toMatchObject({ helperModelsPerThread: true, version: 2 });
    expect(
      (await send({ configuration, helperModelsPerThread: "yes", expectedVersion: 2 }))?.status,
    ).toBe(400);
    // A stale change is refused.
    expect(
      (await send({ configuration, helperModelsPerThread: false, expectedVersion: 1 }))?.status,
    ).not.toBe(200);
    expect(store.host()).toMatchObject({ helperModelsPerThread: true, version: 2 });

    const scopeId = decodeWindowId(device.deviceId);
    for (const principal of [
      { ...person, origin: AGENT_ACCESS_ORIGIN },
      device,
      { ...device, admittedBy: "hub-roster" },
    ] as const) {
      const request = new Request(`http://127.0.0.1${routingPath}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ configuration, helperModelsPerThread: false, expectedVersion: 2 }),
      });
      bindPrincipalRouteContext(request, { principal, scopeId });
      expect((await handler(request))?.status).toBe(403);
    }
    expect(store.host()).toMatchObject({ helperModelsPerThread: true, version: 2 });

    const events = journal.replayAggregateType({
      aggregateType: NATIVE_HARNESS_ROUTING_AGGREGATE_TYPE,
      afterSequence: 0,
      limit: 10,
    });
    expect(events.map((event) => event.actor)).toEqual(
      [1, 2].map(() => ({
        kind: "remote-device",
        actorId: device.deviceId,
        deviceId: device.deviceId,
      })),
    );
    expect(events.map((event) => event.payload)).toMatchObject([
      { helperModelsPerThread: true, version: 1 },
      { helperModelsPerThread: true, version: 2 },
    ]);
  });

  it("refuses a change to that choice from an agent's session and from any session that does not act as the person", async () => {
    const { handler, journal, store } = fixture();
    const scopeId = decodeWindowId(device.deviceId);
    for (const principal of [
      { ...person, origin: AGENT_ACCESS_ORIGIN },
      device,
      { ...device, admittedBy: "hub-roster" },
      { ...person, accessLevel: "read-only" },
      { ...person, accessLevel: "approve-and-steer" },
    ] as const) {
      const request = new Request(`http://127.0.0.1${routingPath}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          configuration: { slots: [], jobSlots: [] },
          helpersOfStartedThreads: "model-roles",
          expectedVersion: 0,
        }),
      });
      bindPrincipalRouteContext(request, { principal, scopeId });
      expect((await handler(request))?.status).toBe(403);
    }
    expect(store.host()).not.toHaveProperty("helpersOfStartedThreads");
    expect(store.host().version).toBe(0);
    expect(
      journal.replayAggregateType({
        aggregateType: NATIVE_HARNESS_ROUTING_AGGREGATE_TYPE,
        afterSequence: 0,
        limit: 10,
      }),
    ).toEqual([]);
  });

  it("tells a client the version a cleared Project override still has, so it can set one again", async () => {
    const { store, projectRead } = fixture();
    const projectId = decodeProjectId("00000000-0000-4000-8000-0000000000ee");
    store.updateHost({
      configuration: { slots: [{ id: "deep" as never, candidates: [model] }], jobSlots: [] },
      expectedVersion: 0 as never,
    });
    store.applyProjectCommand({
      kind: "set-project-routing-override",
      projectId,
      configuration: { slots: [{ id: "deep" as never, candidates: [model] }], jobSlots: [] },
      expectedVersion: 0 as never,
    });
    store.applyProjectCommand({
      kind: "clear-project-routing-override",
      projectId,
      expectedVersion: 1 as never,
    });
    const body = (await (await projectRead(String(projectId)))?.json()) as {
      override: unknown;
      version: number;
    };
    expect(body).toEqual({ override: null, version: 2 });
  });
});
