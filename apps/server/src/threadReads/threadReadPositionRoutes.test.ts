import { randomUUID } from "node:crypto";
import { decodeWindowId } from "@octant/contracts";
import { DeviceId, RemoteSessionId, StableHostId } from "@octant/contracts/remote-access";
import { THREAD_READ_POSITIONS_PATH } from "@octant/contracts/thread-read-positions";
import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import { AGENT_ACCESS_ORIGIN } from "../clientPrincipal";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite } from "../persistence/sqlitePort";
import { readThreadReadPositions } from "../persistence/threadReadPositionProjection";
import { bindPrincipalRouteContext } from "../principalRouteContext";
import { WindowAuthorityStore } from "../windowAuthorityStore";
import { withReadStateForRequest } from "./readStateRows";
import { createThreadReadPositionRouteHandler } from "./threadReadPositionRoutes";
import { ThreadReadPositionService } from "./threadReadPositionService";

const NOW = "2026-12-12T12:00:00.000Z";
const nowMs = Date.parse(NOW);
const windowId = "70000000-0000-4000-8000-000000000001";
const capability = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnop0";
const THREAD = "11111111-1111-4111-8111-111111111111";
const scopeId = decodeWindowId(windowId);

const devicePrincipal = (overrides: Record<string, unknown> = {}) =>
  ({
    kind: "remote-device",
    admittedBy: "host-person",
    deviceId: Schema.decodeUnknownSync(DeviceId)(THREAD),
    hostId: Schema.decodeUnknownSync(StableHostId)(windowId),
    sessionId: Schema.decodeUnknownSync(RemoteSessionId)(windowId),
    capabilityDigest: "a".repeat(64),
    credentialGeneration: 1,
    protocolVersion: 1,
    origin: "https://device.test",
    ...overrides,
  }) as const;

function setup() {
  const connection = openSqlite(":memory:");
  applyMigrations(connection, MIGRATIONS, () => NOW);
  const { events, projections } = createPhase1RuntimeRegistries();
  const journal = new Journal({ connection, registry: events, projections, clock: () => NOW });
  const windowAuthorityStore = new WindowAuthorityStore();
  windowAuthorityStore.register({ windowId: scopeId, capability, now: nowMs });
  const service = new ThreadReadPositionService({
    journal: {
      append: (input) => journal.append(input),
      transaction: (body) => journal.transaction(body),
      headSequence: () => 500,
      aggregateVersions: (type) => journal.aggregateVersions(type),
    },
    readPositions: (mode) => readThreadReadPositions(connection, mode),
    threadExists: () => true,
    uuid: randomUUID,
    clock: () => NOW,
    setTimer: () => ({}),
    clearTimer: () => undefined,
  });
  const handler = createThreadReadPositionRouteHandler({
    service,
    windowAuthorityStore,
    now: () => nowMs,
  });
  const post = (
    body: unknown,
    options: { readonly principal?: ReturnType<typeof devicePrincipal> | undefined } = {},
  ): Promise<Response | undefined> => {
    const request = new Request(`http://127.0.0.1:3100${THREAD_READ_POSITIONS_PATH}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(options.principal === undefined ? { "x-octant-window-capability": capability } : {}),
      },
      body: JSON.stringify(body),
    });
    if (options.principal !== undefined) {
      bindPrincipalRouteContext(request, { principal: options.principal, scopeId });
    }
    return handler(request);
  };
  const lookups = { count: 0 };
  const rowsFor = (principal?: ReturnType<typeof devicePrincipal>) => {
    const request = new Request("http://127.0.0.1:3100/api/code/bootstrap");
    if (principal !== undefined) bindPrincipalRouteContext(request, { principal, scopeId });
    return withReadStateForRequest(
      request,
      [{ threadId: THREAD, lastSequence: 90 }],
      (row) => row.threadId,
      () => {
        lookups.count += 1;
        return service.positions("code");
      },
    );
  };
  return { post, rowsFor, service, connection, handler, lookups };
}

const read = {
  kind: "read-through",
  positions: [{ mode: "code", threadId: THREAD, sequence: 90 }],
};

describe("thread read position route", () => {
  it("shows a thread one window read as read on the rows a second window and a paired phone read next", async () => {
    const { post, rowsFor, connection } = setup();
    expect((await post(read))?.status).toBe(200);
    for (const principal of [
      undefined,
      devicePrincipal(),
      devicePrincipal({ accessLevel: "read-only" }),
    ]) {
      expect(rowsFor(principal)).toEqual([{ threadId: THREAD, lastSequence: 90, readThrough: 90 }]);
    }
    connection.close();
  });

  it("lets a device paired at Read only or Approve and steer move its person's read position", async () => {
    const { post, connection } = setup();
    for (const accessLevel of ["read-only", "approve-and-steer"]) {
      const response = await post(read, { principal: devicePrincipal({ accessLevel }) });
      expect(response?.status).toBe(200);
      expect(await response?.json()).toEqual({ kind: "recorded", accepted: 1 });
    }
    connection.close();
  });

  it("carries a mark unread on every row of the person's windows and devices", async () => {
    const { post, rowsFor, connection } = setup();
    await post(read);
    await post({ kind: "mark-unread", mode: "code", threadId: THREAD });
    expect(rowsFor(devicePrincipal())).toEqual([
      { threadId: THREAD, lastSequence: 90, readThrough: 90, markedUnread: true },
    ]);
    connection.close();
  });

  it("refuses a hub guest, an unproved pairing and an agent grant and gives them no read fields", async () => {
    const { post, rowsFor, service, connection, lookups } = setup();
    await post(read);
    const refused = [
      devicePrincipal({ admittedBy: "hub-roster" }),
      devicePrincipal({ admittedBy: undefined }),
      devicePrincipal({ origin: AGENT_ACCESS_ORIGIN }),
    ];
    for (const principal of refused) {
      const response = await post(read, { principal });
      expect(response?.status).toBe(403);
      expect(await response?.json()).toMatchObject({ kind: "refused", reason: "not-shared" });
      expect(rowsFor(principal)).toEqual([{ threadId: THREAD, lastSequence: 90 }]);
    }
    // Their list reads do not run the read position query at all.
    expect(lookups.count).toBe(0);
    expect(service.positions("code").get(THREAD)?.readThrough).toBe(90);
    connection.close();
  });

  it("refuses a caller without a capability, a body it cannot decode and any method but POST", async () => {
    const { post, handler, connection } = setup();
    const bare = (init: RequestInit) =>
      handler(new Request(`http://127.0.0.1:3100${THREAD_READ_POSITIONS_PATH}`, init));
    expect((await bare({ method: "POST", body: JSON.stringify(read) }))?.status).toBe(401);
    expect((await post({ kind: "read-through", positions: [] }))?.status).toBe(400);
    expect((await bare({ method: "GET" }))?.status).toBe(405);
    connection.close();
  });
});
