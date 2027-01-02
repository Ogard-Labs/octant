import {
  decodeBrowserCredentialGrant,
  decodeBrowserCredentialResult,
  decodeBrowserCredentialMetadata,
} from "@octant/contracts/browser-credential-use";
import { CommandCredentialBindings } from "./commandCredentialBindings";
import {
  decodeCommandCredentialDefinition,
  decodeCommandCredentialHostRequest,
} from "@octant/contracts/command-credentials";
import { readCommandCredentialHistory } from "./secretStoresJournal";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  decodeProviderInstance,
  decodeProviderInstanceId,
  decodeUtcTimestamp,
  decodeWindowId,
  type ProviderInstance,
} from "@octant/contracts";
import {
  CredentialStoreFailure,
  makeLinkedSecretStores,
  startCredentialBroker,
  type CredentialBroker,
  type CredentialStore,
  type LinkedSecretRead,
  type LinkedSecretStoreAdapter,
  type LinkedSecretToolState,
} from "@octant/host-runtime";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite, type SqliteConnection } from "../persistence/sqlitePort";
import { redactHostSecrets } from "../process/secretRedaction";
import {
  makeCredentialBrokerClient,
  makeMcpServerCredentialBrokerClient,
} from "../providers/credentialBrokerClient";
import { LocalPluginFolderRegistry } from "../extensions/localPluginFolderRegistry";
import { UserAddedMcpServerStore } from "../extensions/userAddedMcpServers";
import { awsCliEnvironment } from "./awsCliEnvironment";
import { makeConnectorLinkedSecrets } from "./connectorLinkedSecrets";
import { makeSecretStoreBrokerClient } from "./secretStoreBrokerClient";
import { secretStoresJournal } from "./secretStoresJournal";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";
import { createSecretStoresRouteHandler } from "./secretStoresRoutes";
import { createSecretStoresService } from "./secretStoresService";
import { bindPrincipalRouteContext } from "../principalRouteContext";
import type { WindowAuthorityStore } from "../windowAuthorityStore";

const NOW = "2026-10-31T10:00:00.000Z";
const VALUE = "linked-value-that-must-stay-out-of-the-journal-4a61";
const REFERENCE = "op://Private/Gateway key/credential";
const GATEWAY_ID = "80000000-0000-4000-8000-000000000501";
const WINDOW = decodeWindowId("33333333-3333-4333-8333-333333333333");
const instanceId = decodeProviderInstanceId(GATEWAY_ID);

