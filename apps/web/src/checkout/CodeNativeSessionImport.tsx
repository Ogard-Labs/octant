import { useEffect, useRef, useState } from "react";
import type { CodeNativeSession } from "@octant/contracts";
import { useSessionLabel } from "../terminalSessions/useSessionLabel";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import type { ThreadSessionClient } from "./codeSessionClient";

type ImportClient<Id extends string> = Required<
  Pick<ThreadSessionClient<Id>, "nativeSessions" | "importNativeSession">
>;

interface Tally {
  readonly imported: number;
  readonly skipped: number;
  readonly refused: ReadonlyArray<{
    readonly session: CodeNativeSession | undefined;
    readonly message: string;
  }>;
}

interface ImportProgress {
  readonly asked: number;
  readonly worktreeBranch: string | undefined;
  readonly tally: Tally;
}

const EMPTY: Tally = { imported: 0, skipped: 0, refused: [] };

const tallySentence = (tally: Tally) =>
  `${String(tally.imported)} imported, ${String(tally.skipped)} skipped, ${String(tally.refused.length)} refused`;

/** A session to import and the one listed just before it, the host's page hint. */
interface Queued {
  readonly session: CodeNativeSession;
  readonly before: CodeNativeSession | undefined;
}

/** The host answered a page with why it could not list it. */
class ListingStopped extends Error {}

const pageBound = (session: CodeNativeSession) => ({
  lastModified: session.lastModified,
  nativeSessionId: session.nativeSessionId,
});

/**
 * Imports a checkout Project's outside sessions, each as a thread of its own:
 * **Import all** walks every page the host offers, and **Choose sessions…**
 * lists them with every box ticked. One request at a time, in order; a
 * session a thread already holds is skipped, and **Stop** ends the run after
 * the request in flight.
 */
