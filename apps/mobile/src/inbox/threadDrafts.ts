import type { ThreadRoute } from "@octant/contracts/thread-route";
import { MAX_SIDE_CHAT_DRAFT_RETURNS, type SideChatDraftReturnReference } from "@octant/contracts";

/** One message, under the id its computer knows it by, whose answer was lost. */
export interface UnansweredMessage {
  readonly words: string;
  readonly id: string;
}

/** What a draft holds, as it is written to the phone and read back. */
export interface KeptDraft {
  readonly thread: string;
  readonly text: string;
  readonly fileMentions?: ReadonlyArray<string>;
  /** Labels only, never paths, upload ids or content. Each needs a fresh pick. */
  readonly attachmentNames?: ReadonlyArray<string>;
  /** The Side Chat replies its words took in, which the computer checks as it is sent. */
  readonly sideChatReturns?: ReadonlyArray<SideChatDraftReturnReference>;
  readonly mode?: DraftMode;
  readonly projectId?: string;
  readonly unanswered?: UnansweredMessage;
  readonly mayBeSent?: string;
  /** When it last changed, in milliseconds. */
  readonly at: number;
}

export type DraftMode = ThreadRoute;

export interface ThreadDrafts {
  readonly read: (thread: string) => string;
  /** The mode is the New thread page's, which a thread's own composer has none of. */
  readonly keep: (thread: string, text: string, mode?: DraftMode, projectId?: string) => void;
  readonly readProjectId: (thread: string) => string | undefined;
  readonly readMode: (thread: string) => DraftMode | undefined;
  readonly readFileMentions: (thread: string) => ReadonlyArray<string>;
  readonly keepFileMentions: (thread: string, paths: ReadonlyArray<string>) => void;
  readonly readAttachmentNames: (thread: string) => ReadonlyArray<string>;
  readonly keepAttachmentNames: (thread: string, names: ReadonlyArray<string>) => void;
  readonly readSideChatReturns: (thread: string) => ReadonlyArray<SideChatDraftReturnReference>;
  /**
   * Puts a Side Chat reply after the words already written, and keeps where it
   * came from with them. Nothing is sent.
   */
  readonly addSideChatReply: (
    thread: string,
    text: string,
    reference: SideChatDraftReturnReference,
  ) => "added" | "already-there" | "full";
  /** Gives a message that comes back to the composer its references again; false when they do not fit. */
  readonly bringBackSideChatReturns: (
    thread: string,
    references: ReadonlyArray<SideChatDraftReturnReference>,
  ) => boolean;
  /** Words put into a draft from another screen, which an open composer takes over. */
  readonly onPutIn: (listener: (thread: string, text: string) => void) => () => void;
  /** The words were sent; what was written since stays. */
  readonly sent: (thread: string, text: string) => void;
  readonly onSent: (listener: (thread: string, text: string) => void) => () => void;
  readonly unanswered: (thread: string) => UnansweredMessage | undefined;
  readonly noteUnanswered: (thread: string, message: UnansweredMessage | undefined) => void;
  /** Words whose last send failed without a clear answer. */
  readonly mayBeSent: (thread: string) => string | undefined;
  readonly noteMayBeSent: (thread: string, text: string | undefined) => void;
  /** Drops what was written to a computer that is no longer on the phone. */
  readonly keepOnly: (held: (thread: string) => boolean) => void;
  /** Every draft that holds words, attachment labels or a mark. */
  readonly entries: () => ReadonlyArray<KeptDraft>;
  /** Fills threads with nothing written this run, so what is typed now wins. */
  readonly restore: (kept: ReadonlyArray<KeptDraft>) => void;
  /** Runs after every change, which a restore is not. */
  readonly onChange: (listener: () => void) => () => void;
}

const EMPTY_MENTIONS: ReadonlyArray<string> = [];
const NO_RETURNS: ReadonlyArray<SideChatDraftReturnReference> = [];

const sameReference = (a: SideChatDraftReturnReference, b: SideChatDraftReturnReference) =>
  a.sidecarThreadId === b.sidecarThreadId && a.turnId === b.turnId && a.attemptId === b.attemptId;

/**
 * What makes two sends the same message: its words, files, mentions and Side
 * Chat replies. A lost answer is asked for under the same id only for these.
 */