const directories: string[] = [];
const brokers: CredentialBroker[] = [];
const connections: SqliteConnection[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(brokers.splice(0).map((broker) => broker.close()));
  for (const connection of connections.splice(0)) connection.close();
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function gateway(authentication: "bearer" | "none" = "bearer"): ProviderInstance {
  return decodeProviderInstance({
    id: GATEWAY_ID,
    displayName: "Private gateway",
    driverKind: "openai-compatible",
    configuration: {
      kind: "openai-compatible-http",
      baseUrl: "https://gateway.example/v1/",
      authentication,
      protocol: "auto",
      manualModelIds: ["model-a"],
    },
    enabled: true,
    environmentPolicy: "inherit-host",
    version: 1,
    createdAt: NOW,
    updatedAt: NOW,
  });
}

function memoryStore(): CredentialStore & { readonly entries: Map<string, string> } {
  const entries = new Map<string, string>();
  return {
    entries,
    set: async (id, value) => void entries.set(id, value),
    has: async (id) => entries.has(id),
    resolve: async (id) => {
      const value = entries.get(id);
      if (value === undefined) throw new CredentialStoreFailure("missing");
      return value;
    },
    delete: async (id) => void entries.delete(id),
  };
}

/** A secret store tool the test controls: its lock, its items, and its calls. */
function fakeTool() {
  const state = {
    tool: "ready" as LinkedSecretToolState,
    items: new Map<string, string>(),
    /** Runs while the broker reads an item, to change the world mid-check. */
    onRead: undefined as (() => void) | undefined,
  };
  const adapter: LinkedSecretStoreAdapter = {
    kind: "onepassword",
    label: "1Password",
    isValidReference: (reference) => reference.startsWith("op://"),
    probe: async () => state.tool,
    read: async (reference): Promise<LinkedSecretRead> => {
      state.onRead?.();
      if (state.tool === "locked") return { status: "locked" };
      const value = state.items.get(reference);
      return value === undefined ? { status: "missing" } : { status: "read", value };
    },
  };
  return { state, adapter };
}

async function host(
  options: { readonly journalFails?: boolean; readonly noBroker?: boolean } = {},
) {
  const tool = fakeTool();
  tool.state.items.set(REFERENCE, VALUE);
  tool.state.items.set(AWS_KEY_ID_REFERENCE, AWS_LONG_LIVED_KEY_ID);
  tool.state.items.set(AWS_SECRET_REFERENCE, AWS_LONG_LIVED_SECRET);
  const store = memoryStore();
  const directory = mkdtempSync(join(tmpdir(), "octant-secret-stores-"));
  directories.push(directory);
  const broker = await startCredentialBroker(
    store,
    undefined,
    { fetch: fakeSts },
    undefined,
    undefined,
    undefined,
    memoryStore(),
    undefined,
    undefined,
    makeLinkedSecretStores({
      statePath: join(directory, "linked.json"),
      adapters: [tool.adapter],
    }),
  );
  brokers.push(broker);

  const connection = openSqlite(join(directory, "events.sqlite3"));
  connections.push(connection);
  applyMigrations(connection, MIGRATIONS, () => NOW);
  const runtime = createPhase1RuntimeRegistries();
  const journal = new Journal({
    connection,
    registry: runtime.events,
    projections: runtime.projections,
    clock: () => NOW,
  });
  const real = secretStoresJournal({
    journal,
    connection,
    uuid: () => crypto.randomUUID(),
    now: () => NOW,
  });
  const failing = {
    journalFails: options.journalFails ?? false,
    /** Runs when the journal refuses, before it throws. */
    onRefuse: undefined as (() => void) | undefined,
  };
  const reprobes: string[] = [];
  const instances = [
    gateway(),
    decodeProviderInstance({ ...gateway("none"), id: "80000000-0000-4000-8000-000000000502" }),
  ];
  const service = createSecretStoresService({
    broker:
      options.noBroker === true
        ? undefined
        : makeSecretStoreBrokerClient({ url: broker.url, token: broker.token }),
    journal: {
      record: (record) => {
        if (failing.journalFails) {
          failing.onRefuse?.();
          throw new Error("journal down");
        }
        real.record(record);
      },
    },
    readProviderInstances: () => instances,
    reprobe: async (_window, instance) => void reprobes.push(String(instance.id)),
  });
  const resolveKey = () =>
    makeCredentialBrokerClient({ url: broker.url, token: broker.token }).resolve(GATEWAY_ID);
  const journalText = () =>
    JSON.stringify(
      connection.prepare("SELECT payload_json FROM event_journal").all() as ReadonlyArray<unknown>,
    );
  const journalActors = () =>
    connection
      .prepare(
        "SELECT actor_kind, actor_id FROM event_journal WHERE event_name = 'secret-store.recorded@1' ORDER BY global_sequence",
      )
      .all() as ReadonlyArray<{ actor_kind: string; actor_id: string }>;
  const journalNames = () =>
    (
      connection
        .prepare(
          "SELECT payload_json FROM event_journal WHERE event_name = 'secret-store.recorded@1'",
        )
        .all() as ReadonlyArray<{ payload_json: string }>
    ).map((row) => (JSON.parse(row.payload_json) as { name: string }).name);
  const connectorServers = () => {
    const registry = new LocalPluginFolderRegistry({ sourceKind: "user-added" });
    const clientOptions = { url: broker.url, token: broker.token };
    const servers = new UserAddedMcpServerStore({
      directory: join(directory, "user-added"),
      registry,
      secrets: makeMcpServerCredentialBrokerClient(clientOptions),
      linkedSecrets: makeConnectorLinkedSecrets({
        broker: makeSecretStoreBrokerClient(clientOptions),
        journal: {
          record: (record) => {
            if (failing.journalFails) throw new Error("journal down");
            real.record(record);
          },
        },
      }),
    });
    return { servers, registry };
  };
  return {
    tool,
    journal,
    commandJournal: real,
    directory,
    instances,
    store,
    broker,
    service,
    failing,
    resolveKey,
    journalText,
    journalNames,
    journalActors,
    reprobes,
    connectorServers,
    records: real,
  };
}

const AWS_KEY_ID_REFERENCE = "op://Private/AWS/access key id";
const AWS_SECRET_REFERENCE = "op://Private/AWS/secret access key";
const AWS_LONG_LIVED_KEY_ID = "AKIAFIXTURE0000LONG";
const AWS_LONG_LIVED_SECRET = "fixtureLongLivedSecret/0123456789abcdefghij";
const AWS_SESSION_SECRET = "fixtureSessionSecret/abcdefghij0123456789";
const AWS_SESSION_TOKEN = "FwoGZXIvYXdzEFixtureSessionToken0123456789";
const awsPointer = {
  store: "onepassword",
  accessKeyIdReference: AWS_KEY_ID_REFERENCE,
  secretAccessKeyReference: AWS_SECRET_REFERENCE,
} as const;

/** AWS STS as the broker meets it: a one-hour session for any signed request. */
const fakeSts = Object.assign(
  async (): Promise<Response> =>
    new Response(
      `<GetSessionTokenResponse><GetSessionTokenResult><Credentials>
      <AccessKeyId>ASIAFIXTURE00SESSION</AccessKeyId>
      <SecretAccessKey>${AWS_SESSION_SECRET}</SecretAccessKey>
      <SessionToken>${AWS_SESSION_TOKEN}</SessionToken>
      <Expiration>${new Date(Date.now() + 3_600_000).toISOString()}</Expiration>
    </Credentials></GetSessionTokenResult></GetSessionTokenResponse>`,
    ),
  { preconnect: fetch.preconnect },
);

describe("the AWS command line through a linked store", () => {
  it("journals Browser permission references and refuses secret values during decoding", async () => {
    const h = await host();
    const grant = decodeBrowserCredentialGrant({
      kind: "browser-credential-grant",
      grantId: "00000000-0000-4000-8000-000000000010",
      hostSessionId: "00000000-0000-4000-8000-000000000011",
      metadata: {
        item: {
          store: "onepassword",
          accountId: "a".repeat(26),
          vaultId: "v".repeat(26),
          itemId: "i".repeat(26),
        },
        title: "Fixture login",
        version: 1,
        websiteOrigins: ["https://login.example"],
        storeRevision: "fixture-link",
      },
      target: {
        contextId: "00000000-0000-4000-8000-000000000012",
        threadId: "00000000-0000-4000-8000-000000000013",
        mode: "code",
        projectId: "00000000-0000-4000-8000-000000000014",
        profile: { kind: "private" },
        topOrigin: "https://login.example",
        frame: { kind: "top", origin: "https://login.example" },
      },
      scope: {
        kind: "task",
        projectId: "00000000-0000-4000-8000-000000000014",
        threadId: "00000000-0000-4000-8000-000000000013",
        contextId: "00000000-0000-4000-8000-000000000012",
      },
      createdAt: "2026-11-03T10:00:00.000Z",
      expiresAt: "2026-11-03T18:00:00.000Z",
    });
    h.records.record({ name: "browser-credential.granted", grant, windowId: WINDOW });
    h.records.record({
      name: "browser-credential.revoked",
      grantId: grant.grantId,
      reason: "changed",
    });
    const outcome = decodeBrowserCredentialResult({
      kind: "browser-credential-fill-outcome",
      planId: "00000000-0000-4000-8000-000000000015",
      status: "filled",
      effect: "completed",
      message: "Fields filled; sign-in not confirmed.",
    });
    if (outcome.kind !== "browser-credential-fill-outcome")
      throw new Error("Expected effect receipt");
    const recorded = {
      name: "browser-credential.fill-recorded" as const,
      grantId: grant.grantId,
      planId: outcome.planId,
      windowId: WINDOW,
      status: outcome.status,
      effect: outcome.effect,
    };
    h.records.record(recorded);
    // A device's grant is the same record, naming the device as its actor.
    const deviceId = "90000000-0000-4000-8000-000000000001";
    h.records.record(
      { name: "browser-credential.granted", grant, windowId: decodeWindowId(deviceId) },
      { kind: "remote-device", actorId: deviceId as never, deviceId: deviceId as never },
    );
    expect(h.journalNames()).toEqual([
      "browser-credential.granted",
      "browser-credential.revoked",
      "browser-credential.fill-recorded",
      "browser-credential.granted",
    ]);
    expect(h.journalActors()).toEqual([
      { actor_kind: "local-user", actor_id: OCTANT_LOCAL_ACTOR_ID },
      { actor_kind: "local-user", actor_id: OCTANT_LOCAL_ACTOR_ID },
      { actor_kind: "local-user", actor_id: OCTANT_LOCAL_ACTOR_ID },
      { actor_kind: "remote-device", actor_id: deviceId },
    ]);
    expect(h.journalText()).toContain(grant.metadata.item.accountId);

    const registry = createPhase1RuntimeRegistries().events;
    expect(registry.decodePersisted("secret-store.recorded@1", 1, recorded)).toEqual(recorded);
    expect(() =>
      registry.decodePersisted("secret-store.recorded@1", 1, {
        ...recorded,
        password: "fixture-secret",
      }),
    ).toThrow();
    expect(
      registry.decodePersisted("secret-store.recorded@1", 1, {
        name: "browser-credential.granted",
        grant,
        windowId: WINDOW,
      }),
    ).toMatchObject({
      name: "browser-credential.granted",
      grant: { kind: "browser-credential-grant" },
    });
    expect(() =>
      registry.decodePersisted("secret-store.recorded@1", 1, {
        name: "browser-credential.granted",
        grant: { ...grant, password: "fixture-secret" },
        windowId: WINDOW,
      }),
    ).toThrow();
  });

  it("bounds selected-item broker metadata and refuses mismatched or secret-bearing answers", async () => {
    const item = {
      store: "onepassword" as const,
      accountId: "a".repeat(26),
      vaultId: "v".repeat(26),
      itemId: "i".repeat(26),
    };
    const metadata = decodeBrowserCredentialMetadata({
      item,
      title: "Fixture",
      version: 1,
      websiteOrigins: ["https://login.example"],
      storeRevision: "link",
    });
    const answer = { status: "described", ...metadata };
    for (const response of [
      Response.json({ ...answer, item: { ...item, accountId: "b".repeat(26) } }),
      Response.json({ ...answer, password: "fixture" }),
      Response.json({ ...answer, title: "x".repeat(33 * 1024) }),
    ]) {
      const client = makeSecretStoreBrokerClient({
        url: "http://127.0.0.1:12345",
        token: "fixture",
        fetch: async () => response,
      });
      expect((await client.browserMetadata?.(metadata.item))?.status).not.toBe("described");
    }
  });

  it("points at two items, journals both halves as one change, and gives a command only a session", async () => {
    const h = await host();
    await h.service.linkStore(WINDOW, "onepassword");

    expect(await h.service.pointAwsCliKey(WINDOW, awsPointer)).toEqual({
      kind: "secret-stores-aws-cli-key",
      reference: awsPointer,
    });
    expect(await h.service.readAwsCliKey()).toEqual({
      kind: "secret-stores-aws-cli-key",
      reference: awsPointer,
    });
    expect(h.journalNames()).toEqual([
      "secret-store.linked",
      "credential-reference.set",
      "credential-reference.set",
    ]);
    expect(h.journalText()).toContain(AWS_SECRET_REFERENCE);

    const environment = await awsCliEnvironment(
      makeSecretStoreBrokerClient({ url: h.broker.url, token: h.broker.token }),
    );
    expect(environment).toMatchObject({
      AWS_ACCESS_KEY_ID: "ASIAFIXTURE00SESSION",
      AWS_SECRET_ACCESS_KEY: AWS_SESSION_SECRET,
      AWS_SESSION_TOKEN: AWS_SESSION_TOKEN,
    });
    expect(JSON.stringify(environment)).not.toContain(AWS_LONG_LIVED_SECRET);
    expect(h.journalText()).not.toContain(AWS_LONG_LIVED_SECRET);
    // A command that prints the session has it redacted wherever its output is kept.
    expect(redactHostSecrets(`secret=${AWS_SESSION_SECRET}`)).not.toContain(AWS_SESSION_SECRET);
  });

  it("refuses an item that does not resolve, and gives a command nothing without a pointer", async () => {
    const h = await host();
    await h.service.linkStore(WINDOW, "onepassword");
    const client = makeSecretStoreBrokerClient({ url: h.broker.url, token: h.broker.token });

    expect(
      await h.service.pointAwsCliKey(WINDOW, {
        ...awsPointer,
        secretAccessKeyReference: "op://Private/AWS/gone",
      }),
    ).toMatchObject({ kind: "secret-stores-refused", reason: "item-missing" });
    await expect(awsCliEnvironment(client)).resolves.toEqual({});
    await expect(awsCliEnvironment(undefined)).resolves.toEqual({});
    // A broker that never answers does not hold the command.
    await expect(
      awsCliEnvironment({ awsCliSession: () => new Promise(() => {}) }, 10),
    ).resolves.toEqual({});
  });

  it("undoes a pointer the journal refused, and journals a clear with both items", async () => {
    const h = await host();
    await h.service.linkStore(WINDOW, "onepassword");

    h.failing.journalFails = true;
    expect(await h.service.pointAwsCliKey(WINDOW, awsPointer)).toMatchObject({
      reason: "journal-unavailable",
    });
    expect(await h.service.readAwsCliKey()).toEqual({
      kind: "secret-stores-aws-cli-key",
      reference: null,
    });

    h.failing.journalFails = false;
    await h.service.pointAwsCliKey(WINDOW, awsPointer);
    expect(await h.service.clearAwsCliKey(WINDOW)).toEqual({
      kind: "secret-stores-aws-cli-key",
      reference: null,
    });
    expect(h.journalNames().slice(-2)).toEqual([
      "credential-reference.cleared",
      "credential-reference.cleared",
    ]);
  });
});

describe("linked secret stores through the host", () => {
  it("links a store, points a provider key at an item, and gives the provider the value at use", async () => {
    const h = await host();
    expect((await h.service.linkStore(WINDOW, "onepassword")).kind).toBe("secret-stores-view");
    const pointed = await h.service.pointProviderKey(WINDOW, {
      instanceId,
      store: "onepassword",
      reference: REFERENCE,
    });
    expect(pointed).toEqual({
      kind: "secret-stores-provider-reference",
      instanceId,
      reference: { store: "onepassword", reference: REFERENCE },
    });

    // The provider's existing path asks the broker, which fetches the value now.
    await expect(h.resolveKey()).resolves.toBe(VALUE);
    expect(h.reprobes).toEqual([GATEWAY_ID]);
    expect([...h.store.entries.values()].join("\n")).not.toContain(VALUE);
    expect(h.journalNames()).toEqual(["secret-store.linked", "credential-reference.set"]);
    expect(h.journalText()).toContain(REFERENCE);
    expect(h.journalText()).not.toContain(VALUE);
  });

  it("reports a locked store plainly, and the provider's key read fails closed with the same words", async () => {
    const h = await host();
    await h.service.linkStore(WINDOW, "onepassword");
    await h.service.pointProviderKey(WINDOW, {
      instanceId,
      store: "onepassword",
      reference: REFERENCE,
    });

    h.tool.state.tool = "locked";
    await expect(h.resolveKey()).rejects.toMatchObject({
      category: "unavailable",
      message: expect.stringContaining("locked"),
    });
    expect(await h.service.checkReference("onepassword", REFERENCE)).toEqual({
      kind: "secret-stores-checked",
      store: "onepassword",
      outcome: "locked",
    });
    const refused = await h.service.pointProviderKey(WINDOW, {
      instanceId,
      store: "onepassword",
      reference: REFERENCE,
    });
    expect(refused).toMatchObject({ kind: "secret-stores-refused", reason: "store-locked" });
    expect(await h.service.linkStore(WINDOW, "onepassword")).toMatchObject({
      reason: "store-locked",
    });
  });

  it("reports a missing item and refuses to point at it", async () => {
    const h = await host();
    await h.service.linkStore(WINDOW, "onepassword");
    const refused = await h.service.pointProviderKey(WINDOW, {
      instanceId,
      store: "onepassword",
      reference: "op://Private/Absent/credential",
    });
    expect(refused).toMatchObject({ reason: "item-missing" });
    expect(h.store.entries.size).toBe(0);

    await h.service.pointProviderKey(WINDOW, {
      instanceId,
      store: "onepassword",
      reference: REFERENCE,
    });
    h.tool.state.items.delete(REFERENCE);
    await expect(h.resolveKey()).rejects.toMatchObject({
      category: "unauthenticated",
      message: expect.stringContaining("not found"),
    });
  });

  it("fails closed after the store is unlinked and journals the unlink", async () => {
    const h = await host();
    await h.service.linkStore(WINDOW, "onepassword");
    await h.service.pointProviderKey(WINDOW, {
      instanceId,
      store: "onepassword",
      reference: REFERENCE,
    });
    await h.service.unlinkStore(WINDOW, "onepassword");
    await expect(h.resolveKey()).rejects.toMatchObject({
      message: expect.stringContaining("no longer linked"),
    });
    expect(h.journalNames().at(-1)).toBe("secret-store.unlinked");
  });

  it("journals clearing a reference with what it pointed at, and nothing else", async () => {
    const h = await host();
    await h.service.linkStore(WINDOW, "onepassword");
    await h.service.pointProviderKey(WINDOW, {
      instanceId,
      store: "onepassword",
      reference: REFERENCE,
    });
    expect(await h.service.clearProviderKeyReference(WINDOW, instanceId)).toEqual({
      kind: "secret-stores-provider-reference",
      instanceId,
      reference: null,
    });
    expect(h.store.entries.size).toBe(0);
    expect(h.journalNames().at(-1)).toBe("credential-reference.cleared");
    expect(h.journalText()).not.toContain(VALUE);
    // Clearing again changes and records nothing.
    const before = h.journalNames().length;
    await h.service.clearProviderKeyReference(WINDOW, instanceId);
    expect(h.journalNames()).toHaveLength(before);
  });

  it("marks a replaced reference, and undoes a change the journal refused", async () => {
    const h = await host();
    await h.service.linkStore(WINDOW, "onepassword");
    await h.service.pointProviderKey(WINDOW, {
      instanceId,
      store: "onepassword",
      reference: REFERENCE,
    });
    h.tool.state.items.set("op://Private/Second/credential", "second");
    h.failing.journalFails = true;
    const refused = await h.service.pointProviderKey(WINDOW, {
      instanceId,
      store: "onepassword",
      reference: "op://Private/Second/credential",
    });
    expect(refused).toMatchObject({ reason: "journal-unavailable" });
    await expect(h.resolveKey()).resolves.toBe(VALUE);

    h.failing.journalFails = false;
    await h.service.pointProviderKey(WINDOW, {
      instanceId,
      store: "onepassword",
      reference: "op://Private/Second/credential",
    });
    expect(h.journalText()).toContain('\\"replaced\\":true');

    // A first link the journal refuses leaves nothing linked.
    const second = await host({ journalFails: true });
    expect(await second.service.linkStore(WINDOW, "onepassword")).toMatchObject({
      reason: "journal-unavailable",
    });
    expect((await second.service.view()).kind).toBe("secret-stores-view");
    expect(await second.service.view()).toMatchObject({ stores: [{ linked: false }] });
  });

  it("deletes the pointer and refuses when the provider is removed or reconfigured while the item is checked", async () => {
    const h = await host();
    await h.service.linkStore(WINDOW, "onepassword");

    // Reconfigured meanwhile: the old endpoint's key must not reach the new one.
    h.tool.state.onRead = () => {
      h.instances[0] = decodeProviderInstance({ ...gateway(), version: 2 });
    };
    const changed = await h.service.pointProviderKey(WINDOW, {
      instanceId,
      store: "onepassword",
      reference: REFERENCE,
    });
    expect(changed).toMatchObject({ kind: "secret-stores-refused", reason: "provider-changed" });
    expect(h.store.entries.has(GATEWAY_ID)).toBe(false);
    expect(h.journalNames()).toEqual(["secret-store.linked"]);

    // Removed meanwhile: a delayed write must not recreate the credential.
    h.instances[0] = gateway();
    h.tool.state.onRead = () => {
      h.instances.splice(0, 1);
    };
    const removed = await h.service.pointProviderKey(WINDOW, {
      instanceId,
      store: "onepassword",
      reference: REFERENCE,
    });
    expect(removed).toMatchObject({ kind: "secret-stores-refused" });
    expect(h.store.entries.has(GATEWAY_ID)).toBe(false);
    expect(h.reprobes).toEqual([]);
  });

  it("fails closed when the journal refuses and the earlier item can no longer be read to restore it", async () => {
    const h = await host();
    await h.service.linkStore(WINDOW, "onepassword");
    await h.service.pointProviderKey(WINDOW, {
      instanceId,
      store: "onepassword",
      reference: REFERENCE,
    });
    h.tool.state.items.set("op://Private/Second/credential", "second");
    h.failing.journalFails = true;
    // By the time the journal refuses, the earlier item is gone and the store is locked.
    h.failing.onRefuse = () => {
      h.tool.state.items.delete(REFERENCE);
      h.tool.state.tool = "locked";
    };
    const refused = await h.service.pointProviderKey(WINDOW, {
      instanceId,
      store: "onepassword",
      reference: "op://Private/Second/credential",
    });
    expect(refused).toMatchObject({ kind: "secret-stores-refused", reason: "journal-unavailable" });
    // The earlier pointer is put back without reading its item, so the new,
    // unjournaled one is not left active.
    expect(h.store.entries.get(GATEWAY_ID)).toContain(REFERENCE);
    expect(h.store.entries.get(GATEWAY_ID)).not.toContain("Second");
  });

  it("clears the pointer and says so when the earlier one cannot be restored either", async () => {
    const h = await host();
    await h.service.linkStore(WINDOW, "onepassword");
    await h.service.pointProviderKey(WINDOW, {
      instanceId,
      store: "onepassword",
      reference: REFERENCE,
    });
    h.tool.state.items.set("op://Private/Second/credential", "second");
    h.failing.journalFails = true;
    // The store is unlinked as the journal refuses, so putting the earlier pointer back is refused.
    h.failing.onRefuse = () => writeFileSync(join(h.directory, "linked.json"), '{"stores":{}}');
    const refused = await h.service.pointProviderKey(WINDOW, {
      instanceId,
      store: "onepassword",
      reference: "op://Private/Second/credential",
    });
    expect(refused).toMatchObject({ kind: "secret-stores-refused", reason: "journal-unavailable" });
    expect(refused).toMatchObject({ message: expect.stringContaining("removed") });
    expect(h.store.entries.has(GATEWAY_ID)).toBe(false);
  });

  it("never replaces a key the person stored, and refuses a provider without a stored key", async () => {
    const h = await host();
    await h.service.linkStore(WINDOW, "onepassword");
    h.store.entries.set(GATEWAY_ID, "sk-pasted-by-person");
    expect(
      await h.service.pointProviderKey(WINDOW, {
        instanceId,
        store: "onepassword",
        reference: REFERENCE,
      }),
    ).toMatchObject({ reason: "key-already-stored" });
    expect(h.store.entries.get(GATEWAY_ID)).toBe("sk-pasted-by-person");

    expect(
      await h.service.pointProviderKey(WINDOW, {
        instanceId: decodeProviderInstanceId("80000000-0000-4000-8000-000000000502"),
        store: "onepassword",
        reference: REFERENCE,
      }),
    ).toMatchObject({ reason: "no-stored-key-authentication" });
    expect(
      await h.service.pointProviderKey(WINDOW, {
        instanceId: decodeProviderInstanceId("80000000-0000-4000-8000-000000000999"),
        store: "onepassword",
        reference: REFERENCE,
      }),
    ).toMatchObject({ reason: "unknown-provider" });
  });

  it("says plainly that a host with no credential broker cannot link a store", async () => {
    const h = await host({ noBroker: true });
    expect(await h.service.view()).toEqual({
      kind: "secret-stores-view",
      brokerAvailable: false,
      stores: [],
    });
    expect(await h.service.linkStore(WINDOW, "onepassword")).toMatchObject({
      reason: "broker-unavailable",
    });
  });

  it("keeps the value out of every answer, journal row, and log line across the whole flow", async () => {
    const h = await host();
    const logged: string[] = [];
    for (const method of ["log", "info", "warn", "error", "debug"] as const) {
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
        logged.push(args.map(String).join(" "));
      });
    }
    const answers: unknown[] = [
      await h.service.view(),
      await h.service.linkStore(WINDOW, "onepassword"),
      await h.service.checkReference("onepassword", REFERENCE),
      await h.service.pointProviderKey(WINDOW, {
        instanceId,
        store: "onepassword",
        reference: REFERENCE,
      }),
      await h.service.readProviderKeyReference(instanceId),
    ];
    h.tool.state.tool = "locked";
    await h.resolveKey().catch((error: unknown) => answers.push(error));
    h.tool.state.tool = "ready";
    answers.push(await h.service.clearProviderKeyReference(WINDOW, instanceId));
    answers.push(await h.service.unlinkStore(WINDOW, "onepassword"));

    expect(JSON.stringify(answers)).not.toContain(VALUE);
    expect(logged.join("\n")).not.toContain(VALUE);
    expect(h.journalText()).not.toContain(VALUE);
  });
});

