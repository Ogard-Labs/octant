// What this computer keeps of the artifacts that one account shares with other
// people: each book as far as it was read, the versions as they came, locked,
// what those show, and the keys, locked by its vault. Nothing here decides
// what counts. docs/design/connect-shared-artifacts.md, "What a computer
// keeps", owns the rules.

import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statfsSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { ConnectSharedFile } from "@octant/contracts/connect-shared";
import type {
  ConnectSharedArtifact,
  ConnectSharedShown,
} from "@octant/contracts/connect-shared-version";
import type { SharedBook } from "@octant/domain/connect-shared-book";
import { openSqlite, type SqliteConnection } from "../../persistence/sqlitePort";
import { ConnectKept } from "../connectKept";
import type { LibraryVault } from "../library/connectLibraryVault";

/** Somebody signed that this computer is out of a share. */
export interface SharedEnd {
  /**
   * Its owner closed it or let this person go, the person left, or another of
   * the person's computers took out this one alone.
   */
  readonly how: "closed" | "ended" | "left" | "computer";
  /** When this computer heard of it. */
  readonly at: string;
  /** The card that signed it. */
  readonly by: string;
  /** The book as it stood before that, for as long as it still says who somebody is. */
  readonly before?: SharedBook;
}

/** The artifact of this person's own that a share is of, where that is in a thread here. */
export interface SharedHomeKept {
  readonly canvasId: string;
  /**
   * Something came to it, and is still to be put together with what was made
   * here meanwhile: that version, and the one that both were made from.
   */
  readonly due?: { readonly base: string; readonly second: string };
  /** What the last two that were put together left for the person to look at. */
  readonly both?: SharedBoth;
  /** Since when this share has had nobody in it and no open invitation (closes after a day). */
  readonly emptySince?: number;
}

/** Two versions that were made at once, and what became of the second. */
export interface SharedBoth {
  readonly versionId: string;
  /** Blocks that stand twice now, or have a paragraph that does. */
  readonly twice: ReadonlyArray<string>;
  /** Blocks whose change is not in it. */
  readonly aside: ReadonlyArray<string>;
  /** Nothing of the second is in it. */
  readonly isAside?: true;
}

/**
 * What a kept version shows, with the piece files that lock it. Its `secret`
 * is kept only in credential-protected vault storage and omitted from SQLite JSON.
 */
export interface SharedKeptShown extends Omit<ConnectSharedShown, "secret"> {
  readonly secret?: string | undefined;
  readonly files: ReadonlyArray<ConnectSharedFile>;
}

/** Local edits by a guest that have not gone to the service yet. */
export interface SharedGuestDraft {
  /** Unique identity for this draft snapshot so auto-pinning budgets never leak across drafts. */
  readonly snapshotId?: string;
  /** Monotonic local revision so the UI sees every edit immediately. */
  readonly revision: number;
  /** Monotonic synthetic Canvas sequence for consecutive local edits before sending. */
  readonly sequence: number;
  /** The book entry digest that `base` came from (or empty if begun from scratch). */
  readonly baseEntry: string;
  readonly base: ConnectSharedArtifact;
  readonly artifact: ConnectSharedArtifact;
  readonly shows: ReadonlyArray<SharedKeptShown>;
  readonly since: number;
  readonly last: number;
  /** Wall-clock timestamp (`now()`) of the latest edit in this draft. */
  readonly writtenAt?: number;
  /** Uncached bytes already auto-pinned for this draft snapshot (persisted across restarts). */
  readonly autoPinnedBytes?: number;
}

/** The last version this computer sent as a guest in a share. */
export interface SharedGuestLastSent {
  readonly entry: string;
  readonly place: number;
  readonly at: string;
  readonly artifact: ConnectSharedArtifact;
  readonly shows: ReadonlyArray<SharedKeptShown>;
  /** Uncached bytes already auto-pinned for this sent snapshot (persisted across restarts). */
  readonly autoPinnedBytes?: number;
  /** Set when a newer local edit or preserved buffer supersedes auto-carry while keeping 30-day retention at close. */
  readonly superseded?: true;
}

/** Metadata snapshot of one locally cached encrypted piece file. */
export interface ShownFileStat {
  readonly size: number;
  readonly mtimeNs: bigint;
  readonly ctimeNs: bigint;
  readonly ino: bigint;
}

