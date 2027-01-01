import { samePollingData } from "../polling/samePollingData";
import { TodoClientFailure, type TodoChangeCursor } from "@octant/client-runtime/todo-client";
import type { SavedNoteListView } from "@octant/contracts/saved-notes";
import type { TodoListView, TodoRefused } from "@octant/contracts/todos";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useVisibleRefresh } from "../polling/useVisibleRefresh";
import { waitForReconnect } from "../lib/waitForReconnect";

export type HostListRead<View> =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly view: View }
  /** Only transient failures keep a previously authorized view on screen. */
  | { readonly status: "failed"; readonly message: string; readonly view?: View };

export type HostListChangeOutcome<View> =
  /** With the list as the host left it, which may hold other words than were sent. */
  | { readonly status: "saved"; readonly view?: View }
  | {
      readonly status: "refused";
      readonly refusal: TodoRefused;
      /** After a change to what is no longer as it was: the list as it is now, or nothing if it cannot be read. */
      readonly now?: Promise<View | undefined>;
    }
  /** No answer: the host may have taken the change or not. */
  | { readonly status: "failed"; readonly message: string };

export interface HostListClient<View, Command> {
  read(signal?: AbortSignal): Promise<View>;
  change(command: Command, signal?: AbortSignal): Promise<View | TodoRefused>;
}

/** What a failure is called when the host gave no words of its own. */
export interface HostListWords {
  readonly unread: string;
  readonly unsaved: string;
  readonly unavailable: string;
}

/** Where a list is kept, and how this window reaches it. */
export interface HostListPlace {
  /** Names the list host; a new one is a different list, read from nothing. */
  readonly key: string;
  /** Something that shows or needs the list is in use. */
  readonly active?: boolean;
  /**
   * Set while the list host cannot be reached: the last list read stays on
   * screen with this reason, and no change is sent.
   */
  readonly unreachable?: string;
  /** Losing a pairing also invalidates the cached rows and any pending answers. */
  readonly unpaired?: boolean;
  /** What to say of a host from before this list, which answers 404. */
  readonly outdated?: string;
  readonly waitForChange?: (
    cursor: TodoChangeCursor | undefined,
    signal: AbortSignal,
  ) => Promise<TodoChangeCursor & { readonly changed: boolean }>;
  /** Hands on each list that is read, also one that says what the last one did. */
  readonly everyRead?: boolean;
}

/**
 * Other windows and the person's phone change the list too. The host's change
 * feed says so, and the list is read again on each change; the slow read while
 * the window is visible covers a feed that dropped and is reconnecting.
 */
const REREAD_MS = 30_000;

function messageOf(error: unknown, fallback: string): string {
  return error instanceof Error && error.message.length > 0 ? error.message : fallback;
}

function lostAccess(error: unknown): boolean {
  return (
    error instanceof TodoClientFailure &&
    (error.status === 401 || error.status === 403 || error.status === 409)
  );
}

function isRefusal(result: { readonly kind: string }): result is TodoRefused {
  return result.kind === "todo-refused";
}

type HostList = TodoListView | SavedNoteListView;

/** The version of each one in the list. Every change to one counts it up. */
function versionsIn(list: HostList | undefined): ReadonlyMap<string, number> {
  if (list === undefined) return new Map();
  const rows = list.kind === "todo-list" ? list.todos : list.notes;
  return new Map(rows.map((row): [string, number] => [row.id, row.version]));
}

/**
 * Whether the host made `list` before its `answer` to a change. It makes one list after the
 * other, so anything in the answer that the list has not heard of tells. One the list lacks is
 * deleted if it was `ever` shown, and one the answer lacks if it was there `before` the change.
 */
function isOlder(
  list: HostList | undefined,
  answer: HostList,
  before: HostList | undefined,
  ever: ReadonlySet<string>,
): boolean {
  const [there, then] = [versionsIn(list), versionsIn(answer)];
  for (const [id, version] of then) {
    const heard = there.get(id);
    if (heard === undefined ? !ever.has(id) : heard < version) return true;
  }
  return [...versionsIn(before).keys()].some((id) => there.has(id) && !then.has(id));
}