describe("an MCP server's secret that comes from a linked store", () => {
  const request = (linked: { store: "onepassword"; reference: string }) => ({
    name: "Docs search",
    server: {
      type: "stdio" as const,
      command: "npx",
      args: ["docs-search-mcp"],
      env: [{ name: "DOCS_TOKEN", value: "", secret: true, linked }],
    },
  });

  it("keeps only a pointer, fetches the value at launch, and journals the reference", async () => {
    const h = await host();
    await h.service.linkStore(WINDOW, "onepassword");
    const { servers, registry } = h.connectorServers();
    const { source } = await servers.add(request({ store: "onepassword", reference: REFERENCE }));

    // The package on disk names its secret by id and holds no value.
    const folder = registry.get(source.sourceRef)?.absolutePath ?? "";
    const mcpJson = await readFile(join(folder, "mcp.json"), "utf8");
    expect(mcpJson).not.toContain(VALUE);
    const reference = /\$\{OCTANT_SECRET:[0-9a-f-]{36}\}/.exec(mcpJson)?.[0] ?? "";
    expect(reference).not.toBe("");
    // Launching asks the broker, which follows the pointer to the item.
    const launch = await servers.resolveLaunchSecrets({
      transport: "stdio",
      command: "npx",
      args: [],
      env: { DOCS_TOKEN: reference },
    } as never);
    expect(launch).toMatchObject({ env: { DOCS_TOKEN: VALUE } });
    expect(h.journalNames()).toContain("credential-reference.set");
    expect(h.journalText()).toContain("connector-secret");
    expect(h.journalText()).not.toContain(VALUE);

    await servers.remove(source.sourceRef);
    expect(h.journalNames().at(-1)).toBe("credential-reference.cleared");
  });

  it("refuses to add the server when the store is locked or the item is missing, keeping nothing", async () => {
    const h = await host();
    await h.service.linkStore(WINDOW, "onepassword");
    const { servers } = h.connectorServers();
    await expect(
      servers.add(request({ store: "onepassword", reference: "op://Private/Absent/credential" })),
    ).rejects.toThrow("No item with that reference was found in the password manager.");
    h.tool.state.tool = "locked";
    await expect(
      servers.add(request({ store: "onepassword", reference: REFERENCE })),
    ).rejects.toThrow("The password manager is locked. Unlock it, then try again.");
    expect(h.journalNames()).toEqual(["secret-store.linked"]);
  });
});