/** What this computer keeps for a guest's editing in a share. */
export interface SharedGuestKept {
  readonly draft?: SharedGuestDraft;
  readonly lastSent?: SharedGuestLastSent;
  /** What the last concurrent merge left for the person to look at. */
  readonly both?: SharedBoth;
  /**
   * Highest local sequence already seen when a multi-save draft was sent or folded
   * onto `entry`, keeping synthetic Canvas sequences monotonic across background sends.
   */
  readonly floor?: {
    readonly entry: string;
    readonly place: number;
    readonly sequence: number;
  };
  /** Predecessor share ID for which carry-over into this successor book has already been handled. */
  readonly carriedFrom?: string;
}

/** What a person wrote on this computer, kept for 30 days after a share ended or moved on. */
export interface SharedKeptWork {
  readonly workId: string;
  readonly share: string;
  readonly kind: "unsent" | "sent" | "merge-aside" | "close-unkept";
  readonly title: string;
  readonly from?: { readonly name?: string | undefined; readonly address?: string | undefined };
  readonly writtenAt: string;
  readonly keptAt: string;
  readonly artifact: ConnectSharedArtifact;
  readonly shows: ReadonlyArray<SharedKeptShown>;
  /** Base artifact at the time an unsent draft began, preserved for 3-way carry-over after delayed readmission. */
  readonly base?: ConnectSharedArtifact;
  /** Local draft sequence at promotion time so an in-flight preserve-work matches its exact base. */
  readonly draftSequence?: number;
  /** Predecessor book place of a sent version, preserved for post-fork carry-over after delayed readmission. */
  readonly sentPlace?: number;
  /** Set when later guest edits or sends on the same share supersede automatic carry-over (manual recovery stays available). */
  readonly superseded?: true;
}

export interface KeptShare {
  readonly book: SharedBook;
  /** What each key shows of itself, by its number, while something is locked with it. */
  readonly keys: Readonly<Record<number, string>>;
  /** The earlier ones, locked with the present one. */
  readonly ring?: string;
  /** The digest of the answer that this computer was let in by. */
  readonly answer?: string;
  /** Something other than the service's word says that this is the right book. */
  readonly isMet?: true;
  readonly end?: SharedEnd;
  /** Of those that this person may know by them, as the service says it. */
  readonly addresses?: Readonly<Record<number, string>>;
  /** The numbers of those whose computers sealed something else than the key that the book means. */
  readonly sealedWrong?: ReadonlyArray<number>;
  readonly home?: SharedHomeKept;
  readonly guest?: SharedGuestKept;
}

const SCHEMA = `
  PRAGMA synchronous = FULL;
  CREATE TABLE IF NOT EXISTS shares (share TEXT PRIMARY KEY, kept TEXT NOT NULL) STRICT;
  CREATE TABLE IF NOT EXISTS texts (
    share TEXT NOT NULL,
    digest TEXT NOT NULL,
    data BLOB NOT NULL,
    PRIMARY KEY (share, digest)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS work (work_id TEXT PRIMARY KEY, kept TEXT NOT NULL) STRICT;
`;

const SHARE_ID = /^[0-9a-f]{32}$/;
const DIGEST = /^[0-9a-f]{64}$/;
const WORK_ID = /^[A-Za-z0-9_-]{1,128}$/;

function assertToken(pattern: RegExp, value: string, label: string): string {
  if (!pattern.test(value)) throw new Error(`Invalid ${label}.`);
  return value;
}

function stripShownSecret(shown: SharedKeptShown): Omit<SharedKeptShown, "secret"> {
  const { secret: _secret, ...rest } = shown;
  return rest;
}

function shownSecretSuffix(shown: Pick<SharedKeptShown, "thing" | "sha256" | "bytes">): string {
  return `${String(shown.thing)}/${shown.sha256}/${String(shown.bytes)}`;
}

function hasPlaintextSecret(shows: ReadonlyArray<SharedKeptShown> | undefined): boolean {
  return shows?.some((shown) => shown.secret !== undefined) === true;
}

