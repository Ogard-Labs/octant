import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  decodeEventActor,
  decodeNativeHarnessRoutingConfiguration,
  type EventActor,
  type WindowId,
} from "@octant/contracts";
import {
  REVIEW_FLOWS_AGGREGATE_TYPE,
  decodeChangeReviewFlows,
  type ChangeReviewFlows,
} from "@octant/contracts/review-flows";
import { builtInModelRoleName, modelRoleNamesFor } from "@octant/domain/model-role-names";
import { reviewFlowsBlockLength } from "@octant/domain/review-flows-policy";
import { afterEach, describe, expect, it } from "vitest";
import { AGENT_ACCESS_ORIGIN } from "../clientPrincipal";
import { registerNativeHarnessEvents } from "../harness/nativeHarnessEvents";
import { NativeHarnessRoutingStore } from "../harness/nativeHarnessRoutingStore";
import { AggregateHeadsProjection } from "../persistence/aggregateHeadsProjection";
import { EventRegistry } from "../persistence/eventRegistry";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { ProjectionRegistry } from "../persistence/projection";
import { openSqlite, type SqliteConnection } from "../persistence/sqlitePort";
import { bindPrincipalRouteContext } from "../principalRouteContext";
import { WindowAuthorityStore } from "../windowAuthorityStore";
import { createReviewFlowsRouteHandler } from "./reviewFlowsRoutes";
import {
  ReviewFlowsStore,
  registerReviewFlowsEvents,
  type ReviewFlowsAuthor,
} from "./reviewFlowsStore";

const directories: string[] = [];
const now = "2026-12-24T12:00:00.000Z";
const windowId = "00000000-0000-4000-8000-0000000000f0" as WindowId;
const capability = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const deviceId = "55000000-0000-4000-8000-000000000001";
const asHostPerson = (actor: EventActor): ReviewFlowsAuthor => ({ actor, actsAsHostPerson: true });
const person = asHostPerson(
  decodeEventActor({ kind: "local-user", actorId: "77777777-7777-4777-8777-777777777777" }),
);
const agent = asHostPerson(
  decodeEventActor({
    kind: "agent",
    actorId: "88888888-8888-4888-8888-888888888888",
    providerInstanceId: "00000000-0000-4000-8000-000000000001",
    threadId: "00000000-0000-4000-8000-000000000020",
  }),
);
const routine = asHostPerson(
  decodeEventActor({ kind: "system", actorId: "99999999-9999-4999-8999-999999999999" }),
);
const hubPairedDevice: ReviewFlowsAuthor = {
  actor: decodeEventActor({ kind: "remote-device", actorId: deviceId, deviceId }),
  actsAsHostPerson: false,
};

const normal = {
  name: "Normal",
  when: "Most changes.",
  steps: [
    [{ kind: "build", modelRole: "default" }],
    [{ kind: "role-check", name: "Diff review", modelRole: "slow" }],
  ],
};
const ui = {
  name: "UI",
  when: "Visible behavior, checked in a browser.",
  steps: [
    [{ kind: "build", modelRole: "default" }],
    [{ kind: "role-check", name: "Live QA", modelRole: "slow", note: "Open it in a browser." }],
  ],
};
const oneFlow = { flows: [normal], otherChecks: [] };
const twoFlows = { flows: [normal, ui], otherChecks: [], bounds: { fixesAfterFailedCheck: 2 } };
const changeTo = (expectedVersion: number, document: unknown): ChangeReviewFlows =>
  decodeChangeReviewFlows({ expectedVersion, document });

afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

function openConnection(): SqliteConnection {
  const directory = mkdtempSync(join(tmpdir(), "octant-review-flows-"));
  directories.push(directory);
  const connection = openSqlite(join(directory, "events.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => now);
  return connection;
}

function journalOn(connection: SqliteConnection): Journal {
  return new Journal({
    connection,
    registry: registerNativeHarnessEvents(registerReviewFlowsEvents(new EventRegistry())),
    projections: new ProjectionRegistry().register(new AggregateHeadsProjection()),
    clock: () => now,
  });
}

let counter = 0;
function uuid(): string {
  counter += 1;
  return `aaaaaaaa-aaaa-4aaa-8aaa-${counter.toString(16).padStart(12, "0")}`;
}

function storeOn(journal: Journal): ReviewFlowsStore {
  return new ReviewFlowsStore({ journal, uuid, clock: () => now });
}

function events(journal: Journal) {
  return journal.replayAggregateType({
    aggregateType: REVIEW_FLOWS_AGGREGATE_TYPE,
    afterSequence: 0,
    limit: 10,
  });
}

function deviceRequest(
  admission: "host-person" | "hub-roster" | "agent-grant",
  init: RequestInit = {},
): Request {
  const request = new Request("http://127.0.0.1/api/review-flows", init);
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
    } as never,
    scopeId: deviceId as never,
  });
  return request;
}

