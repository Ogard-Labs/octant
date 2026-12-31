import { randomBytes, randomUUID } from "node:crypto";
import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CredentialStoreFailure,
  startCredentialBroker,
  type CredentialStore,
} from "@octant/host-runtime";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { createStorageVault } from "./storageVault";

function fixtureDirectory() {
  const path = realpathSync(mkdtempSync(join(tmpdir(), "octant-storage-vault-")));
  onTestFinished(() => rmSync(path, { recursive: true, force: true }));
  return path;
}

function memoryStore() {
  const values = new Map<string, string>();
  const store = {
    has: async (id) => values.has(id),
    set: vi.fn(async (id: string, value: string) => {
      values.set(id, value);
    }),
    resolve: vi.fn(async (id: string) => {
      const value = values.get(id);
      if (value === undefined) throw new CredentialStoreFailure("missing");
      return value;
    }),
    delete: async (id) => {
      values.delete(id);
    },
  } satisfies CredentialStore;
  return { values, store };
}

async function fixture(
  directory = fixtureDirectory(),
  keys = memoryStore(),
  accounts = memoryStore(),
  installationId: string = randomUUID(),
) {
  const providers = memoryStore();
  const broker = await startCredentialBroker(
    providers.store,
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
    { store: keys.store, accounts: accounts.store, installationId },
  );
  onTestFinished(() => broker.close());
  const transport = vi.fn((input: RequestInfo | URL, init?: RequestInit) =>
    broker.fetchForTest(new Request(input, init)),
  );
  vi.stubGlobal("fetch", transport);
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  const options = {
    directory,
    credentialBrokerUrl: broker.url,
    credentialBrokerToken: broker.token,
  };
  const open = () => createStorageVault(options);
  return {
    ...keys,
    keys,
    accounts,
    providers,
    installationId,
    broker,
    transport,
    options,
    open,
    vault: open(),
  };
}

