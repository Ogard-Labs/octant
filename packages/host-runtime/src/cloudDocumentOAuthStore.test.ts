import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { CredentialStoreFailure, type CredentialStore } from "./credentialStore";
import { createDocumentGrantStore } from "./cloudDocumentOAuthStore";
import type { CloudDocumentConnect } from "./cloudDocumentOAuthTypes";
import { WINDOWS_CREDENTIAL_MAX_BYTES } from "./windowsCredentialStore";

const picker: CloudDocumentConnect = {
  windowId: randomUUID(),
  route: "personal",
  service: "drive",
  clientId: "desktop.apps.googleusercontent.com",
  permission: "read-write",
  picker: true,
  offline: true,
};

function fixture(platform: NodeJS.Platform = "linux") {
  const data = new Map<string, string>();
  const installationId = randomUUID();
  const blocked = new Set<string>();
  const store: CredentialStore = {
    resolve: async (id) => {
      if (blocked.has(id)) throw new CredentialStoreFailure("unavailable");
      const value = data.get(id);
      if (value === undefined) throw new CredentialStoreFailure("missing");
      return value;
    },
    set: async (id, value) => void data.set(id, value),
    has: async (id) => data.has(id),
    delete: async (id) => void data.delete(id),
  };
  let now = Date.now();
  const fetch = vi.fn<typeof globalThis.fetch>(async () => {
    throw new Error("Unexpected issuer call");
  });
  const make = () =>
    createDocumentGrantStore({ store, installationId, fetch, platform, now: () => now });
  const runtime = make();
  async function connect(selection: readonly string[] = ["candidate"], offline = true) {
    const issued = {
      kind: "issued",
      account: "subject",
      accessToken: "private-access",
      refreshToken: "private-refresh",
      expiresAt: now + 120_000,
    } as const;
    const grant = runtime.prepare({ ...picker, offline }, issued, selection);
    if (grant) return runtime.connect(grant, issued, new AbortController().signal);
  }
  async function grant(offline = true) {
    const value = await connect(["candidate"], offline);
    if (!value) throw new Error("Connection refused");
    return value;
  }
  return {
    make,
    runtime,
    installationId,
    store,
    data,
    blocked,
    connect,
    grant,
    fetch,
    expire: () => {
      now += 130_000;
    },
  };
}

