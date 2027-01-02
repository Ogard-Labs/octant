import { Schema } from "effect";
import {
  type StorageOnlineSetup,
  WebDavStorageSetup,
  S3StorageSetup,
  DropboxStorageSetup,
} from "@octant/contracts/storage-online";
import { dropbox, type DropboxSession, type DropboxProof } from "./dropbox";
import { archive } from "./archive";
import { jottacloud, type JottaSession } from "./jottacloud";
import { webdav } from "./webdav";
import { operation, requireStorage, type Transport, type Item } from "./transport";

export interface OnlineVault {
  readonly read: (ref: string) => Promise<unknown>;
  readonly put: (ref: string, value: unknown) => Promise<void>;
  readonly remove: (ref: string) => Promise<void>;
}
const credentials = Schema.Union([
  Schema.Struct({
    provider: Schema.Literal("jottacloud"),
    mount: Schema.Literals(["Sync", "Archive"]),
    root: Schema.String,
    username: Schema.NonEmptyString,
    refresh: Schema.NonEmptyString,
  }),
  Schema.Struct({
    ...DropboxStorageSetup.fields,
    remember: Schema.Literal(true),
    account: Schema.NonEmptyString,
    namespace: Schema.NonEmptyString,
    refresh: Schema.NonEmptyString,
  }),
  Schema.Struct({ ...WebDavStorageSetup.fields, rootIdentity: Schema.NonEmptyString }),
  S3StorageSetup,
]);
const selections = Schema.Array(
  Schema.Tuple([
    Schema.String,
    Schema.Struct({
      key: Schema.String,
      name: Schema.String,
      folder: Schema.Literal(false),
      canEdit: Schema.Boolean,
      identity: Schema.optional(Schema.String),
      parent: Schema.optional(Schema.String),
    }),
  ]),
).check(Schema.isMaxLength(1024));
export function accounts(vault?: OnlineVault, transport?: Transport) {
  const generations = new Map<string, AbortController>();
  const records = new Map<string, Map<string, Item>>();
  const writes = new Map<string, Promise<void>>();
  const ref = (id: string) => "storage-credentials-" + id;
  const itemRef = (id: string) => "storage-items-" + id;
  const readSelections = async (id: string) =>
    Schema.decodeUnknownSync(selections, { onExcessProperty: "error" })(
      await vault?.read(itemRef(id)),
    );
  async function serialize(id: string, action: () => Promise<void>) {
    const task = (writes.get(id) ?? Promise.resolve()).then(action, action);
    writes.set(id, task);
    try {
      await task;
    } finally {
      if (writes.get(id) === task) writes.delete(id);
    }
  }
  function stop(id: string) {
    generations.get(id)?.abort();
    generations.delete(id);
    records.delete(id);
  }
  return {
    stop,
    async open(id: string, input?: StorageOnlineSetup, signal?: AbortSignal, proof?: DropboxProof) {
      requireStorage(!generations.has(id));
      const owner = new AbortController();
      generations.set(id, owner);
      const deadline = AbortSignal.timeout(30_000);
      const io = operation(
        AbortSignal.any([owner.signal, deadline, ...(signal ? [signal] : [])]),
        () => true,
        transport,
      );
      let initialized = false;
      try {
        const setup =
          input ??
          Schema.decodeUnknownSync(credentials, { onExcessProperty: "error" })(
            await vault?.read(ref(id)),
          );
        requireStorage(setup);
        const items = new Map<string, Item>(input ? [] : await readSelections(id));
        const creating = !!input;
        const remember = !input || ("remember" in input && input.remember === true);
        requireStorage(io.live() && (!remember || vault));
        const save = async (value: StorageOnlineSetup | JottaSession | DropboxSession) => {
          if (!remember) return;
          await serialize(id, async () => {
            requireStorage(vault && !owner.signal.aborted);
            if (creating && !records.has(id)) {
              initialized = true;
              await vault.put(itemRef(id), []);
              requireStorage(io.live() && !owner.signal.aborted);
            }
            await vault.put(ref(id), value);
            requireStorage(!owner.signal.aborted);
            records.set(id, items);
          });
        };
        const location =
          setup.provider === "jottacloud"
            ? await jottacloud(io, setup, save)
            : setup.provider === "dropbox"
              ? await dropbox(io, setup, proof, save)
              : setup.provider === "webdav"
                ? await webdav(io, setup, save)
                : setup.provider === "s3"
                  ? archive(setup)
                  : undefined;
        requireStorage(location && io.live());
        if (!input && setup.provider !== "jottacloud" && remember) records.set(id, items);
        if (input?.provider === "s3") await save(input);
        requireStorage(io.live());
        return { provider: setup.provider, location, items };
      } catch (error) {
        if (generations.get(id) === owner) stop(id);
        // Discard only the new connection that failed admission. A failed
        // refresh must leave the existing account available for recovery.
        if (initialized && vault)
          await serialize(id, async () => {
            await Promise.all([vault.remove(ref(id)), vault.remove(itemRef(id))]);
          });
        throw error;
      }
    },
    async item(id: string, key: string, item?: Item) {
      if (!vault) return;
      await serialize(id, async () => {
        const record = records.get(id);
        if (!record) {
          if (item || generations.has(id)) return;
          const saved = await readSelections(id);
          await vault.put(
            itemRef(id),
            saved.filter(([ref]) => ref !== key),
          );
          return;
        }
        const items = new Map(record);
        if (item) items.set(key, item);
        else items.delete(key);
        requireStorage(items.size <= 1024);
        await vault.put(itemRef(id), [...items]);
        if (item) record.set(key, item);
        else record.delete(key);
      });
    },
    async remove(id: string) {
      stop(id);
      if (vault)
        await serialize(id, async () => {
          await Promise.all([vault.remove(ref(id)), vault.remove(itemRef(id))]);
        });
    },
    close() {
      for (const id of generations.keys()) stop(id);
    },
  };
}
