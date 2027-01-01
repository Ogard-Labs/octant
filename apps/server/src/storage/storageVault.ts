import { CLOUD_DOCUMENT_MAX_BYTES } from "@octant/contracts/cloud-documents";
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  hkdfSync,
  randomBytes,
  randomUUID,
} from "node:crypto";
import {
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  realpathSync,
  readSync,
  renameSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
  type Stats,
} from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { noteIssuedSecret } from "../process/secretRedaction";
import { makeStorageAccountCredentialBrokerClient } from "../providers/credentialBrokerClient";
import { parseCredentialBrokerConfig } from "../serverConfig";

interface Options {
  readonly directory: string;
  readonly credentialBrokerUrl?: string | undefined;
  readonly credentialBrokerToken?: string | undefined;
}

const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const MAX_RECORD_BYTES = CLOUD_DOCUMENT_MAX_BYTES + NONCE_BYTES + TAG_BYTES;
const ACCOUNT_PREFIX = "storage-credentials-";

// A filesystem or decoder error can include a path or part of the private
// record. Callers only need to know that protected storage could not be used.
function unavailable() {
  return new Error("Private storage is unavailable on this computer.");
}

async function protect<T>(action: () => T | Promise<T>): Promise<T> {
  try {
    return await action();
  } catch {
    throw unavailable();
  }
}

function checkOwner(entry: Stats) {
  // On Windows the native host owns and checks the profile's private ACL.
  if (
    process.platform !== "win32" &&
    (entry.uid !== process.getuid?.() || (entry.mode & 0o077) !== 0)
  )
    throw unavailable();
}

function readPrivate(path: string, limit: number): Buffer {
  const entry = lstatSync(path);
  if (!entry.isFile() || entry.nlink !== 1 || entry.size > limit) throw unavailable();
  checkOwner(entry);
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const opened = fstatSync(fd);
    if (opened.dev !== entry.dev || opened.ino !== entry.ino || opened.size !== entry.size)
      throw unavailable();
    const data = Buffer.alloc(entry.size);
    if (readSync(fd, data) !== data.length) throw unavailable();
    return data;
  } finally {
    closeSync(fd);
  }
}

