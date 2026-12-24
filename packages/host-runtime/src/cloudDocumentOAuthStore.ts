import { isDeepStrictEqual } from "node:util";
import { randomBytes, randomUUID } from "node:crypto";
import { Schema } from "effect";
import { CredentialStoreFailure, type CredentialStore } from "./credentialStore";
import { WINDOWS_CREDENTIAL_MAX_BYTES } from "./windowsCredentialStore";
import {
  CloudDocumentCandidates,
  CloudDocumentGrant,
  type CloudDocumentBearer,
  type CloudDocumentConnect,
} from "./cloudDocumentOAuthTypes";
import {
  documentIssuer,
  exchangeDocumentCode,
  type IssuedDocumentToken,
} from "./cloudDocumentOAuthIssuer";

export interface CloudDocumentStorage {
  readonly installationId: string;
  readonly store: CredentialStore;
}
export interface DocumentOptions extends CloudDocumentStorage {
  readonly platform: NodeJS.Platform;
  readonly fetch: typeof fetch;
  readonly now: () => number;
}
const id = CloudDocumentGrant.fields.connectionId;
// Both lists together must fit in one atomic Credential Manager blob.
const maxConnections = 64;
const Ids = Schema.Array(id).check(Schema.isMaxLength(maxConnections));
const Index = Schema.Struct({ active: Ids, retired: Ids });
type Index = typeof Index.Type;

function missing(error: unknown) {
  return error instanceof CredentialStoreFailure && error.category === "missing";
}
const Stored = Schema.Struct({
  installationId: id,
  grant: CloudDocumentGrant,
  selection: CloudDocumentCandidates,
  nonce: Schema.optional(Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9_-]{43}$/))),
  refreshToken: Schema.String.check(Schema.isPattern(/^[!-~]{1,16384}$/)),
});
interface Session {
  readonly grant: CloudDocumentGrant;
  readonly controller: AbortController;
  token?: { readonly accessToken: string; readonly expiresAt: number };
  renewal?: Promise<CloudDocumentBearer | undefined>;
}

