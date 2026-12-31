import {
  TODO_TITLE_MAX_CHARACTERS,
  decodeTodoCommand,
  decodeTodoId,
  type TodoCommand,
  type TodoProjectLink,
} from "@octant/contracts/todos";
import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { ProjectNamed } from "../projects/ProjectMark";
import { FailedThreadsContext } from "../threadBoard/failedThreads";
import {
  boardListsEntry,
  readThreadBoard,
  type BoardEntry,
  type ThreadBoardSource,
} from "../threadBoard/readThreadBoard";
import { threadBoardCardGroup } from "../threadBoard/threadBoardGrouping";
import { OctantButton } from "../ui/base/OctantButton";
import type { TodoChangeOutcome } from "./useTodoList";
import type { TodoProjectChoice } from "./todoListModel";

/** Three fit under the empty line without turning the page into a list of its own. */
const MAX_SUGGESTIONS = 3;

export interface TodoSuggestion {
  readonly key: string;
  readonly title: string;
  /** Why it is offered, beside its Project. */
  readonly reason: "Open pull request" | "Paused thread" | "Failed thread";
  readonly projectId: string;
}

function titled(words: string, name: string): string {
  const title = `${words} ${name}`.trim();
  return title.length <= TODO_TITLE_MAX_CHARACTERS
    ? title
    : `${title.slice(0, TODO_TITLE_MAX_CHARACTERS - 1).trimEnd()}…`;
}

const newestFirst = (left: BoardEntry, right: BoardEntry) =>
  (right.lastMeaningfulActivityAt ?? "").localeCompare(left.lastMeaningfulActivityAt ?? "");

/**
 * Up to three to-dos from what the person already has open: the newest open
 * pull requests and paused threads. Two pull requests at most while a paused
 * thread can take the third place, and a thread whose pull request is offered
 * is not offered again. A thread whose sidebar row says Failed is called that
 * here too.
 */
export function todoSuggestions(
  entries: ReadonlyArray<BoardEntry>,
  failed: ReadonlySet<string>,
): ReadonlyArray<TodoSuggestion> {
  const seen = new Set<string>();
  const pullRequests: TodoSuggestion[] = [];
  const paused: TodoSuggestion[] = [];
  for (const entry of entries.toSorted(newestFirst)) {
    const { card } = entry;
    const open = card.pullRequestSummaries.items.filter((item) => item.state === "open");
    for (const { identity, title } of open) {
      const key = `${identity.repositoryOwner}/${identity.repositoryName}#${String(identity.number)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      pullRequests.push({
        key,
        title: titled(`Review pull request #${String(identity.number)}:`, title),
        reason: "Open pull request",
        projectId: String(card.projectId),
      });
    }
    if (open.length > 0 || threadBoardCardGroup(entry) !== "paused") continue;
    paused.push({
      key: entry.threadId,
      title: titled("Continue:", card.title),
      reason: failed.has(String(card.threadId)) ? "Failed thread" : "Paused thread",
      projectId: String(card.projectId),
    });
  }
  return [...pullRequests.slice(0, 2), ...paused, ...pullRequests.slice(2)].slice(
    0,
    MAX_SUGGESTIONS,
  );
}

/**
 * The suggestions for an empty list, read once with the Board's own reads when
 * `offered` turns on. A read that fails offers nothing: they are extra, and
 * the add field above still works.
 */
export function useTodoSuggestions(
  source: ThreadBoardSource | undefined,
  offered: boolean,
): ReadonlyArray<TodoSuggestion> {
  const [listed, setListed] = useState<ReadonlyArray<BoardEntry>>([]);
  const failed = useContext(FailedThreadsContext);
  const latest = useRef(source);
  useEffect(() => {
    latest.current = source;
  });
  const available = source !== undefined && offered;
  const includeFolderThreads = source?.loadFolder !== undefined;
  useEffect(() => {
    const current = latest.current;
    if (!available || current === undefined) return;
    let active = true;
    readThreadBoard(
      { version: 1, statuses: ["ready", "in-progress", "waiting"] },
      current.loadCheckout,
      current.loadFolder,
      "any",
    ).then(
      (read) => {
        if (!active) return;
        setListed(
          read.cards.filter((entry) =>
            boardListsEntry(entry, { includeFolderThreads, coordinators: current.coordinators }),
          ),
        );
      },
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [available, includeFolderThreads]);
  return useMemo(() => todoSuggestions(listed, failed), [listed, failed]);
}

/** Each suggestion with its own Add. Adding one leaves the others in place. */
export function TodoSuggestions(props: {
  readonly suggestions: ReadonlyArray<TodoSuggestion>;
  readonly projects: ReadonlyArray<TodoProjectChoice>;
  readonly onAdd: (command: TodoCommand) => Promise<TodoChangeOutcome>;
  readonly onAdded: (key: string) => void;
}) {
  const [adding, setAdding] = useState<string>();
  const add = async (suggestion: TodoSuggestion, link: TodoProjectLink | undefined) => {
    if (adding !== undefined) return;
    setAdding(suggestion.key);
    const outcome = await props.onAdd(
      decodeTodoCommand({
        kind: "add-todo",
        todoId: decodeTodoId(crypto.randomUUID()),
        title: suggestion.title,
        ...(link === undefined ? {} : { projects: [link] }),
      }),
    );
    setAdding(undefined);
    if (outcome.status === "saved") props.onAdded(suggestion.key);
  };
  return (
    <section aria-label="Suggested to-dos" className="todo-suggestions">
      <h2 className="oct-section-label">Suggested</h2>
      <ul className="todo-suggestions__list">
        {props.suggestions.map((suggestion) => {
          const link = props.projects.find(
            (choice) => String(choice.link.projectId) === suggestion.projectId,
          )?.link;
          return (
            <li className="todo-suggestions__row" key={suggestion.key}>
              <span className="todo-suggestions__copy">
                <span className="oct-row-label">{suggestion.title}</span>
                <span className="oct-meta">
                  {link === undefined ? null : (
                    <>
                      <ProjectNamed name={link.name} projectId={suggestion.projectId} />
                      {" · "}
                    </>
                  )}
                  {suggestion.reason}
                </span>
              </span>
              <OctantButton
                aria-label={`Add ${suggestion.title}`}
                // One at a time, so no press is taken and then dropped.
                disabled={adding !== undefined}
                onClick={() => void add(suggestion, link)}
                size="sm"
                type="button"
                variant="secondary"
              >
                Add
              </OctantButton>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