function publish(folder: string, path: string, bytes: Buffer) {
  const temp = join(folder, randomUUID() + ".tmp");
  const fd = openSync(temp, "wx", 0o600);
  try {
    try {
      writeFileSync(fd, bytes);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(temp, path);
  } catch (error) {
    unlinkSync(temp);
    throw error;
  }
}

// Publish the directory and its key check together. An interrupted first
// write must not leave a vault that looks as if its key check disappeared.
function initialize(parent: string, folder: string, fingerprint: Buffer) {
  mkdirSync(parent, { recursive: true, mode: 0o700 });
  const staging = mkdtempSync(join(parent, ".vault-"));
  const marker = join(staging, "key-id");
  try {
    writeFileSync(marker, fingerprint, { flag: "wx", mode: 0o600, flush: true });
    renameSync(staging, folder);
  } catch (error) {
    if (lstatSync(marker, { throwIfNoEntry: false })) unlinkSync(marker);
    rmdirSync(staging);
    throw error;
  }
}

function requireBroker(options: Options) {
  const broker = parseCredentialBrokerConfig(
    options.credentialBrokerUrl,
    options.credentialBrokerToken,
  );
  if (!broker) throw unavailable();
  return broker;
}

async function brokerKey(options: Options, create: boolean) {
  const broker = requireBroker(options);
  const response = await fetch(new URL("/v1/storage-vault/key", broker.url), {
    method: "POST",
    redirect: "error",
    headers: {
      "content-type": "application/json",
      "x-octant-credential-broker-token": broker.token,
    },
    body: JSON.stringify({ create }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw unavailable();
  const result: unknown = await response.json();
  if (
    !result ||
    typeof result !== "object" ||
    Object.keys(result).length !== 1 ||
    !("key" in result) ||
    typeof result.key !== "string" ||
    !/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/.test(result.key)
  )
    throw unavailable();
  noteIssuedSecret(result.key);
  return Buffer.from(result.key, "base64url");
}

/** Host-only JSON bindings. The caller supplies a private host directory, never a selected folder. */
export function createStorageVault(options: Options) {
  const folder = join(options.directory, "vault");
  const checkPath = join(folder, "key-id");
  // In particular, an unlink must follow a put still waiting for the broker.
  const changes = new Map<string, Promise<void>>();
  async function change(ref: string, action: () => void | Promise<void>) {
    const previous = changes.get(ref);
    const run = () => protect(action);
    const current = previous ? previous.then(run, run) : run();
    changes.set(ref, current);
    try {
      await current;
    } finally {
      if (changes.get(ref) === current) changes.delete(ref);
    }
  }

  function exists() {
    if (!isAbsolute(options.directory)) throw unavailable();
    const parent = lstatSync(options.directory, { throwIfNoEntry: false });
    let base = options.directory;
    if (!parent) {
      while (base !== dirname(base)) {
        base = dirname(base);
        if (lstatSync(base, { throwIfNoEntry: false })) break;
      }
    }
    if (realpathSync.native(base) !== resolve(base)) throw unavailable();
    if (!parent) return false;
    if (!parent.isDirectory()) throw unavailable();
    const entry = lstatSync(folder, { throwIfNoEntry: false });
    if (!entry) return false;
    if (!entry.isDirectory()) throw unavailable();
    checkOwner(entry);
    return true;
  }

  // Pin only a digest. Once initialized, a missing or replaced key must
  // never silently start another history or overwrite an existing binding.
  async function derive(purpose: "history" | "binding", provision: boolean) {
    const create = provision && !exists();
    const root = await brokerKey(options, create);
    try {
      const fingerprint = createHash("sha256").update(root).digest();
      if (!exists()) {
        if (!create) throw unavailable();
        initialize(options.directory, folder, fingerprint);
      }
      if (!readPrivate(checkPath, fingerprint.length).equals(fingerprint)) throw unavailable();
      return Buffer.from(
        hkdfSync("sha256", root, "", "octant.storage.vault." + purpose + ".v1", 32),
      );
    } finally {
      root.fill(0);
    }
  }

  // The account adapter separates opted-in sign-ins from the larger file
  // selections. Even a malformed credential ref must never fall back to disk.
  function record(ref: string) {
    if (!ref) throw unavailable();
    if (ref.startsWith(ACCOUNT_PREFIX)) {
      return {
        kind: "account" as const,
        store: makeStorageAccountCredentialBrokerClient(requireBroker(options)),
        id: ref.slice(ACCOUNT_PREFIX.length),
      };
    }
    const aad = Buffer.from(JSON.stringify(["octant.storage.binding.v1", ref]));
    const name = createHash("sha256").update(aad).digest("hex");
    return { kind: "binding" as const, aad, path: join(folder, name + ".sealed") };
  }

  return {
    key: (): Promise<Uint8Array> => protect(() => derive("history", true)),
    put: (ref: string, value: unknown): Promise<void> =>
      change(ref, async () => {
        const target = record(ref);
        const json = JSON.stringify(value);
        if (json === undefined || Buffer.byteLength(json) > CLOUD_DOCUMENT_MAX_BYTES)
          throw unavailable();
        if (target.kind === "account") return target.store.set(target.id, json);
        const { aad, path } = target;
        const key = await derive("binding", true);
        const nonce = randomBytes(NONCE_BYTES);
        const cipher = createCipheriv("aes-256-gcm", key, nonce);
        cipher.setAAD(aad);
        publish(
          folder,
          path,
          Buffer.concat([nonce, cipher.update(json, "utf8"), cipher.final(), cipher.getAuthTag()]),
        );
      }),
    read: (ref: string): Promise<unknown> =>
      protect(async () => {
        await changes.get(ref);
        const target = record(ref);
        if (target.kind === "account") return JSON.parse(await target.store.resolve(target.id));
        const { aad, path } = target;
        if (!exists() || !lstatSync(path, { throwIfNoEntry: false })?.isFile()) throw unavailable();
        const key = await derive("binding", false);
        const bytes = readPrivate(path, MAX_RECORD_BYTES);
        if (bytes.length <= NONCE_BYTES + TAG_BYTES) throw unavailable();
        const decipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, NONCE_BYTES), {
          authTagLength: TAG_BYTES,
        });
        decipher.setAAD(aad);
        decipher.setAuthTag(bytes.subarray(-TAG_BYTES));
        const data = decipher.update(bytes.subarray(NONCE_BYTES, -TAG_BYTES));
        return JSON.parse(Buffer.concat([data, decipher.final()]).toString("utf8"));
      }),
    // Purging local bindings must work even when the credential store is locked.
    remove: (ref: string): Promise<void> =>
      change(ref, () => {
        const target = record(ref);
        if (target.kind === "account") return target.store.delete(target.id);
        const { path } = target;
        if (exists() && lstatSync(path, { throwIfNoEntry: false })) unlinkSync(path);
      }),
  };
}