describe("secret store routes", () => {
  function route() {
    const service = {
      managedOnePasswordStatus: vi.fn(async () => ({
        kind: "managed-onepassword-status" as const,
        status: {
          available: true,
          configured: false,
          bindings: [],
          availableOperations: [],
        },
      })),
      executeManagedOnePassword: vi.fn(async () => ({
        kind: "managed-onepassword-removed" as const,
      })),
      view: vi.fn(async () => ({
        kind: "secret-stores-view" as const,
        brokerAvailable: true,
        stores: [],
      })),
      linkStore: vi.fn(),
      unlinkStore: vi.fn(),
      checkReference: vi.fn(),
      pointProviderKey: vi.fn(),
      clearProviderKeyReference: vi.fn(),
      readProviderKeyReference: vi.fn(),
      pointGoogleCliAccount: vi.fn(),
      clearGoogleCliAccount: vi.fn(),
      readGoogleCliAccount: vi.fn(),
      pointAwsCliKey: vi.fn(),
      clearAwsCliKey: vi.fn(),
      readAwsCliKey: vi.fn(),
    };
    const handler = createSecretStoresRouteHandler({
      service,
      windowAuthorityStore: {
        authenticateAuthority: vi.fn(() => ({ windowId: WINDOW })),
      } as unknown as WindowAuthorityStore,
    });
    return { service, handler };
  }
  const post = (body: unknown, host = "127.0.0.1:13773") =>
    new Request(`http://${host}/api/secret-stores/commands`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-octant-window-capability": "capability" },
      body: JSON.stringify(body),
    });
  const asLocalWindow = (request: Request): Request => {
    bindPrincipalRouteContext(request, {
      principal: { kind: "local-window", windowId: WINDOW, capabilityGeneration: 1 },
      scopeId: WINDOW,
    });
    return request;
  };

  it("serves a local window and refuses a paired device, a non-loopback host, and an unknown command", async () => {
    const { handler, service } = route();
    const ok = await handler(
      asLocalWindow(
        new Request("http://127.0.0.1:13773/api/secret-stores/settings", {
          headers: { "x-octant-window-capability": "capability" },
        }),
      ),
    );
    expect(ok?.status).toBe(200);
    expect(service.view).toHaveBeenCalledOnce();

    const device = post({ kind: "unlink-store", store: "onepassword" });
    bindPrincipalRouteContext(device, {
      principal: {
        kind: "remote-device",
        deviceId: "device" as never,
        sessionId: "session" as never,
        hostId: "host" as never,
      } as never,
      scopeId: WINDOW,
    });
    expect((await handler(device))?.status).toBe(403);
    expect(service.unlinkStore).not.toHaveBeenCalled();

    expect(
      (
        await handler(
          asLocalWindow(post({ kind: "unlink-store", store: "onepassword" }, "192.168.1.5:13773")),
        )
      )?.status,
    ).toBe(400);
    const malformed = await handler(
      asLocalWindow(post({ kind: "reveal-value", store: "onepassword" })),
    );
    expect(await malformed?.json()).toMatchObject({
      kind: "secret-stores-refused",
      reason: "malformed",
    });
    const extra = await handler(
      asLocalWindow(
        post({ kind: "check-reference", store: "onepassword", reference: REFERENCE, value: "x" }),
      ),
    );
    expect(await extra?.json()).toMatchObject({ reason: "malformed" });
  });

  it("does not answer a path that is not its own", async () => {
    const { handler } = route();
    expect(await handler(new Request("http://127.0.0.1:13773/api/replica-store/commands"))).toBe(
      undefined,
    );
  });

  it("keeps /api/secret-stores/managed-onepassword host-local with no-store and refuses remote devices and malformed commands", async () => {
    const { handler, service } = route();
    const getStatus = await handler(
      asLocalWindow(
        new Request("http://127.0.0.1:13773/api/secret-stores/managed-onepassword", {
          headers: { "x-octant-window-capability": "capability" },
        }),
      ),
    );
    expect(getStatus?.status).toBe(200);
    expect(getStatus?.headers.get("cache-control")).toBe("no-store");
    expect(service.managedOnePasswordStatus).toHaveBeenCalledOnce();

    const remotePost = new Request("http://127.0.0.1:13773/api/secret-stores/managed-onepassword", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind: "remove" }),
    });
    bindPrincipalRouteContext(remotePost, {
      principal: {
        kind: "remote-device",
        deviceId: "device" as never,
        sessionId: "session" as never,
        hostId: "host" as never,
      } as never,
      scopeId: WINDOW,
    });
    expect((await handler(remotePost))?.status).toBe(403);
    expect(service.executeManagedOnePassword).not.toHaveBeenCalled();

    const malformed = await handler(
      asLocalWindow(
        new Request("http://127.0.0.1:13773/api/secret-stores/managed-onepassword", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-octant-window-capability": "capability",
          },
          body: JSON.stringify({ kind: "reveal-token" }),
        }),
      ),
    );
    expect(await malformed?.json()).toMatchObject({
      kind: "managed-onepassword-refused",
      reason: "malformed",
    });

    const validRemove = await handler(
      asLocalWindow(
        new Request("http://127.0.0.1:13773/api/secret-stores/managed-onepassword", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-octant-window-capability": "capability",
          },
          body: JSON.stringify({ kind: "remove" }),
        }),
      ),
    );
    expect(validRemove?.status).toBe(200);
    expect(service.executeManagedOnePassword).toHaveBeenCalledWith(WINDOW, { kind: "remove" });
  });
});

