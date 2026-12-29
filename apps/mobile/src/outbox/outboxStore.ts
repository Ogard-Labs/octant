import {
  MOBILE_ATTACHMENT_MAX_BYTES,
  type MobileAttachmentHold,
  type MobileRemoteTransport,
  type MobileSendResult,
  type MobileWaitingThreadResult,
} from "@octant/client-runtime";
import { MOBILE_COPY } from "../copy";
import { TURN_ATTACHMENT_LIMITS } from "../inbox/thread/uploadThreadAttachment";
import {
  addWaiting,
  dropHostsNotIn,
  dueMessages,
  EMPTY_OUTBOX,
  markAttempted,
  markFilesGone,
  markNotTaken,
  markOnComputer,
  markRefused,
  markStarted,
  MAX_WAITING_FILE_BYTES,
  parseOutbox,
  removeWaiting,
  tryAgain,
  waitingFileBytes,
  waitingFileIds,
  type Outbox,
  type Pairing,
  type WaitingFile,
  type WaitingMessage,
} from "./outbox";
import type { FileToKeep, SealedFiles } from "./sealedFiles";
import { WAITING_FILES_COPY } from "./waitingFilesCopy";

/** A computer whose session is ready, and the pairing that made it so. */
export interface OutboxTarget {
  readonly hostId: string;
  readonly pairing: Pairing;
  readonly transport: MobileRemoteTransport;
  readonly toolsOff?: (message: WaitingMessage) => boolean;
}

export interface OutboxPorts {
  readonly load: () => Promise<string | null>;
  readonly keep: (text: string | undefined) => Promise<void>;
  readonly send: (input: {
    readonly transport: MobileRemoteTransport;
    readonly message: WaitingMessage;
    readonly stillWanted: () => boolean;
  }) => Promise<MobileSendResult>;
  /** Why a message is held for the person, in words. */
  readonly reasons: Readonly<Record<"tooOld" | "otherComputer" | "pairedAgain", string>>;
  readonly now: () => Date;
  /** Where files and new threads may wait too. */
  readonly files?: OutboxFilePorts;
}

export interface OutboxFilePorts {
  readonly sealed: SealedFiles;
  /** Puts one file on the computer under its own id. */
  readonly upload: (input: {
    readonly transport: MobileRemoteTransport;
    readonly message: WaitingMessage;
    readonly file: WaitingFile;
    readonly bytes: Uint8Array;
  }) => Promise<MobileAttachmentHold>;
  /** Makes the thread the message is to start, or finds it made. */
  readonly start: (input: {
    readonly transport: MobileRemoteTransport;
    readonly message: WaitingMessage;
  }) => Promise<MobileWaitingThreadResult>;
}

/** A file as the composer has it, before it is sealed. */
export interface FileToWait {
  readonly id: string;
  readonly displayName: string;
  readonly mediaType: string;
  /** Absent for one handed over already uploaded, of which the phone has no copy. */
  readonly copy?: FileToKeep;
  readonly onComputer?: boolean;
}

export interface ReplacementFile {
  readonly displayName: string;
  readonly mediaType: string;
  readonly copy: FileToKeep;
}

export interface TakenBack {
  readonly message: WaitingMessage;
  readonly files: ReadonlyArray<FileToWait>;
  /** The files the phone could no longer open, by name. */
  readonly gone: ReadonlyArray<string>;
}

/** What the store is doing for a message that is on its way. */
export interface OutboxProgress {
  readonly id: string;
  readonly step:
    | { readonly kind: "start" }
    | { readonly kind: "file"; readonly at: number; readonly count: number };
}

export interface OutboxSnapshot {
  readonly outbox: Outbox;
  /** Still occupying their turn in memory, already excluded from disk. */
  readonly deleting?: ReadonlySet<string>;
  readonly progress?: OutboxProgress | undefined;
  /** The last change could not be kept, so it is lost if the app closes. */
  readonly unsaved: boolean;
}

// A computer that is there but does not answer is asked again after this.
const ASK_AGAIN_MS = 15_000;
const READ_AGAIN_MS = 5_000;