function sanitizeShareForDisk(kept: KeptShare): KeptShare {
  const guest = kept.guest;
  if (guest === undefined) return kept;
  const draft =
    guest.draft === undefined
      ? undefined
      : { ...guest.draft, shows: guest.draft.shows.map(stripShownSecret) };
  const lastSent =
    guest.lastSent === undefined
      ? undefined
      : { ...guest.lastSent, shows: guest.lastSent.shows.map(stripShownSecret) };
  return {
    ...kept,
    guest: {
      ...guest,
      ...(draft === undefined ? {} : { draft }),
      ...(lastSent === undefined ? {} : { lastSent }),
    },
  };
}

function sanitizeWorkForDisk(kept: SharedKeptWork): SharedKeptWork {
  return { ...kept, shows: kept.shows.map(stripShownSecret) };
}

export class SharedStore {
  readonly #folder: string;
  readonly #database: SqliteConnection;
  readonly #shares: Map<string, KeptShare>;
  readonly #works: Map<string, SharedKeptWork>;
  readonly #legacyShares = new Set<string>();
  readonly #legacyWorks = new Set<string>();
  #vault: LibraryVault | undefined;
  /** What goes on between runs, each by a name of its own, and keys. */
  readonly kept: ConnectKept;

  constructor(folder: string, vault?: LibraryVault) {
    this.#folder = folder;
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    this.#database = openSqlite(join(folder, "shares.sqlite"));
    this.#database.exec(SCHEMA);
    this.kept = new ConnectKept(this.#database);
    const rows = this.#database.prepare("SELECT share, kept FROM shares").all() as ReadonlyArray<{
      readonly share: string;
      readonly kept: string;
    }>;
    this.#shares = new Map();
    for (const { kept: raw, share } of rows) {
      const parsed = JSON.parse(raw) as KeptShare;
      if (
        hasPlaintextSecret(parsed.guest?.draft?.shows) ||
        hasPlaintextSecret(parsed.guest?.lastSent?.shows)
      ) {
        this.#legacyShares.add(share);
      }
      this.#shares.set(share, parsed);
    }
    const workRows = this.#database
      .prepare("SELECT work_id, kept FROM work")
      .all() as ReadonlyArray<{ readonly work_id: string; readonly kept: string }>;
    this.#works = new Map();
    for (const { kept: raw, work_id } of workRows) {
      const parsed = JSON.parse(raw) as SharedKeptWork;
      if (hasPlaintextSecret(parsed.shows)) this.#legacyWorks.add(work_id);
      this.#works.set(work_id, parsed);
    }
    if (vault !== undefined) this.attachVault(vault);
  }

