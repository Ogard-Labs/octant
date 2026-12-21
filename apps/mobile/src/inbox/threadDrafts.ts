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
  readonly mode?: DraftMode;
  readonly projectId?: string;
  readonly unanswered?: UnansweredMessage;
  readonly mayBeSent?: string;
  /** When it last changed, in milliseconds. */
  readonly at: number;
}

export type DraftMode = "chat" | "work" | "code";

export interface ThreadDrafts {
  readonly read: (thread: string) => string;
  /** The mode is the New thread page's, which a thread's own composer has none of. */
  readonly keep: (thread: string, text: string, mode?: DraftMode, projectId?: string) => void;
  readonly readProjectId: (thread: string) => string | undefined;
  readonly readMode: (thread: string) => DraftMode | undefined;
  readonly readFileMentions: (thread: string) => ReadonlyArray<string>;
  readonly keepFileMentions: (thread: string, paths: ReadonlyArray<string>) => void;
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
  /** Every draft that holds words or a mark. */
  readonly entries: () => ReadonlyArray<KeptDraft>;
  /** Fills threads with nothing written this run, so what is typed now wins. */
  readonly restore: (kept: ReadonlyArray<KeptDraft>) => void;
  /** Runs after every change, which a restore is not. */
  readonly onChange: (listener: () => void) => () => void;
}

const EMPTY_MENTIONS: ReadonlyArray<string> = [];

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
  const unanswered = new Map<string, UnansweredMessage>();
  const unclear = new Map<string, string>();
  const changedAt = new Map<string, number>();
  const listeners = new Set<(thread: string, text: string) => void>();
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
    keepFileMentions: (thread, paths) => {
      const before = mentions.get(thread) ?? EMPTY_MENTIONS;
      if (paths.length === 0) mentions.delete(thread);
      else mentions.set(thread, paths);
      if (before.join("\n") !== paths.join("\n")) changed(thread);
    },
    sent: (thread, text) => {
      if (held.get(thread) === text) {
        held.delete(thread);
        mentions.delete(thread);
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
      for (const map of [held, modes, projects, mentions, unanswered, unclear, changedAt])
        for (const thread of [...map.keys()])
          if (!kept(thread)) {
            map.delete(thread);
            dropped = true;
          }
      if (dropped) for (const watcher of watchers) watcher();
    },
    entries: () =>
      [...new Set([...held.keys(), ...unanswered.keys(), ...unclear.keys()])].map((thread) => {
        const files = mentions.get(thread);
        const mode = modes.get(thread);
        const projectId = projects.get(thread);
        const pending = unanswered.get(thread);
        const maybe = unclear.get(thread);
        return {
          thread,
          text: held.get(thread) ?? "",
          ...(files === undefined ? {} : { fileMentions: files }),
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
    drafts.readFileMentions(thread).length > 0
  )
    return false;
  drafts.keep(thread, text);
  return true;
}