/**
 * One of the person's own lists on the host that keeps them: read while it is
 * in use, followed through that host's changes, and changed only there. The
 * to-dos and the notes are two of these on one host.
 */
export function useHostList<View extends HostList, Command>(
  client: HostListClient<View, Command> | undefined,
  words: HostListWords,
  /** The host's change count; a new value reads the list again. */
  revision?: number,
  where?: HostListPlace,
): {
  readonly read: HostListRead<View>;
  readonly change: (command: Command) => Promise<HostListChangeOutcome<View>>;
  /** The list now, read on demand where nothing keeps it hot; undefined if it is not to be had. */
  readonly current: () => Promise<View | undefined>;
} {
  const [read, setRead] = useState<HostListRead<View>>({ status: "loading" });
  const key = where?.unpaired ? `unpaired:${where.key}` : where?.key;
  const unreachable = where?.unreachable;
  const outdated = where?.outdated;
  const everyRead = where?.everyRead === true;
  const shownKey = useRef(key);
  // Bumped with each list host, so an answer from the previous one is dropped.
  const generation = useRef(0);
  if (shownKey.current !== key) {
    generation.current += 1;
    // Render-time reset: the list of the previous host must not be drawn,
    // even for one frame, under the new one.
    shownKey.current = key;
    setRead({ status: "loading" });
  }
  useEffect(() => {
    if (unreachable === undefined) return;
    setRead((current) =>
      current.status === "loading"
        ? { status: "failed", message: unreachable }
        : current.status === "ready"
          ? { status: "failed", message: unreachable, view: current.view }
          : { ...current, message: unreachable },
    );
  }, [unreachable, key]);
  // A read that started before a change answered must not put the older list
  // back: each change's answer is the list as the host left it.
  const changes = useRef(0);
  // Two reads may be answered in another order than they were asked for. Each has a turn, and
  // the earlier never takes the place of the later.
  const turns = useRef(0);
  const shown = useRef<{ readonly turn: number; readonly view?: View }>({ turn: 0 });
  /** Each one that was in a list shown here. */
  const ever = useRef(new Set<string>());
  const show = useCallback((view: View, turn = shown.current.turn) => {
    shown.current = { turn, view };
    for (const id of versionsIn(view).keys()) ever.current.add(id);
  }, []);
  const [remoteRevision, setRemoteRevision] = useState(0);
  const readAgain = useCallback(() => setRemoteRevision((current) => current + 1), []);

  const forgetList = useCallback((message: string) => {
    generation.current += 1;
    setRead({ status: "failed", message });
  }, []);

  /** Whether the failure means the list is not this window's to show any more. */
  const forgetIfLost = useCallback(
    (error: unknown, message: string): boolean => {
      const tooOld =
        outdated !== undefined && error instanceof TodoClientFailure && error.status === 404;
      if (!tooOld && !lostAccess(error)) return false;
      forgetList(tooOld ? outdated : message);
      return true;
    },
    [forgetList, outdated],
  );

  const refresh = useCallback(
    async (signal: AbortSignal): Promise<View | undefined> => {
      if (client === undefined || unreachable !== undefined) return undefined;
      const before = changes.current;
      const readFrom = generation.current;
      const turn = (turns.current += 1);
      /** Whether a change was answered meanwhile. Then the list is read once more. */
      const overtaken = (): boolean => {
        if (changes.current === before) return false;
        readAgain();
        return true;
      };
      try {
        const view = await client.read(signal);
        if (signal.aborted || generation.current !== readFrom) return undefined;
        if (overtaken()) return undefined;
        // A refused change reads the list, too, beside whoever follows it.
        if (shown.current.turn > turn) return shown.current.view;
        show(view, turn);
        setRead((current) =>
          !everyRead && current.status === "ready" && samePollingData(current.view, view)
            ? current
            : { status: "ready", view },
        );
        return view;
      } catch (error) {
        if (signal.aborted || generation.current !== readFrom) return undefined;
        const message = messageOf(error, words.unread);
        if (forgetIfLost(error, message) || overtaken()) return undefined;
        if (shown.current.turn > turn) return shown.current.view;
        setRead((current) =>
          current.status === "loading"
            ? { status: "failed", message }
            : current.status === "ready"
              ? { status: "failed", message, view: current.view }
              : { ...current, message },
        );
        return undefined;
      }
    },
    [client, unreachable, everyRead, forgetIfLost, readAgain, show, words],
  );
  const active = where?.active !== false && client !== undefined;
  useVisibleRefresh(active ? refresh : undefined, (revision ?? 0) + remoteRevision, REREAD_MS);
  const waitForChange = active ? where?.waitForChange : undefined;
  useEffect(() => {
    if (waitForChange === undefined || unreachable !== undefined) return;
    const controller = new AbortController();
    void (async () => {
      let cursor: TodoChangeCursor | undefined;
      while (!controller.signal.aborted) {
        try {
          const result = await waitForChange(cursor, controller.signal);
          if (controller.signal.aborted) return;
          cursor = result;
          if (result.changed) {
            readAgain();
            await waitForReconnect(controller.signal, 100);
          }
        } catch (error) {
          if (controller.signal.aborted) return;
          const refused = lostAccess(error);
          if (refused) forgetList(messageOf(error, words.unread));
          cursor = undefined;
          await waitForReconnect(controller.signal, refused ? REREAD_MS : 1000);
        }
      }
    })();
    return () => controller.abort();
  }, [waitForChange, unreachable, forgetList, readAgain, words]);

  // Thread creation may finish after the original list or pairing has gone.
  // Bind the callback to that generation before the caller starts its work.
  const sentTo = generation.current;
  const change = useCallback(
    async (command: Command): Promise<HostListChangeOutcome<View>> => {
      if (client === undefined || unreachable !== undefined) {
        return { status: "failed", message: unreachable ?? words.unavailable };
      }
      if (generation.current !== sentTo) {
        return { status: "failed", message: "The list or its pairing changed. Try again." };
      }
      const before = shown.current;
      try {
        const result = await client.change(command);
        if (generation.current !== sentTo) {
          return { status: "failed", message: "The list moved while this change was sent." };
        }
        if (isRefusal(result)) {
          if (result.reason === "unauthorized" || result.reason === "kept-elsewhere") {
            forgetList(result.message);
          } else if (result.reason === "changed-elsewhere" || result.reason === "not-found") {
            // The answer to a stale change is the list as it is now.
            const now = refresh(new AbortController().signal);
            return { status: "refused", refusal: result, now };
          }
          return { status: "refused", refusal: result };
        }
        changes.current += 1;
        const now = shown.current;
        // A list that came meanwhile may be from before the change, or know more than its answer.
        // Either may lack what the other tells, so the next that is read has the last word.
        if (now !== before) readAgain();
        if (now === before || isOlder(now.view, result, before.view, ever.current)) {
          show(result);
          setRead({ status: "ready", view: result });
        }
        return { status: "saved", view: result };
      } catch (error) {
        const message = messageOf(error, words.unsaved);
        if (generation.current === sentTo) forgetIfLost(error, message);
        return { status: "failed", message };
      }
    },
    [client, readAgain, refresh, unreachable, forgetIfLost, forgetList, sentTo, show, words],
  );

  const current = useCallback(async (): Promise<View | undefined> => {
    if (client === undefined || unreachable !== undefined || generation.current !== sentTo)
      return undefined;
    try {
      const view = active && read.status === "ready" ? read.view : await client.read();
      // Never borrow another host's reply.
      return generation.current === sentTo ? view : undefined;
    } catch (error) {
      if (generation.current === sentTo) forgetIfLost(error, messageOf(error, words.unread));
      return undefined;
    }
  }, [active, client, forgetIfLost, read, sentTo, unreachable, words]);
  return useMemo(() => ({ read, change, current }), [read, change, current]);
}
