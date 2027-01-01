import { randomUUID } from "node:crypto";
import { Schema } from "effect";
import { StorageOnlineSetup } from "@octant/contracts/storage-online";
import { CLOUD_DOCUMENT_MAX_BYTES } from "@octant/contracts/cloud-documents";
import { createCloudDocumentBroker } from "../../documents/cloudDocumentBroker";
import { accounts, type OnlineVault } from "./sessions";
import { signIn } from "./signIn";
import {
  operation,
  requireStorage,
  segment,
  digest,
  StorageOnlineFailure,
  type Transport,
  type Item,
  type Location,
  type IO,
} from "./transport";

export { StorageOnlineFailure };
interface Options {
  readonly vault?: OnlineVault | undefined;
  readonly credentialBrokerUrl?: string | undefined;
  readonly credentialBrokerToken?: string | undefined;
  readonly transport?: Transport;
}

interface Cursor {
  readonly folderRef: string | undefined;
  readonly expires: number;
  readonly page: number;
  readonly rest: readonly Item[];
  readonly next?: string;
}
interface Active {
  readonly location: Location;
  readonly remembered: boolean;
  readonly controller: AbortController;
  readonly items: Map<string, Item>;
  readonly refs: Map<string, string>;
  readonly cursors: Map<string, Cursor>;
}

function issue(active: Active, item: Item, savedRef?: string) {
  const key = JSON.stringify([
    item.key,
    item.identity,
    item.parent,
    item.anchor,
    item.name,
    item.folder,
    item.canEdit,
  ]);
  const ref = savedRef ?? active.refs.get(key) ?? randomUUID();
  requireStorage(active.items.has(ref) || active.items.size < 16_000);
  active.refs.set(key, ref);
  active.items.set(ref, item);
  return { ref, name: item.name, folder: item.folder, canEdit: item.canEdit };
}
function selected(active: Active, ref: string, folder: boolean) {
  const item = active.items.get(ref);
  requireStorage(item && item.folder === folder);
  return item;
}

async function protect<T>(
  run: () => Promise<T>,
  stage: "read" | "write" | "verify" | (() => "preflight" | "write") = "read",
): Promise<T> {
  try {
    return await run();
  } catch (error) {
    const phase = typeof stage === "function" ? stage() : stage;
    if (
      error instanceof StorageOnlineFailure &&
      (phase === "read" ||
        (phase === "preflight" && error.reason !== "unconfirmed") ||
        (phase === "write" && (error.reason === "conflict" || error.rejectedWrite)))
    )
      throw error;
    throw new StorageOnlineFailure(
      phase === "read" || phase === "preflight" ? "unavailable" : "unconfirmed",
    );
  }
}

