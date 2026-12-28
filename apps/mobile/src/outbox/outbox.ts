import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { MobileInboxMode, MobileWaitingThread } from "@octant/client-runtime";
import {
  SideChatDraftReturnReferences,
  type SideChatDraftReturnReference,
} from "@octant/contracts";
import { Schema } from "effect";
import { WAITING_FILES_COPY } from "./waitingFilesCopy";

/**
 * Messages written while their computer could not be reached, with their files
 * and, for a new thread, what it is to be. Nothing else waits: an approval, an
 * answer, a stop or any other action is taken by the computer when it is made,
 * or not at all.
 */
export interface Pairing {
  /** The computer's own key, which another that takes its id does not have. */
  readonly hostKeyFingerprint: string;
  /** This phone's key there, new each time it is paired. */
  readonly keyId: string;
}

/** A file of a waiting message. The list names it; its bytes lie sealed apart. */
export interface WaitingFile {
  /** The id it is uploaded under, chosen when it was picked and the same each time. */
  readonly id: string;
  readonly displayName: string;
  readonly mediaType: string;
  readonly byteLength: number;
  /** Opens the phone's copy; absent when only the computer has the file. */
  readonly key?: string;
  /** The computer said that it holds the file. */
  readonly onComputer?: boolean;
}

/** What a thread that does not exist yet is to be; `threadId` is chosen with it. */
export interface WaitingStart extends Omit<MobileWaitingThread, "mode" | "threadId"> {
  /** The Project's name as the phone last knew it, to say where it will start. */
  readonly projectName?: string;
}

export interface WaitingMessage {
  /** The computer's own id for it, the same for every attempt, so it is taken once. */
  readonly id: string;
  readonly hostId: string;
  readonly mode: MobileInboxMode;
  readonly threadId: string;
  readonly text: string;
  /** The pairing it was written under; it is sent by itself under no other. */
  readonly pairing: Pairing;
  readonly writtenAt: string;
  /** Why it waits on the person: the computer's refusal, or its age. */
  readonly refused?: string;
  /** It was sent and no answer came, so its computer may already have it. */
  readonly attempted?: boolean;
  /**
   * The person typed it. Every attempt says so alike: the computer takes a
   * repeat under the same id only as the same message.
   */
  readonly typedByPerson?: boolean;
  /** Relative `@file` paths picked in the composer for Work/Code turns. */
  readonly fileMentionPaths?: ReadonlyArray<string>;
  /** The Side Chat replies in its words; the computer checks each as it takes the message. */
  readonly sideChatReturns?: ReadonlyArray<SideChatDraftReturnReference>;
  readonly files?: ReadonlyArray<WaitingFile>;
  /** The thread is made first; taken off once the computer has it. */
  readonly start?: WaitingStart;
}

export interface Outbox {
  readonly messages: ReadonlyArray<WaitingMessage>;
}

export const EMPTY_OUTBOX: Outbox = { messages: [] };

const MAX_MESSAGES = 50;
const MAX_CHARACTERS = 20_000;
/**
 * All the files that wait, together. It holds the fullest message a computer
 * takes, twenty files of 10 MiB, so what the composer accepts can always wait,
 * and is little beside what a phone has to give.
 */
export const MAX_WAITING_FILE_BYTES = 200 * 1024 * 1024;
/** A thread moves on; older words are offered back rather than sent on their own. */
const SENT_WITHIN_MS = 24 * 60 * 60 * 1_000;

type Thread = Pick<WaitingMessage, "hostId" | "mode" | "threadId">;

const threadKey = (thread: Thread): string => `${thread.hostId}:${thread.mode}:${thread.threadId}`;

export function addWaiting(
  outbox: Outbox,
  message: WaitingMessage,
): { readonly status: "added" | "full" | "too-long" | "empty"; readonly outbox: Outbox } {
  if (message.text.trim().length === 0) return { status: "empty", outbox };
  if (message.text.length > MAX_CHARACTERS) return { status: "too-long", outbox };
  // Held already: a send and its lost answer can both bring it here.
  if (outbox.messages.some((held) => held.id === message.id)) return { status: "added", outbox };
  if (outbox.messages.length >= MAX_MESSAGES) return { status: "full", outbox };
  return { status: "added", outbox: { messages: [...outbox.messages, message] } };
}

export function removeWaiting(outbox: Outbox, id: string): Outbox {
  return { messages: outbox.messages.filter((message) => message.id !== id) };
}