describe("cloud document grant ownership", () => {
  it("returns no partial snapshot if the installation or a single stored connection cannot be read", async () => {
    const f = fixture();
    const first = await f.grant();
    const second = await f.grant();
    const reopened = f.make();
    for (const key of [f.installationId, second.connectionId]) {
      f.blocked.add(key);
      expect(await reopened.list()).toBeUndefined();
      f.blocked.clear();
    }
    expect(await reopened.list()).toEqual([first, second]);
    expect(f.fetch).not.toHaveBeenCalled();
  });
  it("checks cached bindings and prunes a missing row only after an authoritative snapshot", async () => {
    const f = fixture();
    const first = await f.grant();
    const second = await f.grant();
    f.data.delete(first.connectionId);
    f.blocked.add(second.connectionId);
    expect(await f.runtime.list()).toBeUndefined();
    expect(f.data.get(f.installationId)).toContain(first.connectionId);
    f.blocked.clear();
    expect(await f.runtime.list()).toEqual([second]);
    expect(await f.runtime.access(first.connectionId, first.generation)).toBeUndefined();
    expect(f.data.get(f.installationId)).not.toContain(first.connectionId);
    expect(f.fetch).not.toHaveBeenCalled();
  });
  it("confirms absence if the native store reported a failed delete after removing the secret", async () => {
    const f = fixture();
    const grant = await f.grant();
    vi.spyOn(f.store, "delete").mockImplementation(async (id) => {
      f.data.delete(id);
      throw new CredentialStoreFailure("failed");
    });
    expect(await f.runtime.disconnect(grant.connectionId)).toBe(true);
    expect(f.data.get(f.installationId)).not.toContain(grant.connectionId);
  });
  it("retries a deferred secret deletion at shutdown without requiring another list", async () => {
    const f = fixture();
    const grant = await f.grant();
    vi.spyOn(f.store, "delete").mockRejectedValueOnce(new CredentialStoreFailure("unavailable"));
    expect(await f.runtime.disconnect(grant.connectionId)).toBe(false);
    expect(f.data.has(grant.connectionId)).toBe(true);
    await f.runtime.close();
    expect(f.data.has(grant.connectionId)).toBe(false);
    expect(f.data.get(f.installationId)).not.toContain(grant.connectionId);
  });
  it("drops only definitively expired session grants and returns no snapshot after close", async () => {
    const f = fixture();
    const temporary = await f.grant(false);
    const saved = await f.grant();
    f.expire();
    expect(await f.runtime.list()).toEqual([saved]);
    expect(await f.runtime.access(temporary.connectionId, temporary.generation)).toBeUndefined();
    expect(await f.runtime.disconnect(temporary.connectionId)).toBe(true);
    await f.runtime.close();
    expect(await f.runtime.list()).toBeUndefined();
  });
  it("persists retirement before deleting the secret and retries after restart without restoring access", async () => {
    const f = fixture();
    const first = await f.grant();
    const second = await f.grant();
    const remove = vi
      .spyOn(f.store, "delete")
      .mockRejectedValue(new CredentialStoreFailure("unavailable"));
    expect(await f.runtime.disconnect(first.connectionId)).toBe(false);
    expect(f.data.has(first.connectionId)).toBe(true);
    expect(await f.runtime.list()).toEqual([second]);
    await f.runtime.close();
    const reopened = f.make();
    expect(await reopened.access(first.connectionId, first.generation)).toBeUndefined();
    expect(await reopened.list()).toEqual([second]);
    expect(f.fetch).not.toHaveBeenCalled();
    remove.mockRestore();
    expect(await reopened.list()).toEqual([second]);
    expect(f.data.has(first.connectionId)).toBe(false);
    expect(f.data.get(f.installationId)).not.toContain(first.connectionId);
    expect(await reopened.disconnect(first.connectionId)).toBe(true);
  });
  it("retains local cleanup ownership when retirement itself cannot yet be persisted", async () => {
    const f = fixture();
    const first = await f.grant();
    const save = vi
      .spyOn(f.store, "set")
      .mockRejectedValue(new CredentialStoreFailure("unavailable"));
    expect(await f.runtime.disconnect(first.connectionId)).toBe(false);
    expect(await f.runtime.access(first.connectionId, first.generation)).toBeUndefined();
    expect(await f.runtime.list()).toBeUndefined();
    expect(f.data.has(first.connectionId)).toBe(true);
    save.mockRestore();
    expect(await f.runtime.list()).toEqual([]);
    expect(f.data.has(first.connectionId)).toBe(false);
    expect(await f.make().list()).toEqual([]);
  });
  it("owns cleanup of a credential whose activation failed and whose initial removal was unavailable", async () => {
    const f = fixture();
    const write = f.store.set;
    let persisted = false;
    const save = vi.spyOn(f.store, "set").mockImplementation(async (id, value) => {
      if (id !== f.installationId) persisted = true;
      if (id === f.installationId && persisted) throw new CredentialStoreFailure("unavailable");
      await write(id, value);
    });
    const remove = vi
      .spyOn(f.store, "delete")
      .mockRejectedValue(new CredentialStoreFailure("unavailable"));
    expect(await f.connect()).toBeUndefined();
    expect(persisted).toBe(true);
    await f.runtime.close();
    save.mockRestore();
    remove.mockRestore();
    expect(await f.make().list()).toEqual([]);
    expect([...f.data.values()].join("")).not.toContain("private-refresh");
  });
  it("checks the complete Windows item size before storing Picker consent and leaves temporary use available", async () => {
    const f = fixture("win32");
    const selection = Array.from({ length: 100 }, (_, i) => String(i).padStart(33, "a"));
    const save = vi.spyOn(f.store, "set");
    expect(await f.connect(selection)).toBeUndefined();
    expect(save).not.toHaveBeenCalled();
    expect(await f.connect(selection, false)).toMatchObject({
      offline: false,
      candidates: selection,
    });
    const saved = await f.grant();
    expect(Buffer.byteLength(f.data.get(saved.connectionId) ?? "")).toBeLessThanOrEqual(
      WINDOWS_CREDENTIAL_MAX_BYTES,
    );
    expect(await f.make().list()).toEqual([saved]);
  });
});
