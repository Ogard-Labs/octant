import { randomUUID } from "node:crypto";
import { Schema } from "effect";
import type {
  StorageRecipient,
  StorageCommand,
  StorageProfile,
  StorageResult,
} from "@octant/contracts/storage";
import { storageCopyName } from "@octant/domain/storage";
import type { ArtifactStoragePort } from "../canvas/artifactStoragePort";
import {
  listLocal,
  readLocal,
  pinLocalRoot,
  pinLocalChild,
  writeLocal,
  LocalStorageError,
  type LocalRevision,
  type LocalRoot,
} from "./local/localStorage";
import { StorageOnlineFailure, type StorageOnline } from "./providers";
import { digest, type StorageJournal } from "./storageJournal";
import type { createStorageVault } from "./storageVault";

export type Vault = ReturnType<typeof createStorageVault>;
export type Allowed = () => boolean;
export interface Access {
  readonly windowId: string;
  readonly windowSession?: string;
  readonly current: Allowed;
  readonly signal: AbortSignal;
  readonly reviewTarget?: (target: StorageRecipient) => string | undefined;
  readonly pickedFolder?: (id: string) => LocalRoot;
  readonly resolveFolder: (
    candidate: Extract<StorageCommand, { kind: "add-folder" }>["candidate"],
  ) => Promise<string>;
}
const privateProfile = Schema.Struct({
  name: Schema.NonEmptyString,
  remember: Schema.Boolean,
  root: Schema.optional(
    Schema.Struct({ path: Schema.NonEmptyString, identity: Schema.NonEmptyString }),
  ),
});
const decodeProfile = Schema.decodeUnknownSync(privateProfile, { onExcessProperty: "error" });
export type Profile = StorageProfile & typeof privateProfile.Type & { readonly generation: number };
export const Selected = Schema.Struct({
  profileId: Schema.String,
  name: Schema.String,
  key: Schema.String,
  identity: Schema.String,
  folder: Schema.Boolean,
  canEdit: Schema.Boolean,
});
export type Selected = typeof Selected.Type;
export interface Snapshot {
  readonly item: Selected;
  readonly target: string;
  readonly regionKey?: string;
  readonly revision: string;
  readonly local?: LocalRevision;
  readonly bytes: Uint8Array;
  readonly canRetain: boolean;
  readonly canEdit: boolean;
}
export function requireAccess(condition: unknown): asserts condition {
  if (!condition) throw new LocalStorageError("denied");
}
export function failure(error: unknown): StorageResult {
  if (error instanceof LocalStorageError)
    return { outcome: error.code === "denied" ? "refused" : error.code };
  if (error instanceof StorageOnlineFailure)
    return { outcome: error.reason === "reconnect" ? "expired" : error.reason };
  return { outcome: "unavailable" };
}
type Cursor = {
  readonly profileId: string;
  readonly folder?: string | undefined;
  readonly query: string;
  readonly page: number;
  readonly online?: string | undefined;
};

