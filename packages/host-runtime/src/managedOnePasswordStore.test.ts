import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { startCredentialBroker } from "./credentialBroker";
import { CredentialStoreFailure, type CredentialStore } from "./credentialStore";
import type { ManagedOnePasswordBackend } from "./managedOnePasswordHelperClient";
import {
  MANAGED_ONEPASSWORD_MAX_TOKEN_BYTES,
  ONEPASSWORD_PERMISSION,
  validateManagedOnePasswordToken,
  verifyManagedVaultScope,
} from "./managedOnePasswordProtocol";
import {
  makeManagedOnePasswordStore,
  managedOnePasswordStatePath,
} from "./managedOnePasswordStore";

const VAULT_ID = "v".repeat(26);
const ITEM_ID = "i".repeat(26);
const READ_ONLY_MASK =
  ONEPASSWORD_PERMISSION.READ_ITEMS | ONEPASSWORD_PERMISSION.REVEAL_ITEM_PASSWORD;

function makeServiceAccountToken(overrides: Record<string, unknown> = {}): string {
  const payload = {
    signInAddress: "my.1password.com",
    email: "octant-sa@1passwordserviceaccounts.com",
    deviceUuid: "device-uuid-1234",
    ...overrides,
  };
  return `ops_${Buffer.from(JSON.stringify(payload), "utf8").toString("base64")}`;
}

function memoryCredentialStore(mode: "ok" | "locked" = "ok") {
  const values = new Map<string, string>();
  let currentMode = mode;
  const store: CredentialStore = {
    set: async (id, value) => {
      if (currentMode === "locked") throw new CredentialStoreFailure("unavailable", "locked");
      values.set(id, value);
    },
    has: async (id) => {
      if (currentMode === "locked") throw new CredentialStoreFailure("unavailable", "locked");
      return values.has(id);
    },
    resolve: async (id) => {
      if (currentMode === "locked") throw new CredentialStoreFailure("unavailable", "locked");
      const value = values.get(id);
      if (value === undefined) throw new CredentialStoreFailure("missing");
      return value;
    },
    delete: async (id) => {
      if (currentMode === "locked") throw new CredentialStoreFailure("unavailable", "locked");
      values.delete(id);
    },
  };
  return {
    store,
    values,
    setMode: (next: "ok" | "locked") => {
      currentMode = next;
    },
  };
}

function fakeBackend(overrides: Partial<ManagedOnePasswordBackend> = {}): {
  readonly backend: ManagedOnePasswordBackend;
  readonly disposed: () => number;
} {
  let disposeCount = 0;
  const backend: ManagedOnePasswordBackend = {
    inspectVaults: async () => ({
      status: "ok",
      inspection: {
        vaults: [
          { id: VAULT_ID, title: "Octant Dedicated", vaultType: "userCreated", activeItemCount: 2 },
        ],
        detail: {
          id: VAULT_ID,
          title: "Octant Dedicated",
          vaultType: "userCreated",
          activeItemCount: 2,
          access: [
            { accessorType: "user", permissions: 2147483647 },
            { accessorType: "user", permissions: READ_ONLY_MASK },
          ],
        },
      },
    }),
    listItems: async () => ({
      status: "ok",
      items: [{ id: ITEM_ID, title: "Linear API" }],
      truncated: false,
    }),
    readField: async () => ({ status: "read", value: "lin_api_secret_from_managed_vault" }),
    dispose: () => {
      disposeCount += 1;
    },
    ...overrides,
  };
  return { backend, disposed: () => disposeCount };
}

