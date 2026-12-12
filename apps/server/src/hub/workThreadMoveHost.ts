// The Work side of a thread move, on both computers. A Work thread moves its
// conversation, its bulk parts, and the files of the folder it works in when
// that folder is its own (workThreadMoveFolder.ts says which folder that is
// and what in it stays). The destination opens the thread in a Work Project
// the person picked there, working in the folder its files landed in. The
// conversation travels as a moved transcript the new thread's first turn
// carries once.
//
// A Work thread limited to another member (started or delegated here below
// Full access, or moved in without an owner's unlock) never moves on.

import { readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  MovedHistoryEntry,
  ProviderModelId,
  WorkThreadId,
  type MovedThreadReference,
  type ThreadWorkingDirectory,
  type WorkAccess,
} from "@octant/contracts";
import { Schema } from "effect";
import {
  MovedThreadParts,
  measureThreadParts,
  packThreadParts,
  rehomeThreadParts,
  threadMoveSize,
  type MeasuredPartKind,
  type ThreadPartsDestination,
  type ThreadPartsSource,
} from "./movedThreadParts";
import type { ThreadMoveHolds } from "./threadMoveHolds";
import type {
  ErasedThread,
  PackedPart,
  ThreadMoveDestinationHost,
  ThreadMoveSourceHost,
} from "./threadMoveService";
import {
  captureWorkFolderForMove,
  landWorkFolderFromMove,
  measureWorkFolderForMove,
  MovedWorkFolder,
  movedAsideFolder,
  settleMovedWorkFolder,
  type PackedFileIdentity,
  type WorkThreadFolder,
} from "./workThreadMoveFolder";

export const MOVED_WORK_THREAD_FORMAT = "octant.thread-move.work/1" as const;

const MovedWorkThread = Schema.Struct({
  format: Schema.Literal(MOVED_WORK_THREAD_FORMAT),
  title: Schema.Trimmed.check(Schema.isNonEmpty()).pipe(Schema.check(Schema.isMaxLength(256))),
  providerDriverKind: Schema.Trimmed.check(Schema.isNonEmpty()).pipe(
    Schema.check(Schema.isMaxLength(64)),
  ),
  modelId: ProviderModelId,
  externalContentIngested: Schema.Boolean,
  entries: Schema.Array(MovedHistoryEntry).pipe(Schema.check(Schema.isMaxLength(10_000))),
  parts: Schema.optional(MovedThreadParts),
  /** The files of the thread's own folder; absent when its folder stays where it is. */
  folder: Schema.optional(MovedWorkFolder),
});
type MovedWorkThread = typeof MovedWorkThread.Type;

const decodeMovedWorkThread = Schema.decodeUnknownSync(MovedWorkThread, {
  onExcessProperty: "error",
});
const decodeWorkThreadId = Schema.decodeUnknownSync(WorkThreadId, { onExcessProperty: "error" });

/**
 * What the source keeps beside a move's parts and never sends: the folder the
 * files came from and what travelled, so the erase can compare the folder
 * with it, and what that erase decided, so an erase run again after a stop
 * reports the same and removes nothing twice.
 */
const WorkFolderOnSource = Schema.Struct({
  folder: Schema.NonEmptyString,
  index: MovedWorkFolder,
  /** Each travelled file's device and inode when packed, in `index.files` order. */
  identities: Schema.Array(Schema.Struct({ dev: Schema.Number, ino: Schema.Number })),
  /** The erase's clean-up has started, setting files aside in this folder. */
  settling: Schema.optional(Schema.Struct({ setAside: Schema.NonEmptyString })),
  settled: Schema.optional(
    Schema.Union([
      Schema.Struct({ status: Schema.Literal("removed") }),
      Schema.Struct({
        status: Schema.Literal("kept"),
        keptFiles: Schema.Array(Schema.String),
      }),
    ]),
  ),
});
type WorkFolderOnSource = typeof WorkFolderOnSource.Type;
const encodeWorkFolderOnSource = Schema.encodeSync(WorkFolderOnSource);
const decodeWorkFolderOnSource = Schema.decodeUnknownSync(WorkFolderOnSource, {
  onExcessProperty: "error",
});
const WORK_FOLDER_ON_SOURCE = "work-folder.json";
const WORK_FILES_PART = "work-files";