const put = (expectedVersion: number, document: unknown) =>
  ({
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ expectedVersion, document }),
  }) satisfies RequestInit;

describe("the review flows record", () => {
  it("reads as an empty document at version 0 on a host with nothing stored", () => {
    const connection = openConnection();
    const store = storeOn(journalOn(connection));

    expect(store.view(true)).toEqual({
      kind: "review-flows",
      document: { flows: [], otherChecks: [] },
      version: 0,
      canChange: true,
    });
    expect(store.document()).toEqual({ flows: [], otherChecks: [] });
    connection.close();
  });

  it("journals each change with the whole new document and rebuilds the record from the journal", () => {
    const connection = openConnection();
    const journal = journalOn(connection);
    const store = storeOn(journal);

    store.change(changeTo(0, oneFlow), person);
    const result = store.change(changeTo(1, twoFlows), person);

    const first = { ...oneFlow, flows: [{ ...normal, default: true }] };
    const second = { ...twoFlows, flows: [{ ...normal, default: true }, ui] };
    expect(result).toEqual({
      kind: "review-flows",
      document: second,
      version: 2,
      canChange: true,
    });
    expect(events(journal).map((event) => [event.eventName, event.payload])).toEqual([
      ["review-flows.changed@1", { document: first }],
      ["review-flows.changed@1", { document: second }],
    ]);

    const restarted = storeOn(journalOn(connection));
    expect(restarted.view(false)).toEqual({
      kind: "review-flows",
      document: second,
      version: 2,
      canChange: false,
    });
    expect(restarted.document()).toEqual(second);
    expect(restarted.change(changeTo(2, oneFlow), person)).toMatchObject({ version: 3 });
    connection.close();
  });

  it("refuses a change made against a version that is no longer current", () => {
    const connection = openConnection();
    const journal = journalOn(connection);
    const store = storeOn(journal);
    store.change(changeTo(0, oneFlow), person);

    const stale = store.change(changeTo(0, twoFlows), person);

    expect(stale).toMatchObject({ kind: "review-flows-refused", reason: "stale-version" });
    expect(store.document().flows).toHaveLength(1);
    expect(events(journal)).toHaveLength(1);
    connection.close();
  });

  it("refuses a change from an agent, a routine or a device a hub paired, and journals nothing", () => {
    const connection = openConnection();
    const journal = journalOn(connection);
    const store = storeOn(journal);

    for (const author of [agent, routine, hubPairedDevice]) {
      expect(store.change(changeTo(0, oneFlow), author)).toMatchObject({
        kind: "review-flows-refused",
        reason: "not-the-person",
      });
    }
    expect(events(journal)).toHaveLength(0);
    expect(store.document().flows).toEqual([]);
    connection.close();
  });

  it("refuses a save the flows' rules refuse, says where, and journals nothing", () => {
    const connection = openConnection();
    const journal = journalOn(connection);
    const store = storeOn(journal);

    expect(
      store.change(
        changeTo(0, { flows: [normal, { ...ui, name: "normal" }], otherChecks: [] }),
        person,
      ),
    ).toEqual({
      kind: "review-flows-refused",
      reason: "name-taken",
      message: 'Another flow is named "normal".',
      at: { kind: "flow", flow: 1, field: "name" },
    });
    expect(
      store.change(
        changeTo(0, { ...oneFlow, flows: [{ ...normal, name: "a".repeat(41) }] }),
        person,
      ),
    ).toMatchObject({ reason: "text-too-long", at: { kind: "flow", flow: 0, field: "name" } });
    expect(store.change(changeTo(0, { ...twoFlows, bounds: { flows: 1 } }), person)).toMatchObject({
      reason: "bound-exceeded",
      bound: "flows",
    });
    expect(events(journal)).toHaveLength(0);
    connection.close();
  });

  it("keeps what is stored when a bound is lowered below it, across a restart", () => {
    const connection = openConnection();
    const journal = journalOn(connection);
    const store = storeOn(journal);
    store.change(changeTo(0, twoFlows), person);

    const lowered = store.change(changeTo(1, { ...twoFlows, bounds: { flows: 1 } }), person);

    expect(lowered).toMatchObject({ kind: "review-flows", version: 2 });
    const restarted = storeOn(journalOn(connection));
    expect(restarted.document().flows.map((flow) => flow.name)).toEqual(["Normal", "UI"]);
    expect(
      restarted.change(
        changeTo(2, {
          ...twoFlows,
          bounds: { flows: 1 },
          flows: [normal, ui, { ...ui, name: "Third" }],
        }),
        person,
      ),
    ).toMatchObject({ reason: "bound-exceeded", bound: "flows" });
    connection.close();
  });

  it("measures the block with the role names it is given, and reads a role under its id until it has one", () => {
    const connection = openConnection();
    const underIds = reviewFlowsBlockLength(
      changeTo(0, oneFlow).document,
      (modelRole) => builtInModelRoleName(modelRole) ?? modelRole,
    );
    const fitsUnderIds = { ...oneFlow, bounds: { blockCharacters: underIds } };
    const named = new ReviewFlowsStore({
      journal: journalOn(connection),
      uuid,
      clock: () => now,
      roleNames: () => () => "A role with a much longer name than its id",
    });

    expect(named.change(changeTo(0, fitsUnderIds), person)).toMatchObject({
      reason: "bound-exceeded",
      bound: "blockCharacters",
    });
    expect(storeOn(journalOn(connection)).change(changeTo(0, fitsUnderIds), person)).toMatchObject({
      kind: "review-flows",
      version: 1,
    });
    connection.close();
  });

  it("measures a save with the names the host's model roles carry at that save", () => {
    const connection = openConnection();
    const journal = journalOn(connection);
    const modelRoles = new NativeHarnessRoutingStore({
      journal,
      uuid,
      actor: person.actor,
      clock: () => now,
    });
    const liveQa = {
      id: "live-qa",
      candidates: [
        {
          hostId: "00000000-0000-4000-8000-0000000000aa",
          providerInstanceId: "00000000-0000-4000-8000-000000000001",
          modelId: "model-a",
        },
      ],
    };
    const rolesWith = (role: object, expectedVersion: number) =>
      modelRoles.updateHost({
        configuration: decodeNativeHarnessRoutingConfiguration({ slots: [role], jobSlots: [] }),
        expectedVersion,
      });
    rolesWith({ ...liveQa, label: "Live QA in a real browser window" }, 0);
    const store = new ReviewFlowsStore({
      journal,
      uuid,
      clock: () => now,
      roleNames: () => modelRoleNamesFor(modelRoles.host().configuration),
    });
    const checkedLive = {
      ...oneFlow,
      flows: [
        {
          ...normal,
          steps: [...normal.steps, [{ kind: "role-check", name: "Live", modelRole: "live-qa" }]],
        },
      ],
    };
    const underItsId = reviewFlowsBlockLength(changeTo(0, checkedLive).document, (modelRole) =>
      modelRole === "live-qa" ? "live-qa" : builtInModelRoleName(modelRole),
    );
    const fitsUnderItsId = { ...checkedLive, bounds: { blockCharacters: underItsId } };

    // The block prints the role's name, which is longer than its id.
    expect(store.change(changeTo(0, fitsUnderItsId), person)).toMatchObject({
      reason: "bound-exceeded",
      bound: "blockCharacters",
    });
    // The name is read at each save: once the role reads under its id, the same save fits.
    rolesWith(liveQa, 1);
    expect(store.change(changeTo(0, fitsUnderItsId), person)).toMatchObject({
      kind: "review-flows",
      version: 1,
    });
    connection.close();
  });
});