describe("managed 1Password service journaling and callbacks", () => {
  it("journals redacted configure, binding, and remove records without leaking tokens or vault paths", async () => {
    const h = await host();
    const nowTs = decodeUtcTimestamp(NOW);
    const accountId = "11111111-1111-4111-8111-111111111111";
    const bindingId = "22222222-2222-4222-8222-222222222222";
    const changes: Array<{ readonly accountChanged: boolean }> = [];
    const fakeToken = "ops_secret_token_never_journaled_9911";
    const managedService = createSecretStoresService({
      broker: {
        ...makeSecretStoreBrokerClient({ url: h.broker.url, token: h.broker.token }),
        managedOnePasswordStatus: async () => ({
          status: "ok",
          configured: true,
          account: {
            accountId,
            displayName: "Dedicated vault",
            vaultId: "v".repeat(26),
            vaultTitle: "Octant Read-Only",
            signInHost: "my.1password.com",
            activeItemCount: 2,
            configuredAt: nowTs,
            revision: "rev-1",
            ownerConfirmedReadOnlyScope: true,
          },
          bindings: [],
        }),
        managedOnePasswordConfigure: async () => ({
          status: "configured",
          account: {
            accountId,
            displayName: "Dedicated vault",
            vaultId: "v".repeat(26),
            vaultTitle: "Octant Read-Only",
            signInHost: "my.1password.com",
            activeItemCount: 2,
            configuredAt: nowTs,
            revision: "rev-1",
            ownerConfirmedReadOnlyScope: true,
          },
        }),
        managedOnePasswordSaveBinding: async () => ({
          status: "saved",
          replaced: false,
          binding: {
            bindingId,
            accountId,
            displayName: "Work Linear",
            allowedOperationIds: ["linear-account-check"],
            revision: "brev-1",
            updatedAt: nowTs,
          },
        }),
        managedOnePasswordRemoveBinding: async () => ({ status: "removed" }),
        managedOnePasswordRemove: async () => ({ status: "removed", accountId }),
      },
      journal: h.records,
      readProviderInstances: () => [],
      availableCredentialOperations: () => [
        {
          id: "linear-account-check",
          label: "Linear API token",
          reason: "Check that this token can access your Linear account.",
          consumer: "Linear",
          readOnly: true,
        },
      ],
      onManagedOnePasswordChange: (change) => changes.push(change),
    });

    const configured = await managedService.executeManagedOnePassword(WINDOW, {
      kind: "configure",
      displayName: "Dedicated vault",
      token: fakeToken,
      ownerConfirmedReadOnlyScope: true,
    });
    expect(configured).toMatchObject({ kind: "managed-onepassword-configured" });

    const saved = await managedService.executeManagedOnePassword(WINDOW, {
      kind: "save-binding",
      displayName: "Work Linear",
      itemId: "i".repeat(26),
      fieldId: "credential",
      allowedOperationIds: ["linear-account-check"],
    });
    expect(saved).toMatchObject({ kind: "managed-onepassword-binding-saved" });

    const removedBinding = await managedService.executeManagedOnePassword(WINDOW, {
      kind: "remove-binding",
      bindingId,
    });
    expect(removedBinding).toEqual({ kind: "managed-onepassword-binding-removed" });

    const removed = await managedService.executeManagedOnePassword(WINDOW, { kind: "remove" });
    expect(removed).toEqual({ kind: "managed-onepassword-removed", accountId });

    expect(changes).toEqual([
      { accountChanged: true },
      { accountChanged: false },
      { accountChanged: false },
      { accountChanged: true },
    ]);
    expect(h.journalNames()).toEqual([
      "managed-onepassword.configured",
      "managed-onepassword.binding-set",
      "managed-onepassword.binding-removed",
      "managed-onepassword.removed",
    ]);
    expect(h.journalText()).not.toContain(fakeToken);
    expect(h.journalText()).not.toContain("op://");
  });
});