// Private to one local owner. A credential never doubles as a file reference.
// Losing a session invalidates all references, cursors and outstanding reads.
export function createStorageOnline(options: Options = {}) {
  const active = new Map<string, Active>();
  let closed = false;
  let connecting = 0;
  async function reserve<T>(run: () => Promise<T>) {
    requireStorage(!closed && active.size + connecting < 32);
    connecting++;
    try {
      return await run();
    } finally {
      connecting--;
    }
  }
  const broker =
    options.credentialBrokerUrl && options.credentialBrokerToken
      ? createCloudDocumentBroker({
          baseUrl: options.credentialBrokerUrl,
          token: options.credentialBrokerToken,
        })
      : undefined;
  const saved = accounts(options.vault, options.transport);
  const oauth = signIn(
    async (id, setup, signal, proof) => (await saved.open(id, setup, signal, proof)).location,
    broker,
    options.transport,
  );
  function install(
    provider: StorageOnlineSetup["provider"],
    location: Location,
    id: string = randomUUID(),
    remembered = false,
  ) {
    if (closed || active.size >= 32) {
      location.close?.();
      throw new StorageOnlineFailure();
    }
    active.set(id, {
      location,
      remembered,
      controller: new AbortController(),
      items: new Map(),
      refs: new Map(),
      cursors: new Map(),
    });
    return {
      id,
      provider,
      label: location.label,
      canCreate: location.canCreate,
      remember: remembered,
    };
  }
  function use<T>(
    id: string,
    run: (io: IO, entry: Active) => Promise<T>,
    authorized: () => boolean = () => true,
    mutation = false,
  ) {
    return protect(async () => {
      const entry = active.get(id);
      requireStorage(entry, "reconnect");
      const io = operation(
        AbortSignal.any([entry.controller.signal, AbortSignal.timeout(30_000)]),
        authorized,
        options.transport,
      );
      requireStorage(io.live());
      const result = await run(io, entry);
      requireStorage(io.live(), mutation ? "unconfirmed" : "refused");
      return result;
    });
  }
  function disconnect(id: string) {
    const current = active.get(id);
    active.delete(id);
    current?.controller.abort();
    current?.location.close?.();
  }
  return {
    async connect(input: StorageOnlineSetup, signal?: AbortSignal) {
      return protect(() =>
        reserve(async () => {
          const setup = Schema.decodeUnknownSync(StorageOnlineSetup, { onExcessProperty: "error" })(
            input,
          );
          const id = randomUUID();
          const { provider, location } = await saved.open(id, setup, signal);
          return install(provider, location, id, "remember" in setup && !!setup.remember);
        }),
      );
    },
    restore: (id: string) =>
      protect(() =>
        reserve(async () => {
          requireStorage(!active.has(id) && /^[a-f0-9-]{36}$/.test(id));
          const restored = await saved.open(id);
          const profile = install(restored.provider, restored.location, id, true);
          const entry = active.get(id);
          requireStorage(entry);
          for (const [ref, item] of restored.items) issue(entry, item, ref);
          return profile;
        }),
      ),
    start: (setup: StorageOnlineSetup, windowId: string) =>
      protect(async () => {
        requireStorage(
          !closed &&
            active.size + connecting < 32 &&
            (!("remember" in setup) || !setup.remember || options.vault),
        );
        return oauth.start(
          Schema.decodeUnknownSync(StorageOnlineSetup, { onExcessProperty: "error" })(setup),
          windowId,
        );
      }),
    finish: (attemptId: string, windowId: string) =>
      protect(() =>
        reserve(async () => {
          const ready = await oauth.finish(attemptId, windowId);
          return ready
            ? install(ready.provider, ready.location, ready.id, ready.remember)
            : undefined;
        }),
      ),
    cancel: oauth.cancel,
    async disconnect(id: string) {
      const known = active.get(id);
      disconnect(id);
      if (known && !known.remembered) saved.stop(id);
      else await saved.remove(id);
    },
    close() {
      closed = true;
      for (const id of active.keys()) disconnect(id);
      saved.close();
      oauth.close();
    },
    targetKey(id: string, ref: string) {
      const entry = active.get(id);
      requireStorage(entry);
      const item = selected(entry, ref, false);
      return digest(JSON.stringify([entry.location.accountKey, item.identity ?? item.key]));
    },
    rememberItem(id: string, ref: string) {
      return use(id, async (_io, entry) => saved.item(id, ref, selected(entry, ref, false)));
    },
    forgetItem(id: string, ref: string) {
      if (active.get(id)?.remembered === false) return Promise.resolve();
      return saved.item(id, ref);
    },
    list(id: string, folderRef?: string, cursor?: string, authorized?: () => boolean) {
      return use(
        id,
        async (io, entry) => {
          const folder = folderRef === undefined ? undefined : selected(entry, folderRef, true);
          for (const [key, value] of entry.cursors)
            if (value.expires <= Date.now()) entry.cursors.delete(key);
          const more = cursor === undefined ? undefined : entry.cursors.get(cursor);
          if (cursor !== undefined) {
            requireStorage(more && more.folderRef === folderRef);
            entry.cursors.delete(cursor);
          }
          const page = more?.page ?? 1;
          const { items, next } = more?.rest.length
            ? { items: more.rest, next: more.next }
            : await entry.location.list(io, folder, more?.next);
          requireStorage(io.live() && items.length <= 1600 && (!next || next.length <= 4096));
          const visible = items.slice(0, 100).map((item) => issue(entry, item));
          if (items.length <= 100 && !next) return { items: visible };
          requireStorage(page < 16 && entry.cursors.size < 64);
          const key = randomUUID();
          entry.cursors.set(key, {
            folderRef,
            page: page + 1,
            expires: Date.now() + 120_000,
            rest: items.slice(100),
            ...(next ? { next } : {}),
          });
          return { items: visible, cursor: key };
        },
        authorized,
      );
    },
    read: (id: string, ref: string, authorized?: () => boolean) =>
      use(
        id,
        async (io, entry) => {
          const item = selected(entry, ref, false);
          const file = await entry.location.read(io, item);
          // The writer lock covers the whole document, but a receipt must
          // prove the particular paragraph or shape the person selected.
          return {
            ...file,
            ...(item.anchor
              ? { regionKey: digest(JSON.stringify([item.native, item.anchor])) }
              : {}),
          };
        },
        authorized,
      ),
    replace(
      id: string,
      ref: string,
      revision: string,
      input: Uint8Array,
      authorized: () => boolean,
      onDispatch?: () => void,
    ) {
      return use(
        id,
        async (io, entry) => {
          const item = selected(entry, ref, false);
          const { location } = entry;
          const replace = location.replace;
          requireStorage(replace && item.canEdit && input.length <= CLOUD_DOCUMENT_MAX_BYTES);
          const bytes = Buffer.from(input);
          const before = await location.read(io, item);
          requireStorage(before.revision === revision && before.canEdit, "conflict");
          requireStorage(io.live());
          // The adapter can still be checking identity, authority or a revision.
          // Only an attempted write can leave the original in an unknown state.
          let dispatched = false;
          const receipt = await protect(
            () =>
              replace(io, item, revision, bytes, () => {
                requireStorage(!dispatched);
                onDispatch?.();
                dispatched = true;
              }),
            () => (dispatched ? "write" : "preflight"),
          );
          requireStorage(dispatched, "unavailable");
          return protect(async () => {
            requireStorage(io.live() && receipt !== revision);
            const after = await location.read(io, item);
            requireStorage(io.live() && after.revision === receipt && bytes.equals(after.bytes));
            return after;
          }, "verify");
        },
        authorized,
        true,
      );
    },
    audience: (id: string, folderRef?: string) =>
      use(id, async (io, entry) =>
        entry.location.audience?.(
          io,
          folderRef === undefined ? undefined : selected(entry, folderRef, true),
        ),
      ),
    create(
      id: string,
      folderRef: string | undefined,
      name: string,
      input: Uint8Array,
      authorized: () => boolean,
      expectedAudience?: string,
      mayVerify = authorized,
    ) {
      let dispatched = false;
      return use(
        id,
        async (io, entry) => {
          const folder = folderRef === undefined ? undefined : selected(entry, folderRef, true);
          const { location } = entry;
          const create = location.create;
          requireStorage(
            create &&
              location.canCreate &&
              (!location.archiveOnly || expectedAudience !== undefined) &&
              input.length <= CLOUD_DOCUMENT_MAX_BYTES,
          );
          segment(name);
          const bytes = Buffer.from(input);
          const audience = async () =>
            expectedAudience === undefined ||
            (expectedAudience.length > 0 &&
              (await location.audience?.(io, folder)) === expectedAudience);
          requireStorage((await audience()) && io.live());
          const { item, revision } = await protect(
            () =>
              create(io, folder, name, bytes, () => {
                requireStorage(!dispatched && io.live());
                dispatched = true;
              }),
            () => (dispatched ? "write" : "preflight"),
          );
          requireStorage(dispatched, "unconfirmed");
          return protect(async () => {
            requireStorage(io.live() && !item.folder && item.name === name);
            const verified = await location.read(io, item);
            requireStorage(
              verified.revision === revision &&
                bytes.equals(verified.bytes) &&
                (await audience()) &&
                io.live(),
            );
            return { ref: issue(entry, item).ref, revision };
          }, "verify");
        },
        // Only read-back of an already dispatched create can outlive the
        // sending rule. Disconnects and timeouts still cancel the operation.
        () => (dispatched ? mayVerify() : authorized()),
        true,
      );
    },
  };
}
export type StorageOnline = ReturnType<typeof createStorageOnline>;