describe("who may read and change review flows", () => {
  function routeOn(journal: Journal) {
    const windowAuthorityStore = new WindowAuthorityStore();
    windowAuthorityStore.register({ windowId, capability, now: 0 });
    return createReviewFlowsRouteHandler({
      store: storeOn(journal),
      windowAuthorityStore,
      now: () => 1,
    });
  }

  it("answers only its own path", async () => {
    const connection = openConnection();
    const route = routeOn(journalOn(connection));

    expect(await route(new Request("http://127.0.0.1/api/review-flows/commands"))).toBeUndefined();
    expect(await route(new Request("http://127.0.0.1/api/octant-instructions"))).toBeUndefined();
    connection.close();
  });

  it("lets a window on this host read and change them, journaled as the local person, and refuses a request without one", async () => {
    const connection = openConnection();
    const journal = journalOn(connection);
    const route = routeOn(journal);
    const send = (init: RequestInit, headers: Record<string, string>) =>
      route(
        new Request("http://127.0.0.1/api/review-flows", {
          ...init,
          headers: { "content-type": "application/json", ...headers },
        }),
      );
    const window = { "x-octant-window-capability": capability };

    expect((await send(put(0, oneFlow), {}))?.status).toBe(401);
    const accepted = await send(put(0, oneFlow), window);
    expect(accepted?.status).toBe(200);
    expect(await accepted?.json()).toMatchObject({ kind: "review-flows", version: 1 });
    expect(events(journal)[0]?.actor.kind).toBe("local-user");

    const read = await send({ method: "GET" }, window);
    expect(read?.status).toBe(200);
    expect(await read?.json()).toMatchObject({
      kind: "review-flows",
      document: { flows: [{ name: "Normal", default: true }] },
      version: 1,
      canChange: true,
    });
    connection.close();
  });

  it("answers a stale version with 409, a refused save with where it is wrong, and a body it cannot read with 400", async () => {
    const connection = openConnection();
    const journal = journalOn(connection);
    const route = routeOn(journal);
    const send = (init: RequestInit) =>
      route(
        new Request("http://127.0.0.1/api/review-flows", {
          ...init,
          headers: { "content-type": "application/json", "x-octant-window-capability": capability },
        }),
      );
    await send(put(0, oneFlow));

    const stale = await send(put(0, twoFlows));
    expect(stale?.status).toBe(409);
    expect(await stale?.json()).toMatchObject({ reason: "stale-version" });

    const noBuild = await send(
      put(1, { flows: [{ ...normal, steps: [normal.steps[1]] }], otherChecks: [] }),
    );
    expect(noBuild?.status).toBe(409);
    expect(await noBuild?.json()).toEqual({
      kind: "review-flows-refused",
      reason: "build-missing",
      message: "A flow needs a Build stage.",
      at: { kind: "flow", flow: 0 },
    });

    const malformed = await send({ method: "PUT", body: JSON.stringify({ document: oneFlow }) });
    expect(malformed?.status).toBe(400);
    expect(await malformed?.json()).toMatchObject({ reason: "malformed" });
    expect((await send({ method: "PUT", body: "not json" }))?.status).toBe(400);
    expect((await send({ method: "DELETE" }))?.status).toBe(405);
    expect(events(journal)).toHaveLength(1);
    connection.close();
  });

  it("lets a device the host's own person paired change them, journaled as that device", async () => {
    const connection = openConnection();
    const journal = journalOn(connection);
    const route = routeOn(journal);

    const response = await route(deviceRequest("host-person", put(0, oneFlow)));

    expect(response?.status).toBe(200);
    expect(events(journal)[0]?.actor.kind).toBe("remote-device");
    connection.close();
  });

  it("shows a device someone else paired the flows read-only and refuses its change", async () => {
    const connection = openConnection();
    const journal = journalOn(connection);
    const route = routeOn(journal);

    const read = await route(deviceRequest("hub-roster"));
    const refused = await route(deviceRequest("hub-roster", put(0, oneFlow)));

    expect(read?.status).toBe(200);
    expect(await read?.json()).toMatchObject({ kind: "review-flows", canChange: false });
    expect(refused?.status).toBe(403);
    expect(await refused?.json()).toMatchObject({ reason: "not-the-person" });
    expect(events(journal)).toHaveLength(0);
    connection.close();
  });

  it("refuses an agent grant's session even a read", async () => {
    const connection = openConnection();
    const journal = journalOn(connection);
    const route = routeOn(journal);

    const read = await route(deviceRequest("agent-grant"));
    expect(read?.status).toBe(403);
    expect(await read?.json()).toMatchObject({
      kind: "review-flows-refused",
      reason: "not-the-person",
    });
    expect((await route(deviceRequest("agent-grant", put(0, oneFlow))))?.status).toBe(403);
    expect(events(journal)).toHaveLength(0);
    connection.close();
  });
});