describe("private storage vault", () => {
  it("keeps opted-in account credentials only in their own bounded broker store", async () => {
    const { vault, options, open, accounts, providers, values, installationId } = await fixture();
    const ref = "storage-credentials-" + installationId;
    const first = { provider: "webdav", password: "synthetic-one", remember: true };
    await vault.put(ref, first);
    expect(await open().read(ref)).toEqual(first);
    expect(values.size).toBe(0);
    expect(providers.values.size).toBe(0);
    expect(accounts.values.size).toBe(1);
    expect(readdirSync(options.directory)).toEqual([]);
    const renewed = { ...first, password: "synthetic-two" };
    await vault.put(ref, renewed);
    await expect(vault.put(ref, { ...first, password: "x".repeat(12 * 1024) })).rejects.toThrow();
    await expect(vault.put("storage-credentials-malformed", first)).rejects.toThrow();
    expect(await open().read(ref)).toEqual(renewed);
    expect(readdirSync(options.directory)).toEqual([]);
    await vault.remove(ref);
    expect(accounts.values.size).toBe(0);
    await expect(open().read(ref)).rejects.toThrow();
  });

  it("keeps a copied account reference and sealed bindings private to their installation", async () => {
    const first = await fixture();
    const ref = "storage-credentials-" + randomUUID();
    const account = { provider: "webdav", password: "synthetic", remember: true };
    const original = await first.vault.key();
    await first.vault.put(ref, account);
    await first.vault.put("file", "binding");
    await first.broker.close();
    const other = await fixture(first.options.directory, first.keys, first.accounts);
    await expect(other.vault.read(ref)).rejects.toThrow();
    await expect(other.vault.read("file")).rejects.toThrow();
    await other.broker.close();
    const restarted = await fixture(
      first.options.directory,
      first.keys,
      first.accounts,
      first.installationId,
    );
    expect(await restarted.vault.key()).toEqual(original);
    expect(await restarted.vault.read(ref)).toEqual(account);
    expect(await restarted.vault.read("file")).toBe("binding");
  });

  it("does not probe the broker for absent selections or restore a binding after an overlapping purge", async () => {
    const { vault, transport, open } = await fixture();
    await expect(vault.read("absent")).rejects.toThrow();
    expect(transport.mock.calls.length).toBe(0);
    const pending = vault.put("one", { file: 1 });
    await vault.remove("one");
    await pending;
    await expect(open().read("one")).rejects.toThrow();
  });

  it("provisions one protected key on demand, including concurrent first use and reopening", async () => {
    const { store, providers, installationId, values, transport, open } = await fixture();
    providers.values.set(installationId, "unrelated");
    expect(transport.mock.calls.length).toBe(0);
    const [first, second] = await Promise.all([open().key(), open().key()]);
    expect(first).toHaveLength(32);
    expect(first).toEqual(second);
    first.fill(0);
    expect(await open().key()).toEqual(second);
    expect(store.set).toHaveBeenCalledTimes(1);
    expect([...values.keys()]).toEqual([installationId]);
    expect(providers.values.get(installationId)).toBe("unrelated");
    expect(providers.store.resolve).not.toHaveBeenCalled();
    expect(transport.mock.calls[0]?.[1]?.redirect).toBe("error");
  });

  it("refuses a browser, another installation, caller-supplied keys and arbitrary credential operations", async () => {
    const { broker, store } = await fixture();
    const post = (body: unknown, headers = {}, path = "/v1/storage-vault/key") =>
      broker.fetchForTest(
        new Request(new URL(path, broker.url), {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-octant-credential-broker-token": broker.token,
            ...headers,
          },
          body: JSON.stringify(body),
        }),
      );
    expect((await post({ create: true }, { origin: "https://example.invalid" })).status).toBe(401);
    expect(
      (await post({ create: true }, { "x-octant-credential-broker-token": "wrong" })).status,
    ).toBe(401);
    expect((await post({ create: true, installationId: randomUUID() })).status).toBe(400);
    expect((await post({ create: true, credential: "chosen" })).status).toBe(400);
    expect((await post({}, {}, "/v1/storage-vault/delete")).status).toBe(404);
    expect((await post({ create: false })).status).toBe(404);
    expect(store.set).not.toHaveBeenCalled();
  });

  it("keeps only authenticated ciphertext and an opaque key check outside the broker", async () => {
    const { vault, open, options, transport, installationId, values } = await fixture();
    const ref = "private-profile";
    const binding = { path: "/private/folder/report", remoteId: "private-account" };
    await vault.put(ref, binding);
    expect(await open().read(ref)).toEqual(binding);
    const folder = join(options.directory, "vault");
    if (process.platform !== "win32") expect(statSync(folder).mode & 0o777).toBe(0o700);
    for (const name of readdirSync(folder)) {
      const path = join(folder, name);
      if (process.platform !== "win32") expect(statSync(path).mode & 0o777).toBe(0o600);
      const contents = readFileSync(path);
      expect(name).not.toContain(ref);
      for (const text of [ref, binding.path, binding.remoteId]) {
        expect(contents.includes(text)).toBe(false);
        expect(JSON.stringify(transport.mock.calls)).not.toContain(text);
      }
      const raw = values.get(installationId) ?? "";
      expect(contents.includes(raw)).toBe(false);
      expect(contents.includes(Buffer.from(raw, "base64url"))).toBe(false);
    }
    await vault.put(ref, { generation: 2 });
    expect(await open().read(ref)).toEqual({ generation: 2 });
    await vault.remove(ref);
    await vault.remove(ref);
    await expect(open().read(ref)).rejects.toThrow();
  });

  it("rejects substitution between bindings and tampered records", async () => {
    const { vault, options } = await fixture();
    const folder = join(options.directory, "vault");
    const records = () => readdirSync(folder).filter((name) => name.endsWith(".sealed"));
    await vault.put("one", { file: 1 });
    const first = records()[0] ?? "";
    await vault.put("two", { file: 2 });
    const second = records().find((name) => name !== first) ?? "";
    const bytes = readFileSync(join(folder, first));
    writeFileSync(join(folder, second), bytes);
    await expect(vault.read("two")).rejects.toThrow();
    bytes[0] = (bytes[0] ?? 0) ^ 1;
    writeFileSync(join(folder, first), bytes);
    await expect(vault.read("one")).rejects.toThrow();
  });

  it("refuses missing protection, bad replies and failed read-back without saving plaintext", async () => {
    const { options, vault, transport, store } = await fixture();
    await expect(
      createStorageVault({ directory: options.directory }).put("one", "private"),
    ).rejects.toThrow();
    await expect(
      createStorageVault({ ...options, credentialBrokerUrl: "https://example.invalid" }).key(),
    ).rejects.toThrow();
    expect(transport.mock.calls.length).toBe(0);
    transport.mockResolvedValueOnce(Response.json({ key: "malformed" }));
    await expect(vault.key()).rejects.toThrow();
    store.resolve.mockRejectedValueOnce(new CredentialStoreFailure("unavailable"));
    await expect(vault.put("one", "private")).rejects.toThrow();
    expect(store.set).not.toHaveBeenCalled();
    store.set.mockImplementationOnce(async () => {});
    await expect(vault.key()).rejects.toThrow();
    expect(readdirSync(options.directory)).toEqual([]);
    expect(await vault.key()).toHaveLength(32);
  });

  it("never rotates a missing, changed, malformed or temporarily locked key behind existing data", async () => {
    const { vault, store, installationId, values, open } = await fixture();
    await vault.put("one", { file: 1 });
    const saved = values.get(installationId) ?? "";
    store.resolve.mockRejectedValueOnce(new CredentialStoreFailure("unavailable", "locked"));
    await expect(vault.read("one")).rejects.toThrow();
    values.clear();
    await expect(open().key()).rejects.toThrow();
    values.set(installationId, "bad");
    await expect(open().key()).rejects.toThrow();
    values.set(installationId, randomBytes(32).toString("base64url"));
    await expect(open().put("one", { file: 2 })).rejects.toThrow();
    expect(store.set).toHaveBeenCalledTimes(1);
    values.set(installationId, saved);
    expect(await open().read("one")).toEqual({ file: 1 });
  });

  it.skipIf(process.platform === "win32")(
    "refuses a linked vault directory before writing",
    async () => {
      const { vault, options } = await fixture();
      const elsewhere = fixtureDirectory();
      symlinkSync(elsewhere, join(options.directory, "vault"));
      await expect(vault.put("one", "private")).rejects.toThrow();
      const nested = createStorageVault({
        ...options,
        directory: join(options.directory, "vault", "below", "linked"),
      });
      await expect(nested.key()).rejects.toThrow();
      expect(readdirSync(elsewhere)).toEqual([]);
    },
  );

  it.skipIf(process.platform === "win32")(
    "refuses unsafe permissions without rewriting the record",
    async () => {
      const { vault, options } = await fixture();
      await vault.put("file", { name: "report" });
      const folder = join(options.directory, "vault");
      chmodSync(folder, 0o755);
      await expect(vault.read("file")).rejects.toThrow();
      await expect(vault.put("file", {})).rejects.toThrow();
      chmodSync(folder, 0o700);
      expect(await vault.read("file")).toEqual({ name: "report" });
    },
  );
});