  /**
   * Attaches the credential-protected vault, migrates any legacy plaintext
   * attachment secrets out of SQLite JSON, and hydrates attachment secrets in memory.
   */
  attachVault(vault: LibraryVault): void {
    if (this.#vault === vault) return;
    this.#vault = vault;
    this.together(() => {
      for (const [share, kept] of this.#shares) {
        const guest = kept.guest;
        if (guest === undefined) continue;
        const prefix = sharedShownSecretsAt(share);
        const migrate = this.#legacyShares.has(share);
        const hydrate = (shows: ReadonlyArray<SharedKeptShown>): ReadonlyArray<SharedKeptShown> =>
          shows.map((shown) => {
            const key = `${prefix}${shownSecretSuffix(shown)}`;
            if (migrate && shown.secret !== undefined) {
              this.kept.setSecret(vault, key, Buffer.from(shown.secret, "utf8"));
            }
            const secret = this.kept.secret(vault, key)?.toString("utf8");
            return { ...stripShownSecret(shown), ...(secret === undefined ? {} : { secret }) };
          });
        const nextGuest: SharedGuestKept = {
          ...guest,
          ...(guest.draft === undefined
            ? {}
            : { draft: { ...guest.draft, shows: hydrate(guest.draft.shows) } }),
          ...(guest.lastSent === undefined
            ? {}
            : { lastSent: { ...guest.lastSent, shows: hydrate(guest.lastSent.shows) } }),
        };
        const hydrated: KeptShare = { ...kept, guest: nextGuest };
        if (migrate) {
          this.#database
            .prepare(
              "INSERT INTO shares VALUES (?, ?) ON CONFLICT DO UPDATE SET kept = excluded.kept",
            )
            .run(share, JSON.stringify(sanitizeShareForDisk(hydrated)));
        }
        this.#shares.set(share, hydrated);
      }
      this.#legacyShares.clear();

      for (const [workId, work] of this.#works) {
        const prefix = workShownSecretsAt(workId);
        const migrate = this.#legacyWorks.has(workId);
        const shows = work.shows.map((shown) => {
          const key = `${prefix}${shownSecretSuffix(shown)}`;
          if (migrate && shown.secret !== undefined) {
            this.kept.setSecret(vault, key, Buffer.from(shown.secret, "utf8"));
          }
          const secret = this.kept.secret(vault, key)?.toString("utf8");
          return { ...stripShownSecret(shown), ...(secret === undefined ? {} : { secret }) };
        });
        const hydrated: SharedKeptWork = { ...work, shows };
        if (migrate) {
          this.#database
            .prepare(
              "INSERT INTO work VALUES (?, ?) ON CONFLICT DO UPDATE SET kept = excluded.kept",
            )
            .run(workId, JSON.stringify(sanitizeWorkForDisk(hydrated)));
        }
        this.#works.set(workId, hydrated);
      }
      this.#legacyWorks.clear();
    });
  }

  close(): void {
    this.clearVideoCache();
    this.#database.close();
  }

  /** All of it or none, also when this computer stops in between. */
  together<A>(body: () => A): A {
    return this.#database.transaction(body)();
  }

  // Shares.

  get shares(): ReadonlyMap<string, KeptShare> {
    return this.#shares;
  }

  put(kept: KeptShare): void {
    const { share } = kept.book;
    const desired = new Map<string, string>();
    for (const shown of [
      ...(kept.guest?.draft?.shows ?? []),
      ...(kept.guest?.lastSent?.shows ?? []),
    ]) {
      if (shown.secret !== undefined) desired.set(shownSecretSuffix(shown), shown.secret);
    }
    if (desired.size > 0 && this.#vault === undefined) {
      throw new Error("Shared attachment secrets require an attached vault.");
    }
    const sanitized = sanitizeShareForDisk(kept);
    const prefix = sharedShownSecretsAt(share);
    this.together(() => {
      this.#database
        .prepare("INSERT INTO shares VALUES (?, ?) ON CONFLICT DO UPDATE SET kept = excluded.kept")
        .run(share, JSON.stringify(sanitized));
      if (this.#vault !== undefined) {
        this.kept.forgetSecrets(prefix);
        for (const [suffix, secret] of desired) {
          this.kept.setSecret(this.#vault, `${prefix}${suffix}`, Buffer.from(secret, "utf8"));
        }
      } else if (kept.guest === undefined) {
        this.kept.forgetSecrets(prefix);
      }
    });
    this.#legacyShares.delete(share);
    this.#shares.set(share, kept);
  }

  /** Nothing is left of it here. */
  forget(share: string): void {
    this.together(() => {
      this.#database.prepare("DELETE FROM shares WHERE share = ?").run(share);
      this.empty(share);
    });
    this.#legacyShares.delete(share);
    this.#shares.delete(share);
  }

  /** The files and the keys go, but for the pieces in `except`, which something that stays shows. */
  empty(share: string, except: ReadonlySet<string> = new Set()): void {
    this.keepTexts(share, new Set());
    this.kept.forgetSecrets(sharedKeysAt(share));
    this.kept.forgetSecrets(sharedBringsAt(share));
    if (except.size === 0) this.kept.forgetSecrets(sharedShownSecretsAt(share));
    this.#dropShown(share, except);
    this.clearVideoCache(share);
  }

  // The versions, each as its locked file came.

  text(share: string, digest: string): Buffer | undefined {
    const found = this.#database
      .prepare("SELECT data FROM texts WHERE share = ? AND digest = ?")
      .get(share, digest) as { readonly data: Uint8Array } | undefined;
    return found === undefined ? undefined : Buffer.from(found.data);
  }

  hasText(share: string, digest: string): boolean {
    return (
      this.#database
        .prepare("SELECT 1 FROM texts WHERE share = ? AND digest = ?")
        .get(share, digest) !== undefined
    );
  }

  putText(share: string, digest: string, data: Uint8Array): void {
    this.#database
      .prepare("INSERT INTO texts VALUES (?, ?, ?) ON CONFLICT DO NOTHING")
      .run(share, digest, data);
  }

  /** The others go. */
  keepTexts(share: string, digests: ReadonlySet<string>): void {
    const rows = this.#database
      .prepare("SELECT digest FROM texts WHERE share = ?")
      .all(share) as ReadonlyArray<{ readonly digest: string }>;
    for (const { digest } of rows) {
      if (digests.has(digest)) continue;
      this.#database.prepare("DELETE FROM texts WHERE share = ? AND digest = ?").run(share, digest);
    }
  }

  // What versions show: each piece as its locked file came.

  #shownIn(share: string): string {
    return join(this.#folder, "shown", assertToken(SHARE_ID, share, "share"));
  }

  /** The names of the files that are here, each by its digest. */
  #shown(share: string): ReadonlyArray<string> {
    try {
      return readdirSync(this.#shownIn(share));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    }
  }

  hasShown(share: string, digest: string): boolean {
    if (!SHARE_ID.test(share) || !DIGEST.test(digest)) return false;
    return existsSync(join(this.#shownIn(share), digest));
  }

  shownStat(share: string, digest: string): ShownFileStat | undefined {
    if (!SHARE_ID.test(share) || !DIGEST.test(digest)) return undefined;
    return statShownFile(join(this.#shownIn(share), digest));
  }

  shown(share: string, digest: string): Buffer | undefined {
    if (!SHARE_ID.test(share) || !DIGEST.test(digest)) return undefined;
    try {
      return readFileSync(join(this.#shownIn(share), digest));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    }
  }

  putShown(share: string, digest: string, data: Uint8Array): void {
    const folder = this.#shownIn(share);
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    writeFileSync(join(folder, assertToken(DIGEST, digest, "digest")), data, { mode: 0o600 });
  }

  /** Drops any shown piece of a share that no kept version needs any more. */
  keepShown(share: string, digests: ReadonlySet<string>): void {
    this.#dropShown(share, digests);
  }

  #dropShown(share: string, except: ReadonlySet<string>): void {
    if (!SHARE_ID.test(share)) return;
    const folder = this.#shownIn(share);
    if (except.size === 0) return rmSync(folder, { recursive: true, force: true });
    for (const digest of this.#shown(share)) {
      if (!except.has(digest)) rmSync(join(folder, digest), { force: true });
    }
  }

  // What was written here, kept for 30 days after a share ended or moved on.

  get works(): ReadonlyMap<string, SharedKeptWork> {
    return this.#works;
  }

  work(workId: string): SharedKeptWork | undefined {
    return this.#works.get(workId);
  }

  putWork(kept: SharedKeptWork): void {
    assertToken(WORK_ID, kept.workId, "workId");
    const desired = new Map<string, string>();
    for (const shown of kept.shows) {
      if (shown.secret !== undefined) desired.set(shownSecretSuffix(shown), shown.secret);
    }
    if (desired.size > 0 && this.#vault === undefined) {
      throw new Error("Kept work attachment secrets require an attached vault.");
    }
    const sanitized = sanitizeWorkForDisk(kept);
    const prefix = workShownSecretsAt(kept.workId);
    this.together(() => {
      this.#database
        .prepare("INSERT INTO work VALUES (?, ?) ON CONFLICT DO UPDATE SET kept = excluded.kept")
        .run(kept.workId, JSON.stringify(sanitized));
      if (this.#vault !== undefined) {
        this.kept.forgetSecrets(prefix);
        for (const [suffix, secret] of desired) {
          this.kept.setSecret(this.#vault, `${prefix}${suffix}`, Buffer.from(secret, "utf8"));
        }
      }
    });
    this.#legacyWorks.delete(kept.workId);
    this.#works.set(kept.workId, kept);
  }

  deleteWork(workId: string): void {
    if (!WORK_ID.test(workId)) return;
    this.together(() => {
      this.#database.prepare("DELETE FROM work WHERE work_id = ?").run(workId);
      this.kept.forgetSecrets(workShownSecretsAt(workId));
    });
    this.#legacyWorks.delete(workId);
    this.#works.delete(workId);
    rmSync(this.#workShownIn(workId), { recursive: true, force: true });
    rmSync(join(this.#folder, "video-cache-work", workId), { recursive: true, force: true });
  }

  #workShownIn(workId: string): string {
    return join(this.#folder, "work-shown", assertToken(WORK_ID, workId, "workId"));
  }

  hasWorkShown(workId: string, digest: string): boolean {
    if (!WORK_ID.test(workId) || !DIGEST.test(digest)) return false;
    return existsSync(join(this.#workShownIn(workId), digest));
  }

  workShownStat(workId: string, digest: string): ShownFileStat | undefined {
    if (!WORK_ID.test(workId) || !DIGEST.test(digest)) return undefined;
    return statShownFile(join(this.#workShownIn(workId), digest));
  }

  workShown(workId: string, digest: string): Buffer | undefined {
    if (!WORK_ID.test(workId) || !DIGEST.test(digest)) return undefined;
    try {
      return readFileSync(join(this.#workShownIn(workId), digest));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    }
  }

  putWorkShown(workId: string, digest: string, data: Uint8Array): void {
    const folder = this.#workShownIn(workId);
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    writeFileSync(join(folder, assertToken(DIGEST, digest, "digest")), data, { mode: 0o600 });
  }

  /** Preserves any already-fetched locked pieces for a kept work item before the share empties. */
  copyShownToWork(share: string, workId: string, digests: Iterable<string>): void {
    for (const digest of digests) {
      const data = this.shown(share, digest);
      if (data !== undefined) this.putWorkShown(workId, digest, data);
    }
  }

  /** Folder for decrypted video files served to this computer's own windows. */
  videoCacheFolder(share?: string): string {
    const base = join(this.#folder, "video-cache");
    const folder = share === undefined ? base : join(base, assertToken(SHARE_ID, share, "share"));
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    return folder;
  }

  /** Folder for decrypted video files belonging to a 30-day kept work item. */
  workVideoCacheFolder(workId: string): string {
    const folder = join(this.#folder, "video-cache-work", assertToken(WORK_ID, workId, "workId"));
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    return folder;
  }

  /** Available bytes on the filesystem holding this store (0 if unreadable). */
  freeBytes(): number {
    try {
      const { bavail, bsize } = statfsSync(this.#folder);
      return Number(bavail) * Number(bsize);
    } catch {
      return 0;
    }
  }

  /** Drops any cached decrypted video files for `share` not in `keepSha256`. */
  keepVideoCache(share: string, keepSha256: ReadonlySet<string>): void {
    if (!SHARE_ID.test(share)) return;
    const folder = join(this.#folder, "video-cache", share);
    if (keepSha256.size === 0) {
      rmSync(folder, { recursive: true, force: true });
      return;
    }
    let files: ReadonlyArray<string>;
    try {
      files = readdirSync(folder);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      throw error;
    }
    for (const file of files) {
      if (!keepSha256.has(file)) rmSync(join(folder, file), { force: true });
    }
  }

  clearVideoCache(share?: string): void {
    const base = join(this.#folder, "video-cache");
    if (share === undefined) {
      rmSync(base, { recursive: true, force: true });
      rmSync(join(this.#folder, "video-cache-work"), { recursive: true, force: true });
      return;
    }
    if (!SHARE_ID.test(share)) return;
    rmSync(join(base, share), { recursive: true, force: true });
  }
}

function statShownFile(path: string): ShownFileStat | undefined {
  try {
    const stat = statSync(path, { bigint: true });
    return {
      size: Number(stat.size),
      mtimeNs: stat.mtimeNs,
      ctimeNs: stat.ctimeNs,
      ino: stat.ino,
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

/** What a key of a share is called among the secrets: the start of it, and its number. */
export const sharedKeysAt = (share: string): string => `key/${share}/`;
export const sharedKeyName = (share: string, number: number): string =>
  `${sharedKeysAt(share)}${String(number)}`;
/** What this computer sends of the things that versions show, until an entry names it. */
export const sharedBringsAt = (share: string): string => `bring/${share}/`;
/** Attachment keys for guest drafts and last-sent versions of a share, kept only in the vault. */
export const sharedShownSecretsAt = (share: string): string => `shown-secret/${share}/`;
/** Attachment keys for a 30-day kept work item, kept only in the vault. */
export const workShownSecretsAt = (workId: string): string => `work-shown-secret/${workId}/`;