export function markRefused(outbox: Outbox, id: string, reason: string): Outbox {
  return {
    messages: outbox.messages.map((message) =>
      message.id === id ? { ...message, refused: reason } : message,
    ),
  };
}

/** What the phone's own copies take; a file only the computer has takes nothing. */
export function waitingFileBytes(outbox: Outbox): number {
  let bytes = 0;
  for (const message of outbox.messages)
    for (const file of message.files ?? []) if (file.key !== undefined) bytes += file.byteLength;
  return bytes;
}

/** The files the list still names, by the ids their sealed copies lie under. */
export function waitingFileIds(outbox: Outbox): ReadonlySet<string> {
  return new Set(outbox.messages.flatMap((entry) => (entry.files ?? []).map((file) => file.id)));
}

const changed = (
  outbox: Outbox,
  id: string,
  change: (message: WaitingMessage) => WaitingMessage,
): Outbox =>
  outbox.messages.some((message) => message.id === id)
    ? {
        messages: outbox.messages.map((message) => (message.id === id ? change(message) : message)),
      }
    : outbox;

export function markOnComputer(outbox: Outbox, id: string, fileId: string): Outbox {
  return changed(outbox, id, (message) => ({
    ...message,
    files: (message.files ?? []).map((file) =>
      file.id === fileId ? { ...file, onComputer: true } : file,
    ),
  }));
}

/** The computer lost what it held, so every file the phone has goes up again. */
function toUploadAgain(message: WaitingMessage): WaitingMessage {
  return message.files === undefined
    ? message
    : {
        ...message,
        files: message.files.map((file) => {
          if (file.key === undefined) return file;
          const { onComputer: _onComputer, ...rest } = file;
          return rest;
        }),
      };
}

export function markFilesGone(outbox: Outbox, id: string): Outbox {
  return changed(outbox, id, toUploadAgain);
}

/** The computer has said no to it, so it is not on its way and may be changed. */
export function markNotTaken(outbox: Outbox, id: string): Outbox {
  return changed(outbox, id, ({ attempted: _attempted, ...message }) => message);
}

/** The thread is made. The message is an ordinary follow-up to it from here. */
export function markStarted(outbox: Outbox, id: string, mode: MobileInboxMode): Outbox {
  return changed(outbox, id, ({ start: _start, ...message }) => ({ ...message, mode }));
}

export function markAttempted(outbox: Outbox, id: string): Outbox {
  return outbox.messages.some((message) => message.id === id && message.attempted !== true)
    ? {
        messages: outbox.messages.map((message) =>
          message.id === id ? { ...message, attempted: true } : message,
        ),
      }
    : outbox;
}

/** The person says it still applies. It keeps its id, so it is still taken once. */
export function tryAgain(
  outbox: Outbox,
  id: string,
  now: Date,
  pairing?: Pairing | undefined,
): Outbox {
  return {
    messages: outbox.messages.map((message) => {
      if (message.id !== id) return message;
      const { refused: _refused, ...rest } = message;
      // A new pairing with the same computer is the person's to accept. Another
      // computer under its id is not the one they wrote to.
      const under =
        pairing !== undefined && pairing.hostKeyFingerprint === message.pairing.hostKeyFingerprint
          ? pairing
          : message.pairing;
      return toUploadAgain({ ...rest, pairing: under, writtenAt: now.toISOString() });
    }),
  };
}

/** A computer taken off the phone takes the words written for it along. */
export function dropHostsNotIn(outbox: Outbox, hostIds: ReadonlySet<string>): Outbox {
  const messages = outbox.messages.filter((message) => hostIds.has(message.hostId));
  return messages.length === outbox.messages.length ? outbox : { messages };
}

export function waitingFor(outbox: Outbox, thread: Thread): ReadonlyArray<WaitingMessage> {
  return outbox.messages.filter((message) => threadKey(message) === threadKey(thread));
}

/**
 * The next message of each thread on this computer. A thread's messages go in
 * the order they were written, so one that waits on the person holds the rest.
 */