export function messageIdentity(message: {
  readonly prompt: string;
  readonly attachmentIds: ReadonlyArray<string>;
  readonly mentionPaths: ReadonlyArray<string> | undefined;
  readonly sideChatReturns: ReadonlyArray<SideChatDraftReturnReference> | undefined;
}): string {
  const { prompt, attachmentIds, mentionPaths, sideChatReturns } = message;
  return JSON.stringify([
    prompt,
    attachmentIds,
    ...(mentionPaths === undefined || mentionPaths.length === 0 ? [] : [mentionPaths]),
    ...(sideChatReturns === undefined || sideChatReturns.length === 0 ? [] : [{ sideChatReturns }]),
  ]);
}

/**
 * What is being written, by thread. The phone seals it (`keptDraftsStore`),
 * because an app killed in the background lost the words of a message not yet
 * sent.
 */
export function createThreadDrafts(now: () => number = Date.now): ThreadDrafts {
  const held = new Map<string, string>();
  const modes = new Map<string, DraftMode>();
  const projects = new Map<string, string>();
  const mentions = new Map<string, ReadonlyArray<string>>();
  const attachments = new Map<string, ReadonlyArray<string>>();
  const returns = new Map<string, ReadonlyArray<SideChatDraftReturnReference>>();
  const unanswered = new Map<string, UnansweredMessage>();
  const unclear = new Map<string, string>();
  const changedAt = new Map<string, number>();
  const listeners = new Set<(thread: string, text: string) => void>();
  const putIn = new Set<(thread: string, text: string) => void>();
  const watchers = new Set<() => void>();
  const changed = (thread: string) => {
    changedAt.set(thread, now());
    for (const watcher of watchers) watcher();
  };
  return {
    read: (thread) => held.get(thread) ?? "",
    readMode: (thread) => modes.get(thread),
    readProjectId: (thread) => projects.get(thread),
    keep: (thread, text, mode, projectId) => {
      const beforeMode = modes.get(thread);
      const beforeProject = projects.get(thread);
      const before = held.get(thread) ?? "";
      if (text.trim().length === 0) {
        held.delete(thread);
        mentions.delete(thread);
        returns.delete(thread);
        modes.delete(thread);
        projects.delete(thread);
      } else {
        held.set(thread, text);
        if (mode === undefined) modes.delete(thread);
        else modes.set(thread, mode);
        if (projectId === undefined) projects.delete(thread);
        else projects.set(thread, projectId);
      }
      if (
        before !== (held.get(thread) ?? "") ||
        beforeMode !== modes.get(thread) ||
        beforeProject !== projects.get(thread)
      )
        changed(thread);
    },
    readFileMentions: (thread) => mentions.get(thread) ?? EMPTY_MENTIONS,
    readAttachmentNames: (thread) => attachments.get(thread) ?? EMPTY_MENTIONS,
    keepAttachmentNames: (thread, names) => {
      const before = attachments.get(thread) ?? EMPTY_MENTIONS;
      if (before.length === names.length && before.every((name, i) => name === names[i])) return;
      if (names.length === 0) attachments.delete(thread);
      else attachments.set(thread, names);
      changed(thread);
    },
    keepFileMentions: (thread, paths) => {
      const before = mentions.get(thread) ?? EMPTY_MENTIONS;
      if (paths.length === 0) mentions.delete(thread);
      else mentions.set(thread, paths);
      if (before.join("\n") !== paths.join("\n")) changed(thread);
    },
    readSideChatReturns: (thread) => returns.get(thread) ?? NO_RETURNS,
    addSideChatReply: (thread, text, reference) => {
      const before = returns.get(thread) ?? NO_RETURNS;
      if (before.some((held) => sameReference(held, reference))) return "already-there";
      if (before.length >= MAX_SIDE_CHAT_DRAFT_RETURNS) return "full";
      const written = held.get(thread) ?? "";
      const next = written.length === 0 ? text : `${written}\n\n${text}`;
      held.set(thread, next);
      returns.set(thread, [...before, reference]);
      for (const listener of putIn) listener(thread, next);
      changed(thread);
      return "added";
    },
    bringBackSideChatReturns: (thread, references) => {
      const before = returns.get(thread) ?? NO_RETURNS;
      const added = references.filter(
        (reference) => !before.some((held) => sameReference(held, reference)),
      );
      if (before.length + added.length > MAX_SIDE_CHAT_DRAFT_RETURNS) return false;
      if (added.length > 0) {
        returns.set(thread, [...before, ...added]);
        changed(thread);
      }
      return true;
    },
    onPutIn: (listener) => {
      putIn.add(listener);
      return () => putIn.delete(listener);
    },
    sent: (thread, text) => {
      if (held.get(thread) === text) {
        held.delete(thread);
        attachments.delete(thread);
        mentions.delete(thread);
        returns.delete(thread);
        modes.delete(thread);
        projects.delete(thread);
      }
      if (unclear.get(thread) === text.trim()) unclear.delete(thread);
      changed(thread);
      for (const listener of listeners) listener(thread, text);
    },
    onSent: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    unanswered: (thread) => unanswered.get(thread),
    noteUnanswered: (thread, message) => {
      if (message === undefined) unanswered.delete(thread);
      else unanswered.set(thread, message);
      changed(thread);
    },
    mayBeSent: (thread) => unclear.get(thread),
    noteMayBeSent: (thread, text) => {
      if (text === undefined) unclear.delete(thread);
      else unclear.set(thread, text.trim());
      changed(thread);
    },
    keepOnly: (kept) => {
      let dropped = false;
      for (const map of [
        held,
        modes,
        projects,
        mentions,
        attachments,
        returns,
        unanswered,
        unclear,
        changedAt,
      ])
        for (const thread of map.keys())
          if (!kept(thread)) {
            map.delete(thread);
            dropped = true;
          }
      if (dropped) for (const watcher of watchers) watcher();
    },
    entries: () =>
      [
        ...new Set([
          ...held.keys(),
          ...attachments.keys(),
          ...unanswered.keys(),
          ...unclear.keys(),
        ]),
      ].map((thread) => {
        const files = mentions.get(thread);
        const names = attachments.get(thread);
        const sideChat = returns.get(thread);
        const mode = modes.get(thread);
        const projectId = projects.get(thread);
        const pending = unanswered.get(thread);
        const maybe = unclear.get(thread);
        return {
          thread,
          text: held.get(thread) ?? "",
          ...(files === undefined ? {} : { fileMentions: files }),
          ...(names === undefined ? {} : { attachmentNames: names }),
          ...(sideChat === undefined ? {} : { sideChatReturns: sideChat }),
          ...(mode === undefined ? {} : { mode }),
          ...(projectId === undefined ? {} : { projectId }),
          ...(pending === undefined ? {} : { unanswered: pending }),
          ...(maybe === undefined ? {} : { mayBeSent: maybe }),
          at: changedAt.get(thread) ?? now(),
        };
      }),
    restore: (kept) => {
      for (const entry of kept) {
        const { thread } = entry;
        // Whatever was written, marked, cleared or sent in this run is newer
        // than the file, even when it left nothing behind.
        if (changedAt.has(thread)) continue;
        if (entry.text.trim().length > 0) held.set(thread, entry.text);
        if (entry.mode !== undefined) modes.set(thread, entry.mode);
        if (entry.projectId !== undefined) projects.set(thread, entry.projectId);
        if (entry.fileMentions !== undefined) mentions.set(thread, entry.fileMentions);
        if (entry.attachmentNames !== undefined) attachments.set(thread, entry.attachmentNames);
        if (entry.sideChatReturns !== undefined) returns.set(thread, entry.sideChatReturns);
        if (entry.unanswered !== undefined) unanswered.set(thread, entry.unanswered);
        if (entry.mayBeSent !== undefined) unclear.set(thread, entry.mayBeSent);
        changedAt.set(thread, entry.at);
      }
      // The New thread page asks again, since it may be open before the file is read.
      for (const watcher of watchers) watcher();
    },
    onChange: (watcher) => {
      watchers.add(watcher);
      return () => watchers.delete(watcher);
    },
  };
}

/**
 * The app closes its screens whenever it leaves the front, so what is being
 * written outlives them, and a send that lands meanwhile still finds its draft.
 */
export const liveThreadDrafts = createThreadDrafts();

/** A received draft has no authority to edit an existing or uncertain send. */
export function acceptContinuationDraft(drafts: ThreadDrafts, thread: string, text: string) {
  if (
    drafts.read(thread) ||
    drafts.unanswered(thread) ||
    drafts.mayBeSent(thread) ||
    drafts.readFileMentions(thread).length > 0 ||
    drafts.readAttachmentNames(thread).length > 0
  )
    return false;
  drafts.keep(thread, text);
  return true;
}