/** A Work thread as far as a move reads it. */
export interface MovableWorkThread {
  readonly title: string;
  readonly access: WorkAccess;
  readonly active: boolean;
  readonly providerInstanceId: string;
  readonly modelId: string;
}

export interface WorkThreadMoveHostOptions {
  readonly readThread: (threadId: WorkThreadId) => MovableWorkThread | undefined;
  readonly isBusy: (threadId: WorkThreadId) => boolean;
  /**
   * Whether the thread is limited to another member: started or delegated
   * here by that member's agent below a Full access grant, or moved in from
   * it without an owner's unlock and not adopted. It stays where its grant
   * holds it.
   */
  readonly isLimited: (threadId: WorkThreadId) => boolean;
  /** Whether the thread is the only user of the folder it works in, judged now. */
  readonly ownFolder: (threadId: WorkThreadId) => WorkThreadFolder;
  /** Where this host keeps a move's parts: the folder `pack` is given. */
  readonly partsDirectory: (moveId: string) => string;
  readonly providerDriverKind: (providerInstanceId: string) => string | undefined;
  readonly transcript: (threadId: WorkThreadId) => Promise<ReadonlyArray<MovedHistoryEntry>>;
  readonly externalContentIngested: (threadId: string) => boolean;
  readonly purge: (threadId: WorkThreadId) => Promise<void>;
  readonly activeWorkProject: (projectId: string) => boolean;
  /**
   * The main folder of an active Work Project here, where moved files land,
   * and the binding it belongs to, so the thread opens on that same binding.
   */
  readonly landingRoot: (
    projectId: string,
  ) => { readonly root: string; readonly bindingRevisionId: string } | undefined;
  readonly resolveProvider: (
    driverKind: string,
    modelId: string,
  ) => { readonly providerInstanceId: string; readonly modelId: string } | undefined;
  /** Opens a Work thread in a Project under the host's own scope. */
  readonly createThread: (input: {
    readonly threadId: WorkThreadId;
    readonly projectId: string;
    readonly title: string;
    readonly provider: { readonly providerInstanceId: string; readonly modelId: string };
    /** Where the moved files landed, under the Project's main folder; absent for the folder itself. */
    readonly workingDirectory?: ThreadWorkingDirectory;
    /**
     * The binding the files landed under. A Project relinked since then names
     * another folder, so the thread refuses to open rather than work in files
     * that are not the moved ones; absent when no file landed.
     */
    readonly bindingRevisionId?: string;
    /**
     * The highest level the thread may open at: a limited arrival's grant
     * level, lowered for an agent's move to the level it had on the source.
     * The thread opens at Ask first, or at Plan when this is Plan.
     */
    readonly opensAt?: WorkAccess;
    /** Set when the source thread had read outside content; the new thread starts marked too. */
    readonly inheritedMark?: { readonly sourceLabel: string; readonly contentReference: string };
  }) => Promise<void>;
  readonly journalHistory: (input: {
    readonly threadId: string;
    readonly moveId: string;
    readonly entries: ReadonlyArray<MovedHistoryEntry>;
  }) => void;
  readonly holds: ThreadMoveHolds;
  readonly parts: {
    readonly source: ThreadPartsSource;
    readonly destination: ThreadPartsDestination;
  };
}