export function createDocumentGrantStore({
  store,
  installationId,
  fetch,
  now,
  platform,
}: DocumentOptions) {
  const sessions = new Map<string, Session>();
  // Retirement is immediate. Keep ownership here until the store has recorded
  // that this id can only be deleted, never restored or refreshed.
  const retiring = new Set<string>();
  let cleanupPending = false;
  let closed = false;
  // Keychain and Secret Service cannot list by purpose. Maintain one private
  // index for this installation. Serialize index changes, never issuer calls.
  let queue = Promise.resolve();
  function serialize<T>(action: () => Promise<T>): Promise<T> {
    const job = queue.then(action);
    queue = job.then(
      () => undefined,
      () => undefined,
    );
    return job;
  }
  async function readIndex(): Promise<Index> {
    try {
      const value: unknown = JSON.parse(await store.resolve(installationId));
      const index = Schema.decodeUnknownSync(Index, { onExcessProperty: "error" })(
        Array.isArray(value) ? { active: value, retired: [] } : value,
      );
      const ids = [...index.active, ...index.retired];
      if (
        ids.length > maxConnections ||
        ids.includes(installationId) ||
        new Set(ids).size !== ids.length
      )
        throw new CredentialStoreFailure("invalid");
      return index;
    } catch (error) {
      if (missing(error)) return { active: [], retired: [] };
      throw error;
    }
  }
  function writeIndex(index: Index) {
    return store.set(installationId, JSON.stringify(index));
  }
  // Only called on the store queue. A failed deletion leaves the id on the
  // durable retirement list for the next use of this installation.
  async function reconcileIndex(): Promise<Index> {
    const pending = new Set(retiring);
    let current = await readIndex();
    const withdrawn = current.active.filter((key) => pending.has(key));
    if (withdrawn.length > 0) {
      current = {
        active: current.active.filter((key) => !pending.has(key)),
        retired: [...current.retired, ...withdrawn],
      };
      await writeIndex(current);
    }
    for (const key of pending) retiring.delete(key);
    const retry: string[] = [];
    for (const key of current.retired) {
      try {
        await store.delete(key);
      } catch (error) {
        // Some stores report a generic failure when a previous attempt
        // already removed the item. Never drop ownership on an ambiguous read.
        if (!missing(error) && (await store.has(key).catch(() => true))) retry.push(key);
      }
    }
    cleanupPending = retry.length > 0;
    if (retry.length === current.retired.length) return current;
    const cleaned = { active: current.active, retired: retry };
    // Even if compacting the index fails, retirement was already durable.
    await writeIndex(cleaned).catch(() => undefined);
    return cleaned;
  }
  async function read(connectionId: string) {
    const row = Schema.decodeUnknownSync(Stored, { onExcessProperty: "error" })(
      JSON.parse(await store.resolve(connectionId)),
    );
    const grant = row.grant;
    const issuer = documentIssuer(grant);
    if (
      row.installationId !== installationId ||
      grant.connectionId !== connectionId ||
      !grant.offline ||
      grant.candidates !== undefined ||
      !issuer ||
      issuer.tenant !== grant.tenant ||
      grant.scopes.join(" ") !== issuer.scopes.join(" ") ||
      (grant.route === "microsoft") !== (row.nonce !== undefined) ||
      grant.picker !== Boolean(row.selection.length)
    )
      return;
    return {
      grant: { ...grant, ...(grant.picker ? { candidates: row.selection } : {}) },
      refreshToken: row.refreshToken,
      ...(row.nonce ? { nonce: row.nonce } : {}),
    };
  }
  function encodedGrant(
    grant: CloudDocumentGrant,
    refreshToken: string,
    nonce: string | undefined,
  ) {
    const { candidates, ...binding } = grant;
    // Selection is a list of candidates for the adapter, never OAuth authority.
    const value = JSON.stringify({
      installationId,
      grant: binding,
      selection: candidates ?? [],
      refreshToken,
      nonce,
    });
    // Check the complete UTF-8 item before writing even the reservation. The
    // actual token size is only known after exchange (and can change on rotation).
    if (platform === "win32" && Buffer.byteLength(value) > WINDOWS_CREDENTIAL_MAX_BYTES) return;
    return value;
  }
  async function restore(connectionId: string): Promise<Session | undefined> {
    if (closed || retiring.has(connectionId)) return;
    const row = await read(connectionId);
    const existing = sessions.get(connectionId);
    if (!row || (existing && !isDeepStrictEqual(existing.grant, row.grant)))
      throw new CredentialStoreFailure("invalid");
    if (closed || retiring.has(connectionId)) return;
    if (existing) return existing;
    const session = { grant: row.grant, controller: new AbortController() };
    sessions.set(connectionId, session);
    return session;
  }
  function forget(connectionId: string) {
    sessions.get(connectionId)?.controller.abort();
    sessions.delete(connectionId);
  }
  async function list(): Promise<readonly CloudDocumentGrant[] | undefined> {
    return serialize(async () => {
      if (closed) return;
      const current = await reconcileIndex();
      const absent = new Set<string>();
      for (const key of current.active) {
        try {
          if (!(await restore(key))) return;
        } catch (error) {
          if (!missing(error)) throw error;
          absent.add(key);
        }
      }
      if (absent.size > 0)
        await writeIndex({
          active: current.active.filter((key) => !absent.has(key)),
          retired: current.retired,
        });
      if (closed || retiring.size > 0) return;
      // A failed lookup anywhere makes the whole snapshot unavailable. Only
      // confirmed absence or local expiry can remove a caller's binding.
      for (const [key, session] of sessions) {
        if (
          session.grant.offline
            ? absent.has(key) || !current.active.includes(key)
            : (session.token?.expiresAt ?? 0) <= now()
        )
          forget(key);
      }
      return [...sessions.values()].map((session) => session.grant);
    }).catch(() => undefined);
  }
  function prepare(
    input: CloudDocumentConnect,
    issued: IssuedDocumentToken,
    candidates: readonly string[],
  ): CloudDocumentGrant | undefined {
    const issuer = documentIssuer(input);
    if (!issuer || closed || issued.expiresAt <= now()) return;
    return {
      route: input.route,
      service: input.service,
      permission: input.permission,
      picker: input.picker,
      offline: input.offline,
      clientId: input.clientId,
      ...(issuer.tenant ? { tenant: issuer.tenant } : {}),
      ...(input.picker ? { candidates } : {}),
      account: issued.account,
      scopes: issuer.scopes,
      connectionId: randomUUID(),
      generation: randomBytes(6).readUIntBE(0, 6) + 1,
    };
  }
  function connect(grant: CloudDocumentGrant, issued: IssuedDocumentToken, signal: AbortSignal) {
    return serialize(async () => {
      if (closed || signal.aborted || issued.expiresAt <= now() || issued.account !== grant.account)
        return;
      if (grant.offline) {
        if (!issued.refreshToken) return;
        const value = encodedGrant(grant, issued.refreshToken, issued.nonce);
        if (value === undefined) return;
        const current = await reconcileIndex();
        if (
          current.active.length + current.retired.length >= maxConnections ||
          closed ||
          signal.aborted
        )
          return;
        // Reserve cleanup ownership before the secret exists. A crash, abort or
        // failed activation can now leave only an entry marked for deletion.
        await writeIndex({
          active: current.active,
          retired: [...current.retired, grant.connectionId],
        });
        let committed = false;
        try {
          if (closed || signal.aborted) return;
          await store.set(grant.connectionId, value);
          if (closed || signal.aborted) return;
          await writeIndex({
            active: [...current.active, grant.connectionId],
            retired: current.retired,
          });
          if (closed || signal.aborted) return;
          committed = true;
        } finally {
          if (!committed) {
            retiring.add(grant.connectionId);
            await reconcileIndex().catch(() => undefined);
          }
        }
      }
      sessions.set(grant.connectionId, {
        grant,
        controller: new AbortController(),
        token: { accessToken: issued.accessToken, expiresAt: issued.expiresAt },
      });
      return grant;
    }).catch(() => undefined);
  }
  function disconnect(connectionId: string): Promise<boolean> {
    const session = sessions.get(connectionId);
    forget(connectionId);
    if (session && !session.grant.offline) return Promise.resolve(true);
    retiring.add(connectionId);
    // Idempotent across lost replies. False tells the host to retain its
    // cleanup reference until deletion or absence has been confirmed.
    return serialize(reconcileIndex).then(
      (current) => !current.retired.includes(connectionId),
      () => false,
    );
  }
  async function renew(session: Session): Promise<CloudDocumentBearer | undefined> {
    const { grant, controller } = session;
    const signal = controller.signal;
    const issuer = documentIssuer(grant);
    if (!grant.offline || !issuer) {
      await disconnect(grant.connectionId);
      return;
    }
    const stored = await read(grant.connectionId);
    if (!stored || signal.aborted || !isDeepStrictEqual(stored.grant, grant)) return;
    const response = await exchangeDocumentCode({ fetch, now, signal }, grant, issuer, stored);
    if (signal.aborted) return;
    if (response.kind === "invalid") {
      await disconnect(grant.connectionId);
      return;
    }
    if (response.kind !== "issued" || !response.refreshToken) return;
    const rotated = response.refreshToken;
    if (rotated !== stored.refreshToken) {
      const value = encodedGrant(grant, rotated, response.nonce);
      if (value === undefined) return;
      await serialize(async () => {
        if (!signal.aborted) await store.set(grant.connectionId, value);
      });
    }
    if (signal.aborted || response.expiresAt <= now()) return;
    session.token = { accessToken: response.accessToken, expiresAt: response.expiresAt };
    return { ...grant, accessToken: response.accessToken };
  }
  async function access(
    connectionId: string,
    generation: number,
  ): Promise<CloudDocumentBearer | undefined> {
    if (closed || retiring.has(connectionId)) return;
    const session =
      sessions.get(connectionId) ??
      (await serialize(async () =>
        (await reconcileIndex()).active.includes(connectionId) ? restore(connectionId) : undefined,
      ).catch(() => undefined));
    if (!session || session.grant.generation !== generation || session.controller.signal.aborted)
      return;
    if (session.token && session.token.expiresAt > now() + (session.grant.offline ? 30_000 : 0)) {
      return { ...session.grant, accessToken: session.token.accessToken };
    }
    session.renewal ??= renew(session)
      .catch(() => undefined)
      .finally(() => {
        delete session.renewal;
      });
    const result = await session.renewal;
    return session.controller.signal.aborted ? undefined : result;
  }
  async function close() {
    closed = true;
    for (const session of sessions.values()) session.controller.abort();
    sessions.clear();
    await queue;
    if (retiring.size > 0 || cleanupPending) await serialize(reconcileIndex).catch(() => undefined);
  }
  return { prepare, connect, list, access, disconnect, close };
}