/**
 * The messages that wait, for as long as the app runs. One object outlives the
 * screens, which the app closes whenever it leaves the front: a send that was
 * under way then comes back to the state as it is, never to a copy of its own.
 */
export class OutboxStore {
  readonly #ports: OutboxPorts;
  #snapshot: OutboxSnapshot = { outbox: EMPTY_OUTBOX, unsaved: false };
  #loaded = false;
  #loading = false;
  #targets: ReadonlyArray<OutboxTarget> = [];
  #onSent: () => void = () => undefined;
  // Counts the times the app came to the front with its lock open. A send
  // belongs to one of them and is not started for an earlier one.
  #generation = 0;
  #attached = false;
  #pumping: number | undefined;
  #again = false;
  // Messages being taken back, which do not leave the phone meanwhile.
  readonly #deletions = new Map<string, ReturnType<typeof setTimeout>>();
  readonly #editing = new Set<string>();
  // Files being sealed for a message the list does not name yet.
  readonly #sealing = new Set<string>();
  // The files known to lie on the phone, until the list lets go of them.
  readonly #kept = new Set<string>();
  #timer: ReturnType<typeof setTimeout> | undefined;
  readonly #listeners = new Set<() => void>();

  constructor(ports: OutboxPorts) {
    this.#ports = ports;
  }