describe("command reference custody and recovery", () => {
  it("authorizes reference pins without reading values and invalidates unlink/relink at the same clock", async () => {
    const h = await host();
    const client = makeSecretStoreBrokerClient({ url: h.broker.url, token: h.broker.token });
    const request = decodeCommandCredentialHostRequest({
      requestId: crypto.randomUUID(),
      bindingId: crypto.randomUUID(),
      accountId: "a".repeat(26),
      environment: [
        {
          name: "API_TOKEN",
          vaultId: "v".repeat(26),
          itemId: "i".repeat(26),
          fieldId: "credential",
        },
      ],
    });
    expect(await client.commandUse?.(request)).toEqual({ status: "not-linked" });
    await h.service.linkStore(WINDOW, "onepassword");
    const first = await client.commandUse?.(request);
    if (first?.status !== "authorized") throw Error("Expected authorization");
    await h.service.unlinkStore(WINDOW, "onepassword");
    await h.service.linkStore(WINDOW, "onepassword");
    expect(await client.commandUse?.({ ...request, expectedRevision: first.revision })).toEqual({
      status: "changed",
    });
    expect(h.journalText()).not.toContain(VALUE);
  });
  it("replays reference configuration from the real journal but never restores an approval or command output", async () => {
    const h = await host();
    const definition = decodeCommandCredentialDefinition({
      label: "Fixture",
      projectId: crypto.randomUUID(),
      executable: "/usr/bin/client",
      args: ["status"],
      directory: "",
      accountId: "a".repeat(26),
      environment: [
        {
          name: "API_TOKEN",
          vaultId: "v".repeat(26),
          itemId: "i".repeat(26),
          fieldId: "credential",
        },
      ],
      timeoutMs: 1000,
    });
    const create = () =>
      new CommandCredentialBindings({
        now: () => performance.now(),
        uuid: () => crypto.randomUUID(),
        canConfigure: () => true,
        context: async (windowId, threadId) => ({
          windowId,
          threadId,
          projectId: String(definition.projectId),
          root: "/fixture",
          authorityKey: "one",
          executionPolicy: "full-access",
          current: () => true,
          revalidate: async () => true,
        }),
        pin: async (executable) => ({
          executable,
          digest: "a".repeat(64),
          credentialExecutable: "/usr/local/bin/op",
          credentialExecutableDigest: "b".repeat(64),
          credentialVersion: "2.33.0",
        }),
        execute: async (_b, _c, _s, before, started) => {
          if (!before()) throw Error("Expected admission");
          started();
          return {
            status: "exited",
            exitCode: 0,
            effect: "completed",
            output: "private-command-output",
            truncated: false,
          };
        },
        record: (record) => h.commandJournal.record(record),
        records: readCommandCredentialHistory(h.journal),
      });
    const first = create();
    let requestId: string;
    try {
      const saved = await first.save(WINDOW, definition);
      if (saved.kind !== "command-credential-view" || !saved.bindings[0])
        throw Error("Expected binding");
      const review = await first.review(
        WINDOW,
        crypto.randomUUID(),
        saved.bindings[0].bindingId,
        crypto.randomUUID(),
      );
      if (review.kind !== "command-credential-view" || !review.requests[0])
        throw Error("Expected review");
      requestId = review.requests[0].requestId;
      await first.approve(WINDOW, requestId);
    } finally {
      first.close();
    }
    const recovered = create();
    try {
      expect(recovered.view(WINDOW)).toMatchObject({
        bindings: [{ definition }],
        requests: [],
        receipts: [],
      });
      expect(await recovered.approve(WINDOW, requestId)).toMatchObject({
        kind: "command-credential-refused",
      });
      const history = readCommandCredentialHistory(h.journal);
      expect(history.map((record) => record.name)).toContain("command-binding.run");
      expect(h.journalText()).not.toContain("private-command-output");
    } finally {
      recovered.close();
    }
  });

  it("normalizes padded or long managed 1Password item titles and decodes a 1,000-item 220-char list", async () => {
    const longTitle = "A".repeat(220);
    const items = Array.from({ length: 1_000 }, (_, index) => ({
      id: `${String(index).padStart(6, "0")}${"x".repeat(20)}`,
      title: index === 0 ? "  Padded Title  " : index === 1 ? "   " : longTitle,
    }));
    const client = makeSecretStoreBrokerClient({
      url: "http://127.0.0.1:1",
      token: "broker-token",
      fetch: async () =>
        Response.json({
          status: "listed",
          items,
          truncated: false,
        }),
    });
    const listed = await client.managedOnePasswordListItems?.();
    expect(listed?.status).toBe("listed");
    if (listed?.status !== "listed") throw new Error("Expected listed items");
    expect(listed.items).toHaveLength(1_000);
    expect(listed.items[0]?.title).toBe("Padded Title");
    expect(listed.items[1]?.title).toBe(items[1]?.id);
    expect(listed.items[999]?.title).toBe(longTitle);
  });
});