describe("managed 1Password token and vault scope validation", () => {
  it("validates ops_ Service Account token structure and enforces the 2,560-byte cap", () => {
    expect(validateManagedOnePasswordToken(makeServiceAccountToken())).toEqual({
      ok: true,
      signInHost: "my.1password.com",
    });
    expect(
      validateManagedOnePasswordToken(
        makeServiceAccountToken({
          signInAddress: "team.1password.eu",
          email: "octant-sa@1passwordserviceaccounts.eu",
        }),
      ),
    ).toEqual({
      ok: true,
      signInHost: "team.1password.eu",
    });
    expect(
      validateManagedOnePasswordToken(
        makeServiceAccountToken({
          signInAddress: "corp.1password.ca",
          email: "octant-sa@1passwordserviceaccounts.lcl",
        }),
      ),
    ).toEqual({
      ok: true,
      signInHost: "corp.1password.ca",
    });
    expect(validateManagedOnePasswordToken("not-a-service-account-token")).toEqual({ ok: false });
    expect(
      validateManagedOnePasswordToken(
        makeServiceAccountToken({ signInAddress: "evil.example.com" }),
      ),
    ).toEqual({ ok: false });
    expect(
      validateManagedOnePasswordToken(makeServiceAccountToken({ email: "not-an-email" })),
    ).toEqual({ ok: false });
    expect(
      validateManagedOnePasswordToken(makeServiceAccountToken({ email: "bad email@example.com" })),
    ).toEqual({ ok: false });
    const oversized = makeServiceAccountToken({
      pad: "x".repeat(MANAGED_ONEPASSWORD_MAX_TOKEN_BYTES),
    });
    expect(Buffer.byteLength(oversized, "utf8")).toBeGreaterThan(
      MANAGED_ONEPASSWORD_MAX_TOKEN_BYTES,
    );
    expect(validateManagedOnePasswordToken(oversized)).toEqual({ ok: false });
  });

  it("refuses write access, built-in vaults, multiple vaults, and missing owner attestation", () => {
    // Missing owner attestation -> unverified-scope
    expect(
      verifyManagedVaultScope({
        ownerConfirmedReadOnlyScope: false,
        inspection: {
          vaults: [{ id: VAULT_ID, title: "Octant", vaultType: "userCreated", activeItemCount: 1 }],
          detail: {
            id: VAULT_ID,
            title: "Octant",
            vaultType: "userCreated",
            activeItemCount: 1,
            access: [{ accessorType: "user", permissions: READ_ONLY_MASK }],
          },
        },
      }),
    ).toEqual({ ok: false, reason: "unverified-scope" });

    // Built-in Personal/Private/Employee/Shared vaults -> unverified-scope
    for (const [vaultType, title] of [
      ["personal", "Personal"],
      ["everyone", "Shared"],
      ["transfer", "Transfer"],
      ["userCreated", "Private"],
      ["userCreated", "Employee"],
    ] as const) {
      expect(
        verifyManagedVaultScope({
          ownerConfirmedReadOnlyScope: true,
          inspection: {
            vaults: [{ id: VAULT_ID, title, vaultType, activeItemCount: 1 }],
            detail: {
              id: VAULT_ID,
              title,
              vaultType,
              activeItemCount: 1,
              access: [{ accessorType: "user", permissions: READ_ONLY_MASK }],
            },
          },
        }),
      ).toEqual({ ok: false, reason: "unverified-scope" });
    }

    // Multiple visible vaults -> unverified-scope
    expect(
      verifyManagedVaultScope({
        ownerConfirmedReadOnlyScope: true,
        inspection: {
          vaults: [
            { id: VAULT_ID, title: "Vault A", vaultType: "userCreated", activeItemCount: 1 },
            { id: "w".repeat(26), title: "Vault B", vaultType: "userCreated", activeItemCount: 1 },
          ],
        },
      }),
    ).toEqual({ ok: false, reason: "unverified-scope" });

    // Explicit caller write permissions -> write-access-refused
    expect(
      verifyManagedVaultScope({
        ownerConfirmedReadOnlyScope: true,
        inspection: {
          vaults: [{ id: VAULT_ID, title: "Octant", vaultType: "userCreated", activeItemCount: 1 }],
          detail: {
            id: VAULT_ID,
            title: "Octant",
            vaultType: "userCreated",
            activeItemCount: 1,
            callerPermissions: READ_ONLY_MASK | ONEPASSWORD_PERMISSION.UPDATE_ITEMS,
          },
        },
      }),
    ).toEqual({ ok: false, reason: "write-access-refused" });

    // No read-only user accessor on vault (only full/write accessors) -> write-access-refused
    expect(
      verifyManagedVaultScope({
        ownerConfirmedReadOnlyScope: true,
        inspection: {
          vaults: [{ id: VAULT_ID, title: "Octant", vaultType: "userCreated", activeItemCount: 1 }],
          detail: {
            id: VAULT_ID,
            title: "Octant",
            vaultType: "userCreated",
            activeItemCount: 1,
            access: [
              { accessorType: "user", permissions: 2147483647 },
              {
                accessorType: "user",
                permissions: READ_ONLY_MASK | ONEPASSWORD_PERMISSION.CREATE_ITEMS,
              },
            ],
          },
        },
      }),
    ).toEqual({ ok: false, reason: "write-access-refused" });
  });
});