  readonly read = (): OutboxSnapshot => this.#snapshot;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  /** The app is open and these computers are ready; the answer closes it again. */
  attach(): () => void {
    this.#generation += 1;
    this.#attached = true;
    const generation = this.#generation;
    void this.#load();
    return () => {
      if (this.#generation !== generation) return;
      this.#generation += 1;
      this.#attached = false;
      this.#targets = [];
      clearTimeout(this.#timer);
      for (const id of this.#deletions.keys()) this.#finishDelete(id);
    };
  }

  setTargets(targets: ReadonlyArray<OutboxTarget>, onSent: () => void): void {
    this.#targets = targets;
    this.#onSent = onSent;
    void this.#pump();
  }

  /** Keeps a message for its computer, or says why it cannot. */
  keep(message: WaitingMessage): "added" | "full" | "too-long" | "empty" {
    const result = addWaiting(this.#snapshot.outbox, message);
    if (result.status === "added") void this.#change(() => result.outbox).then(() => this.#pump());
    return result.status;
  }

  /**
   * Seals the message's files and then keeps it. The files come first, so the
   * list never names one that is not there; a file that cannot be kept takes
   * the others with it, and the answer says which and why.
   */
  async keepWithFiles(
    message: WaitingMessage,
    files: ReadonlyArray<FileToWait>,
  ): Promise<{ readonly status: "added" } | { readonly status: "refused"; readonly why: string }> {
    if (this.#snapshot.outbox.messages.some((held) => held.id === message.id))
      return { status: "added" };
    const ports = this.#ports.files;
    const kept: WaitingFile[] = [];
    const refuse = (why: string) => {
      for (const file of kept) ports?.sealed.remove(file.id);
      return { status: "refused", why } as const;
    };
    // Refused for its words before anything is sealed.
    const words = addWaiting(this.#snapshot.outbox, message).status;
    if (words !== "added") return refuse(MOBILE_COPY.outboxRefusal[words]);
    const limit = TURN_ATTACHMENT_LIMITS[message.mode];
    if (files.length > limit) return refuse(WAITING_FILES_COPY.tooMany(limit));
    for (const file of files) this.#sealing.add(file.id);
    try {
      for (const { copy, ...file } of files) {
        if (copy === undefined || ports === undefined) {
          if (file.onComputer !== true) return refuse(WAITING_FILES_COPY.noCopy(file.displayName));
          kept.push({ ...file, byteLength: 0 });
          continue;
        }
        const taken =
          waitingFileBytes(this.#snapshot.outbox) +
          waitingFileBytes({ messages: [{ ...message, files: kept }] });
        const size = ports.sealed.size(copy);
        if (
          size !== undefined &&
          size <= MOBILE_ATTACHMENT_MAX_BYTES &&
          taken + size > MAX_WAITING_FILE_BYTES
        )
          return refuse(WAITING_FILES_COPY.phoneFull(file.displayName));
        const result = await ports.sealed.keep(file.id, copy, MOBILE_ATTACHMENT_MAX_BYTES);
        if (result.status !== "kept") return refuse(whyNotKept(result.status, file.displayName));
        kept.push({ ...file, key: result.key, byteLength: result.byteLength });
      }
      const added = addWaiting(this.#snapshot.outbox, {
        ...message,
        ...(kept.length === 0 ? {} : { files: kept }),
      });
      if (added.status !== "added") return refuse(MOBILE_COPY.outboxRefusal[added.status]);
      for (const file of kept) if (file.key !== undefined) this.#kept.add(file.id);
      await this.#change(() => added.outbox);
      void this.#pump();
      return { status: "added" };
    } finally {
      for (const file of files) this.#sealing.delete(file.id);
    }
  }

  /**
   * Takes a message off the list to be changed, with its files as opened
   * copies and the names of those that are gone. It does not leave the phone
   * meanwhile; one that has already is not taken back. An app that closed while
   * the files opened has no page left to take it, so the message stays.
   */
  async takeBack(id: string): Promise<TakenBack | undefined> {
    const held = () => {
      const message = this.#snapshot.outbox.messages.find((entry) => entry.id === id);
      return message?.attempted === true || this.#deletions.has(id) ? undefined : message;
    };
    const message = held();
    if (message === undefined || this.#editing.has(id)) return undefined;
    this.#editing.add(id);
    const generation = this.#generation;
    const files: FileToWait[] = [];
    const gone: string[] = [];
    try {
      for (const { key, byteLength, ...file } of message.files ?? []) {
        const uri =
          key === undefined
            ? undefined
            : await this.#ports.files?.sealed.copyOut({ ...file, key, byteLength });
        if (uri !== undefined) files.push({ ...file, copy: { uri } });
        else if (key === undefined && file.onComputer === true) files.push(file);
        else gone.push(file.displayName);
      }
      const now = held();
      if (now === undefined || this.#generation !== generation) {
        for (const { copy } of files)
          if (copy?.uri !== undefined) this.#ports.files?.sealed.discardCopy(copy.uri);
        return undefined;
      }
      await this.#change((outbox) => removeWaiting(outbox, id));
      return { message: now, files, gone };
    } finally {
      this.#editing.delete(id);
      void this.#pump();
    }
  }

  /**
   * Repairs a blocked message in place. Only a refused message that cannot
   * already be on its computer may change. A picker can outlive that message,
   * the session, or the person choosing it. A separate Send again resumes it.
   */
  async repairFile(
    message: WaitingMessage,
    file: WaitingFile,
    replacement: ReplacementFile | undefined,
    stillAllowed: () => boolean,
  ): Promise<string | undefined> {
    const { id, files } = message;
    const generation = this.#generation;
    const current = () =>
      this.#attached &&
      generation === this.#generation &&
      !this.#deletions.has(id) &&
      this.#snapshot.outbox.messages.includes(message) &&
      stillAllowed();
    if (
      message.attempted ||
      message.refused === undefined ||
      !files?.includes(file) ||
      this.#editing.has(id) ||
      !current()
    )
      return WAITING_FILES_COPY.noLongerHeld;
    this.#editing.add(id);
    try {
      let fresh: WaitingFile | undefined;
      if (replacement !== undefined) {
        const sealed = this.#ports.files?.sealed;
        if (sealed === undefined) return WAITING_FILES_COPY.noCopy(replacement.displayName);
        const { displayName, mediaType, copy } = replacement;
        const fileId = globalThis.crypto.randomUUID();
        const kept = await sealed.keep(fileId, copy, MOBILE_ATTACHMENT_MAX_BYTES);
        if (kept.status !== "kept") return whyNotKept(kept.status, displayName);
        if (!current()) {
          sealed.remove(fileId);
          return WAITING_FILES_COPY.noLongerHeld;
        }
        const released = file.key === undefined ? 0 : file.byteLength;
        if (
          waitingFileBytes(this.#snapshot.outbox) - released + kept.byteLength >
          MAX_WAITING_FILE_BYTES
        ) {
          sealed.remove(fileId);
          return WAITING_FILES_COPY.phoneFull(displayName);
        }
        this.#kept.add(fileId);
        fresh = { id: fileId, displayName, mediaType, key: kept.key, byteLength: kept.byteLength };
      }
      const remaining = files.flatMap((entry) => (entry !== file ? [entry] : fresh ? [fresh] : []));
      const { files: _old, ...words } = message;
      const repaired: WaitingMessage = {
        ...words,
        refused: WAITING_FILES_COPY.changed,
        ...(remaining.length === 0 ? {} : { files: remaining }),
      };
      const saved = await this.#change((outbox) => ({
        messages: outbox.messages.map((entry) => (entry === message ? repaired : entry)),
      }));
      return saved ? undefined : MOBILE_COPY.outboxUnsaved;
    } finally {
      this.#editing.delete(id);
      void this.#pump();
    }
  }

  // Omit the message from the next write immediately, so restarting the app
  // cannot send a deletion. Its sealed copies and position in the thread stay
  // in memory until the Undo offer expires. A stale row can never silently
  // delete a message that started sending while it was on screen.
  discard(message: WaitingMessage): void {
    const { id } = message;
    if (
      !this.#attached ||
      !this.#snapshot.outbox.messages.includes(message) ||
      this.#editing.has(id) ||
      this.#deletions.has(id)
    )
      return;
    if (message.attempted) return this.remove(id);
    this.#deletions.set(
      id,
      setTimeout(() => this.#finishDelete(id), 6_000),
    );
    this.#publish({ ...this.#snapshot, deleting: new Set(this.#deletions.keys()) });
    void this.#change((outbox) => outbox);
  }

  undoDiscard(id: string): void {
    if (!this.#deletions.has(id)) return;
    clearTimeout(this.#deletions.get(id));
    this.#deletions.delete(id);
    this.#publish({ ...this.#snapshot, deleting: new Set(this.#deletions.keys()) });
    void this.#change((outbox) => outbox).then(() => this.#pump());
  }

  #finishDelete(id: string): void {
    clearTimeout(this.#deletions.get(id));
    this.#deletions.delete(id);
    this.remove(id);
    this.#publish({ ...this.#snapshot, deleting: new Set(this.#deletions.keys()) });
  }

  remove(id: string): void {
    void this.#change((outbox) => removeWaiting(outbox, id)).then(() => this.#pump());
  }

  tryAgain(id: string, pairing: Pairing | undefined): void {
    if (this.#editing.has(id) || this.#deletions.has(id)) return;
    void this.#change((outbox) => tryAgain(outbox, id, this.#ports.now(), pairing)).then(() =>
      this.#pump(),
    );
  }

  /** Only a list of computers that was read whole; it says which are left. */
  keepHosts(hostIds: ReadonlySet<string>): void {
    if (!this.#loaded) return;
    if (dropHostsNotIn(this.#snapshot.outbox, hostIds) !== this.#snapshot.outbox)
      void this.#change((outbox) => dropHostsNotIn(outbox, hostIds));
  }

  #publish(snapshot: OutboxSnapshot): void {
    this.#snapshot = snapshot;
    for (const listener of this.#listeners) listener();
  }

  /** Whether the change was kept. Nothing is written over what was not yet read. */
  async #change(next: (outbox: Outbox) => Outbox): Promise<boolean> {
    const outbox = next(this.#snapshot.outbox);
    if (outbox !== this.#snapshot.outbox) this.#publish({ ...this.#snapshot, outbox });
    if (!this.#loaded) {
      // Nothing is kept until the phone's list is read, so a change made
      // before then is unsaved until the read lets it be written.
      if (outbox.messages.length > 0 && !this.#snapshot.unsaved)
        this.#publish({ ...this.#snapshot, unsaved: true });
      return false;
    }
    try {
      const persisted =
        this.#deletions.size === 0
          ? outbox
          : { messages: outbox.messages.filter((message) => !this.#deletions.has(message.id)) };
      await this.#ports.keep(
        persisted.messages.length === 0 ? undefined : JSON.stringify(persisted),
      );
      if (this.#snapshot.unsaved) this.#publish({ ...this.#snapshot, unsaved: false });
      // A later edit can have published before this earlier write finished.
      if (this.#snapshot.outbox === outbox) this.#letGoOfFiles();
      return true;
    } catch {
      if (!this.#snapshot.unsaved) this.#publish({ ...this.#snapshot, unsaved: true });
      return false;
    }
  }

  /** Only once the list no longer names them where it is kept. */
  #letGoOfFiles(): void {
    const named = waitingFileIds(this.#snapshot.outbox);
    for (const id of this.#kept) {
      if (named.has(id)) continue;
      this.#kept.delete(id);
      this.#ports.files?.sealed.remove(id);
    }
  }

  async #load(): Promise<void> {
    if (this.#loaded || this.#loading) {
      void this.#pump();
      return;
    }
    this.#loading = true;
    try {
      const kept = parseOutbox(await this.#ports.load());
      this.#loaded = true;
      for (const id of waitingFileIds(kept)) this.#kept.add(id);
      await this.#change((outbox) => ({ messages: [...kept.messages, ...outbox.messages] }));
      this.#ports.files?.sealed.sweep(
        new Set([...waitingFileIds(this.#snapshot.outbox), ...this.#sealing]),
      );
      void this.#pump();
    } catch {
      // Not read is not empty: it is read again, and not written over.
      this.#later(() => void this.#load(), READ_AGAIN_MS);
    } finally {
      this.#loading = false;
    }
  }

  #later(act: () => void, after: number): void {
    const generation = this.#generation;
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => {
      if (this.#generation === generation) act();
    }, after);
  }

  async #pump(): Promise<void> {
    const generation = this.#generation;
    if (!this.#attached || !this.#loaded) return;
    if (this.#pumping === generation) {
      // Something changed while it ran, which it may already have passed.
      this.#again = true;
      return;
    }
    this.#pumping = generation;
    this.#again = false;
    let unreached = false;
    const tried = new Set<string>();
    try {
      for (;;) {
        const next = this.#next(tried);
        if (next === undefined) return;
        tried.add(next.message.id);
        const result = await this.#send(next, generation);
        if (result === "unreachable") unreached = true;
        if (this.#generation !== generation) return;
      }
    } finally {
      if (this.#pumping === generation) {
        this.#pumping = undefined;
        if (this.#again) void this.#pump();
        else if (unreached) this.#later(() => void this.#pump(), ASK_AGAIN_MS);
      }
    }
  }

  /** Takes one message as far as its computer lets it go. */
  async #send(
    next: { readonly target: OutboxTarget; readonly message: WaitingMessage },
    generation: number,
  ): Promise<"settled" | "unreachable"> {
    const { id } = next.message;
    const now = () => this.#snapshot.outbox.messages.find((entry) => entry.id === id);
    const stillWanted = () => {
      const message = now();
      return (
        this.#generation === generation &&
        message !== undefined &&
        !this.#editing.has(id) &&
        !this.#deletions.has(id) &&
        !next.target.toolsOff?.(message)
      );
    };
    // One that may have arrived is asked about before its files go up again.
    if (next.message.attempted !== true) {
      const ready = await this.#prepare(next.target, id, stillWanted);
      if (ready !== "ready") return ready;
    }
    for (let again = false; ; again = true) {
      if (!stillWanted()) return "settled";
      // Marked and kept before it leaves: a message on its way, or one a crash
      // cut off, is not offered for editing into a second one.
      const marked = await this.#change((outbox) => markAttempted(outbox, id));
      const message = now();
      if (message === undefined || !stillWanted()) return "settled";
      const result = marked
        ? await this.#ports
            .send({ transport: next.target.transport, message, stillWanted })
            .catch((): MobileSendResult => ({ status: "unreachable" }))
        : ({ status: "unreachable" } as const);
      // What the computer said is true however long the app was away.
      if (result.status === "queued") {
        await this.#change((outbox) => removeWaiting(outbox, id));
        this.#onSent();
        return "settled";
      }
      if (result.status === "withdrawn") return "settled";
      if (result.status === "unreachable") return "unreachable";
      const filesGone = result.reason === "content-unavailable" && message.files !== undefined;
      if (filesGone) {
        // It did not take the message, and lost the files with a restart.
        await this.#change((outbox) => markNotTaken(markFilesGone(outbox, id), id));
        if (!again && message.files.some((file) => file.key !== undefined)) {
          const ready = await this.#prepare(next.target, id, stillWanted);
          if (ready !== "ready") return ready;
          continue;
        }
      }
      await this.#change((outbox) => markRefused(outbox, id, result.message));
      return "settled";
    }
  }

  /**
   * Makes the thread and puts the files on the computer. Every step is kept as
   * it is done and asks under the ids chosen when the message was written, so
   * one that is cut off goes on from there and none is done twice.
   */
  async #prepare(
    target: OutboxTarget,
    id: string,
    stillWanted: () => boolean,
  ): Promise<"ready" | "settled" | "unreachable"> {
    const ports = this.#ports.files;
    const now = () => this.#snapshot.outbox.messages.find((entry) => entry.id === id);
    const first = now();
    if (first === undefined || !stillWanted()) return "settled";
    if (ports === undefined || (first.start === undefined && first.files === undefined))
      return "ready";
    const { transport } = target;
    const refuse = async (why: string) => {
      await this.#change((outbox) => markRefused(outbox, id, why));
      return "settled" as const;
    };
    try {
      if (first.start !== undefined) {
        this.#show({ id, step: { kind: "start" } });
        const made = await ports
          .start({ transport, message: first })
          .catch(() => ({ status: "unreachable" }) as const);
        if (made.status === "unreachable") return "unreachable";
        if (made.status === "refused") return await refuse(made.message);
        await this.#change((outbox) => markStarted(outbox, id, made.mode));
        this.#onSent();
      }
      const count = first.files?.length ?? 0;
      for (const [index, { id: fileId }] of (first.files ?? []).entries()) {
        const message = now();
        const file = message?.files?.find((entry) => entry.id === fileId);
        if (message === undefined || !stillWanted()) return "settled";
        if (file === undefined || file.onComputer === true) continue;
        this.#show({ id, step: { kind: "file", at: index + 1, count } });
        const { key } = file;
        const bytes = key === undefined ? undefined : await ports.sealed.open({ ...file, key });
        if (bytes === undefined) return await refuse(WAITING_FILES_COPY.lost(file.displayName));
        if (!stillWanted()) return "settled";
        const held = await ports
          .upload({ transport, message, file, bytes })
          .catch(() => ({ status: "unreachable" }) as const);
        if (held.status === "unreachable") return "unreachable";
        if (held.status === "refused")
          return await refuse(WAITING_FILES_COPY.fileRefused(file.displayName, held.message));
        // An unclear answer is settled by the message, which names the file.
        if (held.status === "held")
          await this.#change((outbox) => markOnComputer(outbox, id, fileId));
      }
      return stillWanted() ? "ready" : "settled";
    } finally {
      this.#show(undefined);
    }
  }

  #show(progress: OutboxProgress | undefined): void {
    if (progress !== this.#snapshot.progress) this.#publish({ ...this.#snapshot, progress });
  }

  #next(
    tried: ReadonlySet<string>,
  ): { readonly target: OutboxTarget; readonly message: WaitingMessage } | undefined {
    for (const target of this.#targets) {
      const { held, send } = dueMessages(this.#snapshot.outbox, target, this.#ports.now());
      for (const { message, why } of held)
        void this.#change((outbox) => markRefused(outbox, message.id, this.#ports.reasons[why]));
      const message = send.find(
        (entry) =>
          !tried.has(entry.id) &&
          !this.#deletions.has(entry.id) &&
          !this.#editing.has(entry.id) &&
          !target.toolsOff?.(entry),
      );
      if (message !== undefined) return { target, message };
    }
    return undefined;
  }
}

function whyNotKept(
  status: "empty" | "too-large" | "unreadable" | "no-room",
  name: string,
): string {
  if (status === "no-room") return WAITING_FILES_COPY.noRoom;
  if (status === "empty") return WAITING_FILES_COPY.empty(name);
  if (status === "too-large") return WAITING_FILES_COPY.tooLarge(name);
  return WAITING_FILES_COPY.unreadable(name);
}