export function createWorkThreadMoveHost(options: WorkThreadMoveHostOptions): {
  readonly source: ThreadMoveSourceHost;
  readonly destination: ThreadMoveDestinationHost;
} {
  const idOf = (thread: MovedThreadReference): WorkThreadId | undefined => {
    if (thread.mode !== "work") return undefined;
    try {
      return decodeWorkThreadId(thread.threadId);
    } catch {
      return undefined;
    }
  };
  const workThreadOf = (thread: MovedThreadReference) => {
    const id = idOf(thread);
    return id === undefined ? undefined : options.readThread(id);
  };

  /** The thread as its part carries it, short of its files; undefined when it cannot move. */
  const movedOf = async (thread: MovedThreadReference): Promise<MovedWorkThread | undefined> => {
    const id = idOf(thread);
    const work = id === undefined ? undefined : options.readThread(id);
    const driverKind =
      work === undefined ? undefined : options.providerDriverKind(work.providerInstanceId);
    if (id === undefined || work === undefined || driverKind === undefined) return undefined;
    return {
      format: MOVED_WORK_THREAD_FORMAT,
      title: work.title,
      providerDriverKind: driverKind,
      modelId: work.modelId as MovedWorkThread["modelId"],
      externalContentIngested: options.externalContentIngested(thread.threadId),
      entries: await options.transcript(id),
    };
  };

  /**
   * Clears what travelled from the folder the files came from, deleting only
   * what it proves travelled, and keeps the folder, listing what is left,
   * when anything is. A folder another thread has started working in since
   * the move packed is kept as it is, unless an earlier erase's clean-up had
   * already started there. Nothing is reported when no folder travelled.
   */
  const settleFolder = async (
    id: WorkThreadId,
    moveId: string,
  ): Promise<Pick<ErasedThread, "keptFolder" | "keptFiles">> => {
    const path = join(options.partsDirectory(moveId), WORK_FOLDER_ON_SOURCE);
    let text: string;
    try {
      text = await readFile(path, "utf8");
    } catch (error) {
      // No note means no folder travelled with this move.
      if (isMissingFile(error)) return {};
      throw error;
    }
    // Thrown, not read as "nothing travelled": a note that can't be read may
    // hold a started clean-up, and finishing the erase without it would hide
    // files still set aside. The erase fails and runs again.
    const onSource = decodeWorkFolderOnSource(JSON.parse(text));
    const save = (note: WorkFolderOnSource) =>
      writeNoteAtomically(path, JSON.stringify(encodeWorkFolderOnSource(note)));
    let settled = onSource.settled;
    if (settled === undefined) {
      const own = options.ownFolder(id);
      // A clean-up already started must finish, whatever the folder's use
      // now: an earlier run may have set files aside that only it can put back.
      if (
        onSource.settling !== undefined ||
        (own.status === "own" && own.folder === onSource.folder)
      ) {
        // Recorded before the first file is set aside, so the note says
        // where an interrupted clean-up left them.
        if (onSource.settling === undefined) {
          await save({
            ...onSource,
            settling: { setAside: movedAsideFolder(onSource.folder, moveId) },
          });
        }
        // Not caught: a clean-up that fails partway records no outcome, so
        // the erase runs again and the next clean-up settles what it left.
        settled = await settleMovedWorkFolder({
          folder: onSource.folder,
          index: onSource.index,
          identities: onSource.identities,
          moveId,
        });
      } else {
        settled = { status: "kept", keptFiles: [] };
      }
      await save({ ...onSource, settled });
    }
    return settled.status === "kept"
      ? { keptFolder: onSource.folder, keptFiles: settled.keptFiles }
      : {};
  };

  const source: ThreadMoveSourceHost = {
    read: async (thread) => {
      const id = idOf(thread);
      const work = id === undefined ? undefined : options.readThread(id);
      if (id === undefined || work === undefined || !work.active) return { status: "missing" };
      return {
        status: "found",
        title: work.title,
        busy: options.isBusy(id),
        limited: options.isLimited(id),
        level: work.access,
        repositoryRemotes: [],
      };
    },
    freeze: (thread) => options.holds.hold(thread),
    unfreeze: (thread) => options.holds.release(thread),
    isFrozen: (thread) => options.holds.isHeld(thread),
    measure: async (thread) => {
      const moved = await movedOf(thread);
      const id = idOf(thread);
      if (moved === undefined || id === undefined) return { status: "unknown" };
      // The very text pack writes, short of the lines that list the bulk
      // parts and the folder's files.
      const bytes = Buffer.byteLength(JSON.stringify(moved));
      // The files row is present exactly when the folder is the thread's own,
      // even with nothing in it, so the move sheet can say the files move.
      const own = options.ownFolder(id);
      const files: ReadonlyArray<MeasuredPartKind> =
        own.status !== "own"
          ? []
          : [
              await measureWorkFolderForMove(own.folder).then(
                (filesBytes): MeasuredPartKind => ({
                  status: "measured",
                  kind: "work-files",
                  bytes: filesBytes,
                }),
                (): MeasuredPartKind => ({ status: "unknown", kind: "work-files" }),
              ),
            ];
      return threadMoveSize([
        { status: "measured", kind: "thread-bundle", bytes },
        ...files,
        ...measureThreadParts(thread, options.parts.source),
      ]);
    },
    pack: async (thread, folder) => {
      const conversation = await movedOf(thread);
      const id = idOf(thread);
      if (conversation === undefined || id === undefined) {
        return { status: "refused", reason: "refused" };
      }
      const bulk = await packThreadParts(thread, folder, options.parts.source);
      const own = options.ownFolder(id);
      let files: MovedWorkFolder | undefined;
      let identities: ReadonlyArray<PackedFileIdentity> = [];
      const filesParts: PackedPart[] = [];
      if (own.status === "own") {
        const partPath = join(folder, `${WORK_FILES_PART}.part`);
        try {
          const captured = await captureWorkFolderForMove({
            folder: own.folder,
            workingDirectory: own.workingDirectory,
            partId: WORK_FILES_PART,
            partPath,
          });
          files = captured.index;
          identities = captured.identities;
        } catch {
          return { status: "refused", reason: "transfer-failed" };
        }
        if (files.partId !== undefined) {
          filesParts.push({ partId: files.partId, kind: "work-files", path: partPath });
        }
        // Kept here before anything is sent, so the erase always finds it.
        await writeNoteAtomically(
          join(folder, WORK_FOLDER_ON_SOURCE),
          JSON.stringify(
            encodeWorkFolderOnSource({ folder: own.folder, index: files, identities }),
          ),
        );
      }
      const moved: MovedWorkThread = {
        ...conversation,
        ...(bulk.index === undefined ? {} : { parts: bulk.index }),
        ...(files === undefined ? {} : { folder: files }),
      };
      const path = join(folder, "thread.json");
      await writeFile(path, JSON.stringify(moved), { mode: 0o600 });
      const part: PackedPart = { partId: "thread", kind: "thread-bundle", path };
      return {
        status: "packed",
        parts: [part, ...filesParts, ...bulk.parts],
        ...(bulk.partsLeftBehind.length === 0 ? {} : { partsLeftBehind: bulk.partsLeftBehind }),
      };
    },
    erase: async ({ thread, moveId }) => {
      const id = idOf(thread);
      if (id === undefined) return { worktreeKept: false };
      // Settled before the purge, because judging the folder reads the thread.
      const kept = await settleFolder(id, String(moveId));
      await options.purge(id);
      // A Work thread owns no managed worktree; a kept folder is its own record.
      return { worktreeKept: false, ...kept };
    },
  };

  const destination: ThreadMoveDestinationHost = {
    acceptsProject: (placement) =>
      placement.mode === "work" &&
      placement.destinationProjectId !== undefined &&
      options.activeWorkProject(placement.destinationProjectId),
    arrive: async ({ thread: planned, offer, parts, opensAt, unlocked }) => {
      const id = idOf(planned);
      if (id === undefined || offer.destinationProjectId === undefined) {
        return { status: "refused", reason: "transfer-failed" };
      }
      const bundle = offer.manifest.parts.find((part) => part.kind === "thread-bundle");
      const path = bundle === undefined ? undefined : parts.get(bundle.partId);
      if (path === undefined) return { status: "refused", reason: "transfer-failed" };
      let moved: MovedWorkThread;
      try {
        moved = decodeMovedWorkThread(JSON.parse(await readFile(path, "utf8")));
      } catch {
        return { status: "refused", reason: "transfer-failed" };
      }
      const history = {
        threadId: planned.threadId,
        moveId: String(offer.moveId),
        entries: moved.entries,
      };
      // Bulk parts are re-homed under ids the move derives, so a second try
      // records nothing twice.
      const rehome = async () =>
        (
          await rehomeThreadParts({
            index: moved.parts,
            parts,
            moveId: String(offer.moveId),
            thread: planned,
            projectId: String(offer.destinationProjectId),
            destination: options.parts.destination,
          })
        ).status === "carried"
          ? ({ status: "arrived", thread: planned } as const)
          : ({ status: "refused", reason: "transfer-failed" } as const);
      // A thread already opened under the planned id was opened by an earlier
      // try that stopped before it was recorded: hold it and open no second.
      // That try landed the files before opening the thread, and may have
      // stopped before the history was kept or every part re-homed, so they
      // are now (a second import keeps the first), before the source is told
      // it arrived and erases the only other copy.
      if (workThreadOf(planned) !== undefined) {
        options.holds.hold(planned);
        options.journalHistory(history);
        return rehome();
      }
      if (!options.activeWorkProject(String(offer.destinationProjectId))) {
        return { status: "refused", reason: "no-eligible-project" };
      }
      const provider = options.resolveProvider(moved.providerDriverKind, String(moved.modelId));
      if (provider === undefined) return { status: "refused", reason: "no-matching-provider" };
      let workingDirectory: ThreadWorkingDirectory | undefined;
      let bindingRevisionId: string | undefined;
      if (moved.folder !== undefined) {
        const filesPartId = moved.folder.partId;
        const filesPart =
          filesPartId === undefined
            ? undefined
            : offer.manifest.parts.find(
                (part) => part.partId === filesPartId && part.kind === "work-files",
              );
        const landing = options.landingRoot(String(offer.destinationProjectId));
        if (landing === undefined) return { status: "refused", reason: "no-eligible-project" };
        if (filesPartId !== undefined && filesPart === undefined) {
          return { status: "refused", reason: "transfer-failed" };
        }
        // Landed before the thread opens: a retry that finds the thread
        // knows its files are in place, and one that does not finds this
        // landing and uses it rather than landing a second copy.
        const landed = await landWorkFolderFromMove({
          root: landing.root,
          index: moved.folder,
          partPath: filesPart === undefined ? undefined : parts.get(filesPart.partId),
          moveId: String(offer.moveId),
        }).catch(() => ({ status: "refused" as const }));
        if (landed.status === "refused") return { status: "refused", reason: "transfer-failed" };
        workingDirectory = landed.workingDirectory;
        bindingRevisionId = landing.bindingRevisionId;
      }
      options.holds.hold(planned);
      try {
        await options.createThread({
          threadId: id,
          projectId: String(offer.destinationProjectId),
          title: moved.title,
          provider,
          ...(workingDirectory === undefined ? {} : { workingDirectory }),
          ...(bindingRevisionId === undefined ? {} : { bindingRevisionId }),
          ...(opensAt === undefined ? {} : { opensAt }),
          ...(moved.externalContentIngested || !unlocked
            ? {
                inheritedMark: {
                  sourceLabel: "moved-thread",
                  contentReference: `moved-thread-${String(offer.moveId)}`,
                },
              }
            : {}),
        });
      } catch {
        options.holds.release(planned);
        return { status: "refused", reason: "transfer-failed" };
      }
      options.journalHistory(history);
      return rehome();
    },
    activate: async (thread) => options.holds.release(thread),
    discard: async (thread) => {
      options.holds.release(thread);
      const id = idOf(thread);
      if (id !== undefined && options.readThread(id) !== undefined) await options.purge(id);
    },
  };

  return { source, destination };
}

/**
 * Replaces the source's folder note whole: written beside it, then renamed
 * over it. Written in place, a host that stops mid-write would leave the note
 * empty and lose the record of a clean-up that had set files aside.
 */
async function writeNoteAtomically(path: string, text: string): Promise<void> {
  const staging = `${path}.${process.pid}.tmp`;
  await writeFile(staging, text, { mode: 0o600 });
  await rename(staging, path);
}

function isMissingFile(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}