describe("managed 1Password store and broker routes", () => {
  it("stores the service account token only in the dedicated OS store, never on disk, and enforces mode 0600", async () => {
    const dir = mkdtempSync(join(tmpdir(), "octant-managed-op-"));
    const statePath = managedOnePasswordStatePath(dir);
    const { store: tokenStore, values: osTokens } = memoryCredentialStore();
    const { backend, disposed } = fakeBackend();
    const managed = makeManagedOnePasswordStore({ statePath, tokenStore, backend });
    const token = makeServiceAccountToken();

    const configured = await managed.configure({
      displayName: "Work account",
      token,
      ownerConfirmedReadOnlyScope: true,
    });
    expect(configured.status).toBe("configured");
    if (configured.status !== "configured") return;
    expect(osTokens.get(configured.account.accountId)).toBe(token);
    const diskText = readFileSync(statePath, "utf8");
    expect(diskText).not.toContain(token);
    expect(diskText).not.toContain("ops_");
    expect(statSync(statePath).mode & 0o777).toBe(0o600);

    const saved = await managed.saveBinding({
      displayName: "Linear check",
      itemId: ITEM_ID,
      fieldId: "credential",
      allowedOperationIds: ["linear-account-check"],
    });
    expect(saved.status).toBe("saved");
    if (saved.status !== "saved") return;

    // Opaque choices expose display name + bindingId + revision only (never vaultId/itemId/token).
    const choices = await managed.bindingsForOperation("linear-account-check");
    expect(choices).toEqual([
      {
        bindingId: saved.binding.bindingId,
        displayName: "Linear check",
        bindingRevision: saved.binding.revision,
      },
    ]);
    expect(JSON.stringify(choices)).not.toContain(VAULT_ID);
    expect(JSON.stringify(choices)).not.toContain(ITEM_ID);
    expect(await managed.bindingsForOperation("other-op")).toEqual([]);

    // Disallowed operation is refused without calling readField.
    expect(
      await managed.readForOperation({
        bindingId: saved.binding.bindingId,
        bindingRevision: saved.binding.revision,
        operationId: "other-op",
      }),
    ).toEqual({ status: "invalid-reference" });

    // Remove deletes OS token and immediately disposes warm helper.
    const disposeBefore = disposed();
    await managed.remove();
    expect(disposed()).toBeGreaterThan(disposeBefore);
    expect(osTokens.size).toBe(0);
    expect((await managed.status()).configured).toBe(false);
  });

  it("reports host-unlock-required without launching a dialog when OS storage is locked", async () => {
    const dir = mkdtempSync(join(tmpdir(), "octant-managed-locked-"));
    const { store: tokenStore, setMode } = memoryCredentialStore();
    const { backend } = fakeBackend();
    const managed = makeManagedOnePasswordStore({
      statePath: managedOnePasswordStatePath(dir),
      tokenStore,
      backend,
    });
    await managed.configure({
      displayName: "Work",
      token: makeServiceAccountToken(),
      ownerConfirmedReadOnlyScope: true,
    });
    const saved = await managed.saveBinding({
      displayName: "Linear",
      itemId: ITEM_ID,
      fieldId: "credential",
      allowedOperationIds: ["linear-account-check"],
    });
    if (saved.status !== "saved") throw new Error("expected saved binding");

    setMode("locked");
    expect(
      await managed.readForOperation({
        bindingId: saved.binding.bindingId,
        bindingRevision: saved.binding.revision,
        operationId: "linear-account-check",
      }),
    ).toEqual({ status: "host-unlock-required" });
  });

  it("discards a mid-read lookup if removed before completion and surfaces 429 with zero retries", async () => {
    const dir = mkdtempSync(join(tmpdir(), "octant-managed-race-"));
    const { store: tokenStore } = memoryCredentialStore();
    const readGate = Promise.withResolvers<{ status: "read"; value: string }>();
    let reads = 0;
    let first = true;
    const { backend } = fakeBackend({
      readField: async () => {
        reads += 1;
        if (first) {
          first = false;
          return { status: "read", value: "setup-check" };
        }
        return readGate.promise;
      },
    });
    const managed = makeManagedOnePasswordStore({
      statePath: managedOnePasswordStatePath(dir),
      tokenStore,
      backend,
    });
    await managed.configure({
      displayName: "Work",
      token: makeServiceAccountToken(),
      ownerConfirmedReadOnlyScope: true,
    });
    const saved = await managed.saveBinding({
      displayName: "Linear",
      itemId: ITEM_ID,
      fieldId: "credential",
      allowedOperationIds: ["linear-account-check"],
    });
    if (saved.status !== "saved") throw new Error("expected saved binding");

    const inflight = managed.readForOperation({
      bindingId: saved.binding.bindingId,
      bindingRevision: saved.binding.revision,
      operationId: "linear-account-check",
    });
    // Wait until readField is in-flight, then remove the managed account.
    await vi.waitFor(() => expect(reads).toBe(2));
    await managed.remove();
    readGate.resolve({ status: "read", value: "must-be-discarded" });
    expect(await inflight).toEqual({ status: "changed" });

    // Rate-limit (429) surfaces rate-limited with zero retries.
    let rateLimitedCalls = 0;
    const rateLimitedStore = makeManagedOnePasswordStore({
      statePath: managedOnePasswordStatePath(mkdtempSync(join(tmpdir(), "octant-managed-429-"))),
      tokenStore: memoryCredentialStore().store,
      backend: fakeBackend({
        readField: async () => {
          rateLimitedCalls += 1;
          return rateLimitedCalls === 1
            ? { status: "read", value: "setup-ok" }
            : { status: "rate-limited" };
        },
      }).backend,
    });
    await rateLimitedStore.configure({
      displayName: "Work",
      token: makeServiceAccountToken(),
      ownerConfirmedReadOnlyScope: true,
    });
    const rlBinding = await rateLimitedStore.saveBinding({
      displayName: "Linear",
      itemId: ITEM_ID,
      fieldId: "credential",
      allowedOperationIds: ["linear-account-check"],
    });
    if (rlBinding.status !== "saved") throw new Error("expected saved binding");
    expect(
      await rateLimitedStore.readForOperation({
        bindingId: rlBinding.binding.bindingId,
        bindingRevision: rlBinding.binding.revision,
        operationId: "linear-account-check",
      }),
    ).toEqual({ status: "rate-limited" });
    expect(rateLimitedCalls).toBe(2); // 1 during saveBinding + 1 during readForOperation (0 retries)
  });

  it("isolates managed 1Password broker routes from generic /v1/credentials/* routes and kills warm helper on close", async () => {
    const dir = mkdtempSync(join(tmpdir(), "octant-managed-broker-"));
    const providerStore = memoryCredentialStore().store;
    const { store: serviceAccountStore } = memoryCredentialStore();
    const { backend, disposed } = fakeBackend();
    const managed = makeManagedOnePasswordStore({
      statePath: managedOnePasswordStatePath(dir),
      tokenStore: serviceAccountStore,
      backend,
    });
    const broker = await startCredentialBroker(
      providerStore,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      managed,
    );
    const post = (path: string, body: unknown) =>
      broker.fetchForTest(
        new Request(new URL(path, broker.url), {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-octant-credential-broker-token": broker.token,
          },
          body: JSON.stringify(body),
        }),
      );
    try {
      const configured = await (
        await post("/v1/managed-onepassword/configure", {
          displayName: "Work",
          token: makeServiceAccountToken(),
          ownerConfirmedReadOnlyScope: true,
        })
      ).json();
      expect(configured).toMatchObject({ status: "configured" });
      const accountId = (configured as { account: { accountId: string } }).account.accountId;

      // Generic provider credential route cannot resolve the service account token even with the exact UUID.
      const leaked = await post("/v1/credentials/resolve", { providerInstanceId: accountId });
      expect(leaked.status).toBe(404);

      const saved = await (
        await post("/v1/managed-onepassword/save-binding", {
          displayName: "Linear",
          itemId: ITEM_ID,
          fieldId: "credential",
          allowedOperationIds: ["linear-account-check"],
        })
      ).json();
      expect(saved).toMatchObject({ status: "saved" });
      const { bindingId, revision } = (
        saved as { binding: { bindingId: string; revision: string } }
      ).binding;

      const resolved = await (
        await post("/v1/managed-onepassword/read-operation", {
          bindingId,
          bindingRevision: revision,
          operationId: "linear-account-check",
        })
      ).json();
      expect(resolved).toEqual({ status: "read", value: "lin_api_secret_from_managed_vault" });
    } finally {
      const beforeClose = disposed();
      await broker.close();
      expect(disposed()).toBeGreaterThan(beforeClose);
    }
  });

  it("retains pending deletion IDs when OS token deletion fails during remove or replace and retries cleanly once unlocked", async () => {
    const dir = mkdtempSync(join(tmpdir(), "octant-managed-delete-retry-"));
    const statePath = managedOnePasswordStatePath(dir);
    const { store: tokenStore, values: osTokens, setMode } = memoryCredentialStore();
    const { backend } = fakeBackend();
    const managed = makeManagedOnePasswordStore({ statePath, tokenStore, backend });

    const configured = await managed.configure({
      displayName: "Work",
      token: makeServiceAccountToken(),
      ownerConfirmedReadOnlyScope: true,
    });
    if (configured.status !== "configured") throw new Error("expected configured");
    const firstAccountId = configured.account.accountId;

    // Lock OS store before remove -> active account cleared, failure reported, token ID retained for retry.
    setMode("locked");
    const failedRemove = await managed.remove();
    expect(failedRemove).toEqual({
      status: "host-unlock-required",
      accountId: firstAccountId,
      pendingDeletion: true,
    });
    expect(await managed.status()).toEqual({
      configured: false,
      bindings: [],
      pendingDeletion: true,
    });
    expect(osTokens.has(firstAccountId)).toBe(true);

    // Unlock OS store and retry remove -> stranded token deleted and pending state cleared.
    setMode("ok");
    const retriedRemove = await managed.remove();
    expect(retriedRemove).toEqual({ status: "removed" });
    expect(osTokens.size).toBe(0);
    expect(await managed.status()).toEqual({ configured: false, bindings: [] });

    // Replacing an account when deleting the old token fails retains the old ID until next cleanup.
    let failDeleteOnce = false;
    const flakyStore: CredentialStore = {
      ...tokenStore,
      delete: async (id) => {
        if (failDeleteOnce) {
          failDeleteOnce = false;
          throw new CredentialStoreFailure("unavailable", "locked");
        }
        await tokenStore.delete(id);
      },
    };
    const replacingStore = makeManagedOnePasswordStore({
      statePath: managedOnePasswordStatePath(
        mkdtempSync(join(tmpdir(), "octant-managed-replace-")),
      ),
      tokenStore: flakyStore,
      backend,
    });
    const first = await replacingStore.configure({
      displayName: "First",
      token: makeServiceAccountToken(),
      ownerConfirmedReadOnlyScope: true,
    });
    if (first.status !== "configured") throw new Error("expected first configured");
    failDeleteOnce = true;
    const second = await replacingStore.configure({
      displayName: "Second",
      token: makeServiceAccountToken(),
      ownerConfirmedReadOnlyScope: true,
    });
    expect(second.status).toBe("configured");
    expect(osTokens.has(first.account.accountId)).toBe(true);
    expect((await replacingStore.status()).pendingDeletion).toBe(true);

    expect((await replacingStore.remove()).status).toBe("removed");
    expect(osTokens.size).toBe(0);
    expect((await replacingStore.status()).pendingDeletion).toBeUndefined();

    // Repeated failed deletes during account replacement never silently drop an
    // active or pending account ID: configure() refuses before exceeding the
    // cleanup budget, and remove() cleans up every stored token once unlocked.
    let blockDeletes = true;
    const bulkTokens = new Map<string, string>();
    const bulkStore: CredentialStore = {
      set: async (id, value) => {
        bulkTokens.set(id, value);
      },
      has: async (id) => bulkTokens.has(id),
      resolve: async (id) => {
        const value = bulkTokens.get(id);
        if (value === undefined) throw new CredentialStoreFailure("missing");
        return value;
      },
      delete: async (id) => {
        if (blockDeletes) throw new CredentialStoreFailure("unavailable", "locked");
        bulkTokens.delete(id);
      },
    };
    const cappedStore = makeManagedOnePasswordStore({
      statePath: managedOnePasswordStatePath(mkdtempSync(join(tmpdir(), "octant-managed-cap-"))),
      tokenStore: bulkStore,
      backend,
    });
    let refusedAt: number | undefined;
    for (let attempt = 1; attempt <= 20; attempt += 1) {
      const outcome = await cappedStore.configure({
        displayName: `Account ${attempt}`,
        token: makeServiceAccountToken(),
        ownerConfirmedReadOnlyScope: true,
      });
      if (outcome.status !== "configured") {
        expect(outcome.status).toBe("host-unlock-required");
        refusedAt = attempt;
        break;
      }
    }
    expect(refusedAt).toBe(17);
    expect(bulkTokens.size).toBe(16);

    blockDeletes = false;
    expect((await cappedStore.remove()).status).toBe("removed");
    expect(bulkTokens.size).toBe(0);
    expect((await cappedStore.status()).pendingDeletion).toBeUndefined();

    // Concurrent replaces near the cleanup cap never strand an unactivated token
    // when rollback deletion fails: every stored token ID is retained and deleted on remove().
    blockDeletes = true;
    const concurrentStore = makeManagedOnePasswordStore({
      statePath: managedOnePasswordStatePath(
        mkdtempSync(join(tmpdir(), "octant-managed-concurrent-cap-")),
      ),
      tokenStore: bulkStore,
      backend,
    });
    for (let attempt = 1; attempt <= 15; attempt += 1) {
      const outcome = await concurrentStore.configure({
        displayName: `Sequential ${attempt}`,
        token: makeServiceAccountToken(),
        ownerConfirmedReadOnlyScope: true,
      });
      expect(outcome.status).toBe("configured");
    }
    const [raceA, raceB] = await Promise.all([
      concurrentStore.configure({
        displayName: "Concurrent A",
        token: makeServiceAccountToken(),
        ownerConfirmedReadOnlyScope: true,
      }),
      concurrentStore.configure({
        displayName: "Concurrent B",
        token: makeServiceAccountToken(),
        ownerConfirmedReadOnlyScope: true,
      }),
    ]);
    expect([raceA.status, raceB.status].sort()).toEqual(["configured", "host-unlock-required"]);

    blockDeletes = false;
    expect((await concurrentStore.remove()).status).toBe("removed");
    expect(bulkTokens.size).toBe(0);
    expect((await concurrentStore.status()).pendingDeletion).toBeUndefined();

    // 20 simultaneous configures with blocked deletes never lose any stored token ID.
    blockDeletes = true;
    const stormStore = makeManagedOnePasswordStore({
      statePath: managedOnePasswordStatePath(mkdtempSync(join(tmpdir(), "octant-managed-storm-"))),
      tokenStore: bulkStore,
      backend,
    });
    await Promise.all(
      Array.from({ length: 20 }, (_, index) =>
        stormStore.configure({
          displayName: `Storm ${index + 1}`,
          token: makeServiceAccountToken(),
          ownerConfirmedReadOnlyScope: true,
        }),
      ),
    );
    expect(bulkTokens.size).toBeGreaterThan(0);
    blockDeletes = false;
    expect((await stormStore.remove()).status).toBe("removed");
    expect(bulkTokens.size).toBe(0);
    expect((await stormStore.status()).pendingDeletion).toBeUndefined();
  });

  it("enforces the 16-binding limit matching CredentialRequestCard and surfaces invalid-token separately from locked", async () => {
    const dir = mkdtempSync(join(tmpdir(), "octant-managed-limit-"));
    const { store: tokenStore } = memoryCredentialStore();
    let readBehavior: "ok" | "invalid-token" = "ok";
    const { backend } = fakeBackend({
      readField: async () =>
        readBehavior === "ok" ? { status: "read", value: "token-ok" } : { status: "invalid-token" },
    });
    const managed = makeManagedOnePasswordStore({
      statePath: managedOnePasswordStatePath(dir),
      tokenStore,
      backend,
    });
    await managed.configure({
      displayName: "Work",
      token: makeServiceAccountToken(),
      ownerConfirmedReadOnlyScope: true,
    });

    let firstBindingId = "";
    let firstBindingRevision = "";
    for (let i = 0; i < 16; i += 1) {
      const saved = await managed.saveBinding({
        displayName: `Binding ${i + 1}`,
        itemId: ITEM_ID,
        fieldId: "credential",
        allowedOperationIds: ["linear-account-check"],
      });
      expect(saved.status).toBe("saved");
      if (i === 0 && saved.status === "saved") {
        firstBindingId = saved.binding.bindingId;
        firstBindingRevision = saved.binding.revision;
      }
    }
    // 17th binding is refused.
    expect(
      await managed.saveBinding({
        displayName: "Binding 17",
        itemId: ITEM_ID,
        fieldId: "credential",
        allowedOperationIds: ["linear-account-check"],
      }),
    ).toEqual({ status: "unavailable" });
    expect(await managed.bindingsForOperation("linear-account-check")).toHaveLength(16);

    // Updating an existing binding at capacity still works.
    const updated = await managed.saveBinding({
      bindingId: firstBindingId,
      displayName: "Binding 1 updated",
      itemId: ITEM_ID,
      fieldId: "credential",
      allowedOperationIds: ["linear-account-check"],
    });
    expect(updated.status).toBe("saved");
    if (updated.status === "saved") firstBindingRevision = updated.binding.revision;

    // Invalid token maps to invalid-token (not locked).
    readBehavior = "invalid-token";
    expect(
      await managed.readForOperation({
        bindingId: firstBindingId,
        bindingRevision: firstBindingRevision,
        operationId: "linear-account-check",
      }),
    ).toEqual({ status: "invalid-token" });

    // close() is permanent: subsequent reads return unavailable without invoking backend.
    managed.close();
    expect(
      await managed.readForOperation({
        bindingId: firstBindingId,
        bindingRevision: firstBindingRevision,
        operationId: "linear-account-check",
      }),
    ).toEqual({ status: "unavailable" });
  });
});