export function dueMessages(
  outbox: Outbox,
  target: { readonly hostId: string; readonly pairing: Pairing },
  now: Date,
): {
  readonly send: ReadonlyArray<WaitingMessage>;
  readonly held: ReadonlyArray<{
    readonly message: WaitingMessage;
    readonly why: "tooOld" | "otherComputer" | "pairedAgain";
  }>;
} {
  const seen = new Set<string>();
  const send: WaitingMessage[] = [];
  const held: Array<{
    message: WaitingMessage;
    why: "tooOld" | "otherComputer" | "pairedAgain";
  }> = [];
  for (const message of outbox.messages) {
    if (message.hostId !== target.hostId || seen.has(threadKey(message))) continue;
    seen.add(threadKey(message));
    if (message.refused !== undefined) continue;
    if (message.pairing.hostKeyFingerprint !== target.pairing.hostKeyFingerprint)
      held.push({ message, why: "otherComputer" });
    else if (message.pairing.keyId !== target.pairing.keyId)
      held.push({ message, why: "pairedAgain" });
    else if (now.getTime() - Date.parse(message.writtenAt) >= SENT_WITHIN_MS)
      held.push({ message, why: "tooOld" });
    else send.push(message);
  }
  return { send, held };
}

const areReturns = Schema.is(SideChatDraftReturnReferences);

function isMessage(value: unknown): value is WaitingMessage {
  if (typeof value !== "object" || value === null) return false;
  const entry = value as Readonly<Record<string, unknown>>;
  const pairing = entry.pairing as Readonly<Record<string, unknown>> | null | undefined;
  return (
    typeof pairing === "object" &&
    pairing !== null &&
    typeof pairing.hostKeyFingerprint === "string" &&
    typeof pairing.keyId === "string" &&
    ["id", "hostId", "threadId", "text", "writtenAt"].every(
      (key) => typeof entry[key] === "string",
    ) &&
    (entry.mode === THREAD_ROUTE.text ||
      entry.mode === THREAD_ROUTE.folder ||
      entry.mode === THREAD_ROUTE.checkout) &&
    (entry.refused === undefined || typeof entry.refused === "string") &&
    (entry.attempted === undefined || typeof entry.attempted === "boolean") &&
    (entry.typedByPerson === undefined || typeof entry.typedByPerson === "boolean") &&
    (entry.fileMentionPaths === undefined ||
      (Array.isArray(entry.fileMentionPaths) &&
        entry.fileMentionPaths.every((path) => typeof path === "string"))) &&
    (entry.sideChatReturns === undefined || areReturns(entry.sideChatReturns))
  );
}

function isFile(value: unknown): value is WaitingFile {
  if (typeof value !== "object" || value === null) return false;
  const file = value as Readonly<Record<string, unknown>>;
  return (
    ["id", "displayName", "mediaType"].every((key) => typeof file[key] === "string") &&
    typeof file.byteLength === "number" &&
    Number.isSafeInteger(file.byteLength) &&
    file.byteLength >= 0 &&
    (file.key === undefined || typeof file.key === "string") &&
    (file.onComputer === undefined || typeof file.onComputer === "boolean")
  );
}

function isStart(value: unknown): value is WaitingStart {
  if (typeof value !== "object" || value === null) return false;
  const start = value as Readonly<Record<string, unknown>>;
  const { modelOptionValues: values } = start;
  return (
    ["providerInstanceId", "modelId", "projectId", "projectName"].every(
      (key) => start[key] === undefined || typeof start[key] === "string",
    ) &&
    (start.ownFolder === undefined || start.ownFolder === true) &&
    (start.workspace === undefined ||
      start.workspace === "managed-worktree" ||
      start.workspace === "current-checkout") &&
    (values === undefined ||
      (typeof values === "object" &&
        values !== null &&
        Object.values(values).every((entry) => typeof entry === "string")))
  );
}

/**
 * One entry as it was kept. Files that cannot be read cost the message its
 * files, not its words; it then waits for the person, who is told.
 */
function readMessage(value: unknown): ReadonlyArray<WaitingMessage> {
  if (!isMessage(value)) return [];
  if (value.start !== undefined && !isStart(value.start))
    // What the thread was to be is the person's to choose again, with the words.
    return readMessage({ ...value, start: {}, refused: WAITING_FILES_COPY.startBroken });
  const { files, ...message } = value;
  if (files === undefined) return [value];
  if (Array.isArray(files) && files.every(isFile)) return [value];
  return [{ ...message, refused: WAITING_FILES_COPY.listBroken }];
}

/** What the phone kept. An entry that cannot be read is dropped and leaves the rest. */
export function parseOutbox(kept: string | null): Outbox {
  if (kept === null) return EMPTY_OUTBOX;
  try {
    const parsed: unknown = JSON.parse(kept);
    if (typeof parsed !== "object" || parsed === null || !("messages" in parsed))
      return EMPTY_OUTBOX;
    const { messages } = parsed;
    return Array.isArray(messages) ? { messages: messages.flatMap(readMessage) } : EMPTY_OUTBOX;
  } catch {
    return EMPTY_OUTBOX;
  }
}