export class Choices<T> {
  readonly #entries = new Map<string, { window: string; expires: number; value: T }>();
  constructor(readonly capacity: number) {}
  put(window: string, value: T) {
    return this.issue(window, value).id;
  }
  issue(window: string, value: T) {
    const now = Date.now();
    for (const [id, entry] of this.#entries) if (entry.expires <= now) this.#entries.delete(id);
    requireAccess(this.#entries.size < this.capacity);
    const id = randomUUID();
    const expires = now + 120000;
    this.#entries.set(id, { window, expires, value });
    return { id, expires };
  }
  get(window: string, id: string, take = false) {
    const entry = this.#entries.get(id);
    requireAccess(entry && entry.window === window && entry.expires > Date.now());
    if (take) this.#entries.delete(id);
    return entry.value;
  }
}

// A pin or recent file identifies an entry. It does not approve an edit.
// Refreshing a page reuses its handles. Keep the host cache bounded even
// across window generations and discard a profile's handles on disconnect.
class BrowseEntries {
  readonly #refs = new Map<string, string>();
  readonly #entries = new Map<string, { owner: string; key: string; item: Selected }>();
  #drop(ref: string) {
    const entry = this.#entries.get(ref);
    if (entry) this.#refs.delete(entry.key);
    this.#entries.delete(ref);
  }
  put(owner: string, item: Selected) {
    const key = digest(JSON.stringify([owner, item]));
    const ref = this.#refs.get(key) ?? randomUUID();
    this.#entries.delete(ref);
    if (this.#entries.size >= 16_000) {
      const oldest = this.#entries.keys().next();
      if (!oldest.done) this.#drop(oldest.value);
    }
    this.#refs.set(key, ref);
    this.#entries.set(ref, { owner, key, item });
    return ref;
  }
  get(owner: string, ref: string) {
    const entry = this.#entries.get(ref);
    requireAccess(entry && entry.owner === owner);
    this.#entries.delete(ref);
    this.#entries.set(ref, entry);
    return entry.item;
  }
  forget(profileId: string) {
    for (const [ref, entry] of this.#entries)
      if (entry.item.profileId === profileId) this.#drop(ref);
  }
}

export class StorageProfiles implements ArtifactStoragePort {
  readonly #profiles = new Map<string, Profile>();
  readonly #onlineReady = new Set<string>();
  readonly #restoring = new Map<string, Promise<void>>();
  readonly #entries = new BrowseEntries();
  readonly #pages = new Choices<Cursor>(256);
  readonly #loading: Promise<void>;
  constructor(
    readonly records: StorageJournal,
    readonly vault: Vault,
    readonly online: StorageOnline,
  ) {
    // Reading sealed selections must never start a provider connection or touch a chosen folder.
    this.#loading = this.#load();
  }
  async #load() {
    for (const record of this.records.profiles.values()) {
      if (!record.active) continue;
      try {
        const data = decodeProfile(await this.vault.read(record.selectionRef));
        if (
          this.records.profiles.get(record.profileId) !== record ||
          !data.remember ||
          !!data.root !== (record.kind === "local")
        )
          continue;
        this.#profiles.set(record.profileId, {
          ...data,
          id: record.profileId,
          generation: record.generation,
          provider: record.kind,
          writable: record.access === "write",
          online: !data.root,
        });
      } catch {
        /* Missing host mapping cannot grant access. */
      }
    }
  }
  async ready() {
    await this.#loading;
  }
  profile(id: string) {
    const result = this.#profiles.get(id);
    requireAccess(result && this.records.profiles.get(id)?.active);
    return result;
  }
  current(profile: Profile) {
    return this.#profiles.get(profile.id) === profile;
  }
  async #connect(profile: Profile, allowed: Allowed) {
    requireAccess(allowed() && this.current(profile));
    if (!profile.online || this.#onlineReady.has(profile.id)) return;
    const id = profile.id;
    let pending = this.#restoring.get(id);
    if (!pending) {
      pending = this.online
        .restore(id)
        .then(async (actual) => {
          if (
            !this.current(profile) ||
            actual.label !== profile.name ||
            actual.provider !== profile.provider
          ) {
            await this.online.disconnect(id);
            throw new LocalStorageError("denied");
          }
          this.#onlineReady.add(id);
        })
        .finally(() => this.#restoring.delete(id));
      this.#restoring.set(id, pending);
    }
    await pending;
    requireAccess(allowed() && this.current(profile));
  }
  async #register(
    profile: Profile,
    kind: Parameters<StorageJournal["profile"]>[0]["kind"],
    allowed: Allowed,
  ) {
    const selectionRef = randomUUID();
    if (profile.remember)
      await this.vault.put(selectionRef, {
        name: profile.name,
        remember: true,
        root: profile.root,
      });
    requireAccess(allowed() && this.#profiles.size < 32);
    this.records.profile({
      profileId: profile.id,
      kind,
      generation: 1,
      active: true,
      selectionRef,
      access: profile.writable ? "write" : "read",
    });
    this.#profiles.set(profile.id, profile);
    if (profile.online) this.#onlineReady.add(profile.id);
  }
  async disconnect(id: string) {
    const record = this.records.profiles.get(id);
    requireAccess(record?.active);
    this.records.profile({ ...record, active: false, generation: record.generation + 1 });
    this.#profiles.delete(id);
    this.#entries.forget(id);
    this.#onlineReady.delete(id);
    if (record.kind !== "local") await this.online.disconnect(id);
    await this.vault.remove(record.selectionRef);
  }
  async request(access: Access, command: StorageCommand): Promise<StorageResult> {
    const { windowId, current } = access;
    const owner = access.windowSession ?? windowId;
    await this.ready();
    requireAccess(current());
    switch (command.kind) {
      case "profiles":
        return {
          outcome: "profiles",
          profiles: Array.from(
            this.#profiles.values(),
            ({ name, id, provider, online, writable }) => ({
              name,
              id,
              provider,
              online,
              writable,
            }),
          ),
        };
      case "add-picked-folder":
      case "add-folder": {
        const root =
          command.kind === "add-folder"
            ? await pinLocalRoot(await access.resolveFolder(command.candidate))
            : access.pickedFolder?.(command.receiptId);
        requireAccess(root && current());
        await pinLocalChild(root, "", current);
        await this.#register(
          {
            id: randomUUID(),
            root,
            provider: "local",
            name: command.label,
            online: false,
            writable: command.writable,
            generation: 1,
            remember: true,
          },
          "local",
          current,
        );
        return { outcome: "ok" };
      }
      case "cancel":
        await this.online.cancel(command.attemptId, windowId);
        return { outcome: "ok" };
      case "finish":
      case "connect": {
        requireAccess(this.#profiles.size < 32);
        const setup = command.kind === "connect" ? command.setup : undefined;
        const remember =
          command.kind === "connect" &&
          (command.remember === true ||
            ("remember" in command.setup && command.setup.remember === true));
        if (setup && "clientId" in setup) {
          requireAccess(!remember || setup.provider === "dropbox");
          return {
            outcome: "authorizing",
            ...(await this.online.start(
              setup.provider === "dropbox" ? { ...setup, remember } : setup,
              windowId,
            )),
          };
        }

        const profile = setup
          ? await this.online.connect({ ...setup, remember }, access.signal)
          : command.kind === "finish"
            ? await this.online.finish(command.attemptId, windowId)
            : undefined;
        if (!profile) return { outcome: "pending" };
        try {
          await this.#register(
            {
              id: profile.id,
              name: profile.label,
              online: true,
              provider: profile.provider,
              writable: profile.canCreate,
              generation: 1,
              remember: profile.remember,
            },
            profile.provider,
            current,
          );
        } catch (error) {
          await this.online.disconnect(profile.id);
          throw error;
        }
        return { outcome: "ok" };
      }
      case "list":
      case "save-copy": {
        const profile = this.profile(command.profileId);
        const allowed = () => current() && this.current(profile);
        const folder =
          command.folderRef === undefined ? undefined : this.#entries.get(owner, command.folderRef);
        requireAccess(!folder || (folder.profileId === profile.id && folder.folder));
        await this.#connect(profile, allowed);
        let root = profile.root;
        if (folder && profile.root) {
          const actual = await pinLocalChild(profile.root, folder.key, allowed);
          requireAccess(actual.identity === folder.identity);
          root = actual;
        }
        requireAccess(allowed());
        if (command.kind === "save-copy") {
          requireAccess(profile.writable && storageCopyName(command.name));
          const bytes = Buffer.from(command.base64, "base64");
          requireAccess(bytes.toString("base64") === command.base64 && bytes.length <= 8388608);
          if (root) {
            await writeLocal(root, command.name, bytes, undefined, allowed);
            return { outcome: "saved-locally" };
          }
          await this.online.create(profile.id, folder?.key, command.name, bytes, allowed);
          return { outcome: "saved-to-provider" };
        }
        const query = command.query ?? "";
        const page = command.cursor ? this.#pages.get(owner, command.cursor, true) : undefined;
        requireAccess(
          !page ||
            (page.profileId === profile.id && page.folder === folder?.key && page.query === query),
        );
        const issue = (item: Selected) => ({
          ref: this.#entries.put(owner, item),
          name: item.name,
          folder: item.folder,
          canEdit: item.canEdit,
        });
        const next = (online?: string) =>
          this.#pages.put(owner, {
            profileId: profile.id,
            folder: folder?.key,
            query,
            page: (page?.page ?? 0) + 1,
            online,
          });
        if (root) {
          const result = await listLocal(root, "", query, page?.page ?? 0, allowed);
          return {
            outcome: "list",
            items: result.items.map((item) =>
              issue({
                name: item.name,
                folder: item.kind === "folder",
                key: folder ? folder.key + "/" + item.path : item.path,
                identity: item.identity,
                profileId: profile.id,
                canEdit: profile.writable && item.kind === "file",
              }),
            ),
            ...(result.more ? { cursor: next() } : {}),
          };
        }
        const result = await this.online.list(profile.id, folder?.key, page?.online, allowed);
        requireAccess(allowed());
        return {
          outcome: "list",
          items: result.items
            .filter((i) => i.name.toLowerCase().includes(query.toLowerCase()))
            .map((i) =>
              issue({
                name: i.name,
                folder: i.folder,
                key: i.ref,
                identity: i.ref,
                profileId: profile.id,
                canEdit: i.canEdit,
              }),
            ),
          ...(result.cursor ? { cursor: next(result.cursor) } : {}),
        };
      }
      default:
        return { outcome: "refused" };
    }
  }
  async preview(access: Access, profileId: string, ref: string) {
    const item = this.#entries.get(access.windowSession ?? access.windowId, ref);
    requireAccess(item.profileId === profileId && !item.folder);
    const file = await this.read(item, access.current);
    requireAccess(!file.local || file.local.identity === item.identity);
    return file;
  }
  async read(item: Selected, current: Allowed, expected?: LocalRevision): Promise<Snapshot> {
    const p = this.profile(item.profileId);
    const allowed = () => current() && this.current(p);
    await this.#connect(p, allowed);
    requireAccess(allowed());
    if (p.root) {
      const { bytes, ...local } = await readLocal(p.root, item.key, allowed, expected);
      const target = digest(
        JSON.stringify([local.parent, item.name.normalize("NFC").toLowerCase()]),
      );
      return {
        item: { ...item, identity: local.identity },
        target,
        bytes,
        local,
        revision: digest(local.revision),
        canEdit: p.writable && item.canEdit,
        canRetain: true,
      };
    }
    const result = await this.online.read(p.id, item.key, allowed);
    requireAccess(allowed());
    return {
      item,
      target: this.online.targetKey(p.id, item.key),
      ...(result.regionKey ? { regionKey: result.regionKey } : {}),
      bytes: result.bytes,
      revision: digest(result.revision),
      canEdit: item.canEdit && result.canEdit,
      canRetain: result.canRetain,
    };
  }
  async replace(
    file: Snapshot,
    bytes: Uint8Array,
    current: Allowed,
    onDispatch?: () => void,
    onStaged?: (identity: string) => Promise<void>,
  ): Promise<Snapshot> {
    const { item } = file;
    const p = this.profile(item.profileId);
    const allowed = () => current() && this.current(p);
    requireAccess(file.canEdit && allowed());
    if (file.local && p.root) {
      const result = await writeLocal(
        p.root,
        item.key,
        bytes,
        file.local,
        allowed,
        onStaged,
        onDispatch,
      );
      return {
        ...file,
        item: { ...item, identity: result.identity },
        bytes,
        local: result,
        revision: digest(result.revision),
      };
    }
    requireAccess(!p.root);
    const latest = await this.online.read(p.id, item.key, allowed);
    if (digest(latest.revision) !== file.revision) throw new LocalStorageError("conflict");
    const result = await this.online.replace(
      p.id,
      item.key,
      latest.revision,
      bytes,
      allowed,
      onDispatch,
    );
    return {
      ...file,
      bytes: result.bytes,
      revision: digest(result.revision),
      canEdit: result.canEdit,
      canRetain: result.canRetain,
    };
  }
  listArtifactDestinations() {
    return [...this.#profiles.values()]
      .filter((p) => p.writable)
      .map(({ id, generation, name, online }) => ({ id, generation, name, online }));
  }
  async resolveArtifactRoot(id: string, generation: number) {
    await this.ready();
    const p = this.#profiles.get(id);
    if (!p?.root || p.generation !== generation || !p.writable) return;
    return pinLocalChild(p.root, "", () => this.current(p));
  }
  async artifactAudience(id: string, generation: number) {
    const p = this.profile(id);
    if (!p.online || !p.writable || p.generation !== generation) return;
    await this.#connect(p, () => this.current(p));
    return this.online.audience(id);
  }
  async createArtifact(
    id: string,
    generation: number,
    name: string,
    bytes: Uint8Array,
    current: Allowed,
    expectedAudience: string,
  ) {
    const p = this.profile(id);
    requireAccess(p.writable && p.online && p.generation === generation);
    return this.online.create(
      id,
      undefined,
      name,
      bytes,
      () => this.current(p) && current(),
      expectedAudience,
    );
  }
}