export function CodeNativeSessionImport<Id extends string>(props: {
  readonly threadId: Id;
  readonly client: ImportClient<Id>;
  readonly firstPage: {
    readonly sessions: ReadonlyArray<CodeNativeSession>;
    readonly more?: boolean | undefined;
  };
  readonly onFinished: () => void;
}) {
  const { threadId, client, firstPage, onFinished } = props;
  const label = useSessionLabel();
  const [choosing, setChoosing] = useState(false);
  const [loaded, setLoaded] = useState<ReadonlyArray<CodeNativeSession>>(firstPage.sessions);
  const [more, setMore] = useState(firstPage.more === true);
  const [unticked, setUnticked] = useState<ReadonlySet<string>>(new Set());
  const [loading, setLoading] = useState(false);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<ImportProgress | string>();
  const [finished, setFinished] = useState<Tally>();
  const stopping = useRef(false);
  // A new first page (after a run, or another thread's import) restarts the choice.
  useEffect(() => {
    setLoaded(firstPage.sessions);
    setMore(firstPage.more === true);
    setUnticked(new Set());
  }, [firstPage]);

  const run = async (sessions: () => AsyncGenerator<Queued>) => {
    stopping.current = false;
    setRunning(true);
    setFinished(undefined);
    let tally = EMPTY;
    let asked = 0;
    try {
      for await (const { session, before } of sessions()) {
        if (stopping.current) break;
        asked += 1;
        setProgress({ asked, worktreeBranch: session.worktreeBranch, tally });
        try {
          const result = await client.importNativeSession(
            threadId,
            session.nativeSessionId,
            before === undefined ? undefined : pageBound(before),
          );
          tally =
            result.kind === "code-native-session-imported"
              ? { ...tally, imported: tally.imported + 1 }
              : result.kind === "code-native-session-skipped"
                ? { ...tally, skipped: tally.skipped + 1 }
                : {
                    ...tally,
                    refused: [...tally.refused, { session, message: result.message }],
                  };
        } catch {
          tally = {
            ...tally,
            refused: [
              ...tally.refused,
              {
                session,
                message: "This computer could not import this session.",
              },
            ],
          };
        }
      }
    } catch (error) {
      tally = {
        ...tally,
        refused: [
          ...tally.refused,
          {
            session: undefined,
            message:
              error instanceof ListingStopped
                ? error.message
                : "This computer could not list more sessions.",
          },
        ],
      };
    } finally {
      setRunning(false);
      setProgress(undefined);
      setFinished(tally);
      setChoosing(false);
      onFinished();
    }
  };

  const importAll = () =>
    run(async function* () {
      let previous: CodeNativeSession | undefined;
      let page = await client.nativeSessions(threadId);
      for (;;) {
        // A page the host could not list ends the run and says why, rather
        // than reading as a list with nothing left in it.
        if (page.unavailable !== undefined) throw new ListingStopped(page.unavailable);
        for (const session of page.sessions) {
          yield { session, before: previous };
          previous = session;
        }
        if (page.more !== true || previous === undefined || stopping.current) return;
        page = await client.nativeSessions(threadId, pageBound(previous));
      }
    });

  const importChosen = () => {
    const chosen = loaded.flatMap((session, index) =>
      unticked.has(session.nativeSessionId) ? [] : [{ session, before: loaded[index - 1] }],
    );
    return run(async function* () {
      yield* chosen;
    });
  };

  const loadMore = async () => {
    const last = loaded.at(-1);
    if (last === undefined) return;
    setLoading(true);
    try {
      const page = await client.nativeSessions(threadId, pageBound(last));
      if (page.unavailable !== undefined) {
        setProgress(`This computer could not list more sessions: ${page.unavailable}`);
        return;
      }
      const known = new Set(loaded.map((session) => session.nativeSessionId));
      setLoaded([...loaded, ...page.sessions.filter((s) => !known.has(s.nativeSessionId))]);
      setMore(page.more === true && page.sessions.length > 0);
    } catch {
      setProgress("This computer could not list more sessions. Try again.");
    } finally {
      setLoading(false);
    }
  };

  const tickedCount = loaded.filter((session) => !unticked.has(session.nativeSessionId)).length;
  const listId = `native-session-import-${String(threadId)}`;
  // Keep fields separate until display so each can be checked for clipping.
  const sessionName = (session: CodeNativeSession) =>
    label(session.title ?? session.nativeSessionId, "nativeTitle");
  const worktree = (branch: string | undefined) =>
    branch === undefined ? "" : ` (${label(branch, "branch")})`;

  return (
    <div className="code-native-session__import">
      <div className="code-native-session__actions">
        {running ? (
          <OctantButton
            type="button"
            size="sm"
            variant="secondary"
            onClick={() => {
              stopping.current = true;
            }}
          >
            Stop
          </OctantButton>
        ) : (
          <>
            <OctantButton
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => void importAll()}
            >
              Import all
            </OctantButton>
            <OctantButton
              type="button"
              size="sm"
              variant="ghost"
              aria-expanded={choosing}
              onClick={() => setChoosing((value) => !value)}
            >
              Choose sessions…
            </OctantButton>
          </>
        )}
      </div>
      {choosing && !running ? (
        <fieldset aria-labelledby={listId} className="code-native-session__choices">
          <legend className="code-native-session__legend" id={listId}>
            Import each ticked session as a thread of its own
          </legend>
          <div className="code-native-session__options">
            {loaded.map((session) => {
              const branch =
                session.worktreeBranch === undefined
                  ? undefined
                  : label(session.worktreeBranch, "branch");
              return (
                <label key={session.nativeSessionId} className="code-native-session__check">
                  <OctantCheckbox
                    checked={!unticked.has(session.nativeSessionId)}
                    onChange={(event) => {
                      const next = new Set(unticked);
                      if (event.target.checked) next.delete(session.nativeSessionId);
                      else next.add(session.nativeSessionId);
                      setUnticked(next);
                    }}
                  />
                  <span className="code-native-session__title">{sessionName(session)}</span>
                  {branch === undefined ? null : (
                    <>
                      {" "}
                      <span className="code-native-session__worktree" title={branch}>
                        {branch}
                      </span>
                    </>
                  )}
                </label>
              );
            })}
          </div>
          <div className="code-native-session__actions">
            {more ? (
              <OctantButton
                type="button"
                size="sm"
                variant="ghost"
                disabled={loading}
                onClick={() => void loadMore()}
              >
                Load more
              </OctantButton>
            ) : null}
            <OctantButton
              type="button"
              size="sm"
              disabled={tickedCount === 0}
              onClick={() => void importChosen()}
            >
              {tickedCount === 1
                ? "Import 1 as a thread"
                : `Import ${String(tickedCount)} as threads`}
            </OctantButton>
          </div>
        </fieldset>
      ) : null}
      <p className="code-native-session__message" role="status" aria-live="polite">
        {typeof progress === "object"
          ? `Importing session ${String(progress.asked)}${worktree(progress.worktreeBranch)}… ${tallySentence(progress.tally)}`
          : label(progress ?? (finished === undefined ? "" : tallySentence(finished)))}
      </p>
      {finished === undefined || finished.refused.length === 0 ? null : (
        <ul aria-label="Sessions not imported" className="code-native-session__refusals">
          {finished.refused.map(({ session, message }, index) => (
            <li key={index}>
              {session === undefined
                ? "More sessions"
                : sessionName(session) + worktree(session.worktreeBranch)}
              : {label(message)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
