import { threadRowState } from "../projects/threadRowState";
import { threadRowShortAge } from "../projects/threadRowShortAge";
import { threadRowActivity } from "../shell/navigationModel";
import { commandThreadDetail } from "./buildOctantCommands";
import type { PaletteThread, PaletteThreads } from "./CommandRegistry";
import type { OctantCommand, OctantCommandGroup } from "./commandModel";

/** How many threads an empty search offers before the places. */
const RECENT_THREADS = 5;

/**
 * The acts on the thread in front an empty search lists, in the row menu's
 * order. The snooze times, automatic settling and a move to another computer
 * are found by their words: eleven rows here would push the places away.
 */
const FRONT_THREAD_ACTS = ["pin", "settle", "reopen", "wake", "snooze:custom", "archive"];

function threadKey(thread: PaletteThread): string {
  return `${thread.mode}:${thread.navigationId ?? thread.threadId}`;
}

/** One thread as its row: its Project's mark, its title, its state in the shared word, its age. */
function threadCommand(
  thread: PaletteThread,
  source: PaletteThreads,
  now: number,
  group: OctantCommandGroup,
): OctantCommand {
  const threadId = thread.navigationId ?? thread.threadId;
  const project =
    thread.projectId === undefined ? undefined : source.projectNames.get(thread.projectId);
  const { state } = threadRowState({
    activity: threadRowActivity(thread),
    unread: thread.unread === true,
    woke: thread.woke === true,
    startedAt: thread.turnStartedAt,
    waitingSince: thread.waitingSince,
    awaitingKind: thread.awaitingKind,
    limited: thread.limited,
    failed: thread.latestTurnFailed,
    shelf: thread.shelf,
    updatedAt: thread.updatedAt,
    now,
  });
  const age = threadRowShortAge(thread.updatedAt, now);
  // A Project this window cannot name, such as one on a server, is not No Project.
  const name = commandThreadDetail(thread, source.projectNames);
  return {
    id: `thread:${threadKey(thread)}`,
    title: thread.title,
    group,
    detail: state === undefined ? name : `${name} · ${state.word}`,
    mark: {
      name,
      ...(project === undefined || thread.projectId === undefined
        ? {}
        : { projectId: thread.projectId }),
    },
    ...(age === undefined ? {} : { age }),
    keywords: ["open", thread.title],
    action: {
      kind: "run",
      run: () =>
        source.onOpenThread({
          threadId,
          title: thread.title,
          mode: thread.mode,
          ...(thread.projectId === undefined ? {} : { projectId: thread.projectId }),
        }),
    },
  };
}

/**
 * What the palette searches: the window's commands with every thread row said
 * as its sidebar row says it now, and the threads past the registry's cap.
 */
export function searchableCommands(
  commands: ReadonlyArray<OctantCommand>,
  source: PaletteThreads | undefined,
  now: number,
): ReadonlyArray<OctantCommand> {
  if (source === undefined) return commands;
  const rows = new Map(
    source.read().map((thread) => {
      const command = threadCommand(thread, source, now, "Threads");
      return [command.id, command] as const;
    }),
  );
  const listed = commands.map((command) => {
    const row = rows.get(command.id);
    rows.delete(command.id);
    return row ?? command;
  });
  return [...listed, ...rows.values()];
}

/** The row that searches messages: with nothing else left, the search itself found nothing. */
export const MESSAGE_SEARCH_ID = "thread:search-messages";

/** The threads that wait, as the keys their own rows carry. */
function waitingThreadIds(needsYou: ReadonlyArray<OctantCommand>): ReadonlySet<string> {
  return new Set(
    needsYou
      .filter((command) => command.id.startsWith("needs-you:thread:"))
      .map((command) => command.id.slice("needs-you:".length)),
  );
}

/** A thread that waits is said once, under Needs you, under a search as before one. */
export function withoutWaitingThreads(
  commands: ReadonlyArray<OctantCommand>,
  needsYou: ReadonlyArray<OctantCommand>,
): ReadonlyArray<OctantCommand> {
  const waiting = waitingThreadIds(needsYou);
  return waiting.size === 0 ? commands : commands.filter((command) => !waiting.has(command.id));
}

/**
 * The last row under any search: the same words in every message, in the full
 * search. The palette finds a thread by its name; this is the way on when the
 * words were said inside one.
 */
export function messageSearchRow(
  commands: ReadonlyArray<OctantCommand>,
  query: string,
): ReadonlyArray<OctantCommand> {
  const words = query.trim();
  const action = commands.find((command) => command.id === "thread:search")?.action;
  const search = action?.kind === "run" ? action.search : undefined;
  if (words === "" || search === undefined) return [];
  return [
    {
      id: MESSAGE_SEARCH_ID,
      title: `Search messages for “${words}”`,
      group: "Messages",
      action: { kind: "run", run: () => search(words) },
    },
  ];
}

/**
 * What an empty search opens on: what needs the person, the threads they were
 * last in, what can be done to the one in front, then the places. Everything
 * else is one word away. A thread that waits is said once, under Needs you,
 * and the thread in front is on screen already, so neither is a recent one.
 */
export function openingCommands(
  needsYou: ReadonlyArray<OctantCommand>,
  commands: ReadonlyArray<OctantCommand>,
  source: PaletteThreads | undefined,
  now: number,
): ReadonlyArray<OctantCommand> {
  // One row for each thread or workflow. Its answers are found by their words.
  const waiting = needsYou.filter((command) => /^needs-you:(thread|workflow):/.test(command.id));
  const waitingIds = waitingThreadIds(needsYou);
  const recent = (source?.read() ?? [])
    .filter(
      (thread) =>
        thread.shelf === undefined &&
        thread.updatedAt !== undefined &&
        (thread.navigationId ?? thread.threadId) !== source?.frontThreadId &&
        !waitingIds.has(`thread:${threadKey(thread)}`),
    )
    .toSorted((left, right) => (right.updatedAt ?? "").localeCompare(left.updatedAt ?? ""))
    .slice(0, RECENT_THREADS)
    .flatMap((thread) =>
      source === undefined ? [] : [threadCommand(thread, source, now, "Recent threads")],
    );
  const front = FRONT_THREAD_ACTS.flatMap((act) => {
    const command = commands.find((candidate) => candidate.id === `thread:front:${act}`);
    return command === undefined ? [] : [{ ...command, group: "This thread" as const }];
  });
  return [
    ...waiting,
    ...recent,
    ...front,
    ...commands.filter((command) => command.id.startsWith("destination:")),
  ];
}
