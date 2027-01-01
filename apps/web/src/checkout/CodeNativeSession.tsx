import { History, X } from "../ui/icons";
import { useCallback, useEffect, useRef, useState } from "react";
import { useSessionLabel } from "../terminalSessions/useSessionLabel";
import { useTranscriptDisplayMask } from "../transcript/displayMask";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantRadioGroup, OctantRadioGroupItem } from "../ui/base/OctantRadioGroup";
import type { ThreadSessionClient } from "./codeSessionClient";
import { CodeNativeSessionImport } from "./CodeNativeSessionImport";
import { interfaceLocale } from "../theme/interfaceLocale";
import "./code-native-session.css";
import { formatDateTime } from "../theme/timestampFormat";

type Listed = Awaited<ReturnType<NonNullable<ThreadSessionClient<string>["nativeSessions"]>>>;
type ImportedHistory = NonNullable<NonNullable<Listed["adopted"]>["history"]>;

const NOT_IMPORTED: Readonly<
  Record<Extract<ImportedHistory, { status: "none" }>["reason"], string>
> = {
  unsupported: "This provider does not let Octant read the session's earlier messages.",
  empty: "The session had no earlier messages.",
  unreadable: "The session's earlier messages could not be read.",
};

/**
 * The earlier conversation of the session the thread was started from, as
 * its adoption imported it: kept apart from the thread's own turns and
 * marked as imported, since the provider holds it and Octant never sent it.
 */
function ImportedSessionHistory(props: { readonly history: ImportedHistory }) {
  const [open, setOpen] = useState(false);
  const label = useSessionLabel();
  const mask = useTranscriptDisplayMask();
  const { history } = props;
  if (history.status === "none")
    return <p className="code-native-session__message">{NOT_IMPORTED[history.reason]}</p>;
  const count = history.messages.length;
  return (
    <div className="code-native-session__imported">
      <div className="code-native-session__row">
        <span className="code-native-session__label">
          Imported from the provider's session ·{" "}
          {count === 1 ? "1 message" : `${String(count)} messages`}
        </span>
        <OctantButton
          type="button"
          size="sm"
          variant="ghost"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          {open ? "Hide" : "Show"}
        </OctantButton>
      </div>
      {open ? (
        <ol aria-label="Imported earlier conversation" className="code-native-session__history">
          {history.omittedMessages === undefined ? null : (
            <li className="code-native-session__omitted">
              {history.omittedMessages === 1
                ? "1 earlier message was not imported."
                : `${String(history.omittedMessages)} earlier messages were not imported.`}
            </li>
          )}
          {history.messages.map((message, index) => (
            <li
              key={index}
              className="code-native-session__imported-message"
              data-role={message.role}
            >
              <span className="code-native-session__speaker">
                {message.role === "person" ? "You" : "Agent"}
              </span>
              {message.text.length === 0 ? null : (
                <p className="code-native-session__text">
                  {mask && message.clipped ? "••••" : (mask?.(message.text) ?? message.text)}
                  {message.clipped === true ? " … (cut short)" : ""}
                </p>
              )}
              {message.tools === undefined ? null : (
                <p className="code-native-session__tools">
                  Used {message.tools.map((tool) => label(tool, "tool")).join(", ")}
                </p>
              )}
            </li>
          ))}
        </ol>
      ) : null}
    </div>
  );
}

const lastWritten = (milliseconds: number) =>
  formatDateTime(milliseconds, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

/**
 * Starting an empty folder or checkout thread from a session its provider keeps for
 * this folder and account, begun outside Octant, and, once started from one,
 * the session's own id in the thread's details. Nothing shows for a thread
 * that has messages of its own and was not started from a session, or while
 * the provider offers none.
 */
export function CodeNativeSession<Id extends string>(props: {
  readonly threadId: Id;
  readonly threadHasTurns: boolean;
  readonly client: ThreadSessionClient<Id> | undefined;
  /**
   * The thread sits on the Project's own folder (not a managed worktree or a
   * working folder), the only place the host imports from; elsewhere the
   * import actions stay hidden rather than offered to be refused.
   */
  readonly onProjectFolder?: boolean;
}) {
  const { threadId, threadHasTurns, client, onProjectFolder = false } = props;
  const label = useSessionLabel();
  const [listed, setListed] = useState<Listed>();
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();
  // Kept after a run empties the list, so its outcome stays readable.
  const [imported, setImported] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const activeThread = useRef(String(threadId));
  activeThread.current = String(threadId);

  const refresh = useCallback(async () => {
    if (client?.nativeSessions === undefined) return;
    const key = String(threadId);
    try {
      const next = await client.nativeSessions(threadId);
      if (activeThread.current === key) setListed(next);
    } catch {
      if (activeThread.current === key) setListed(undefined);
    }
  }, [client, threadId]);

  useEffect(() => {
    setListed(undefined);
    setOpen(false);
    setChosen(undefined);
    setMessage(undefined);
    setImported(false);
    setDismissed(false);
    void refresh();
  }, [refresh, threadHasTurns]);

  const adopt = async () => {
    if (client?.adoptNativeSession === undefined || chosen === undefined) return;
    const choice = listed?.sessions.find((session) => session.nativeSessionId === chosen);
    if (choice === undefined) return;
    setBusy(true);
    setMessage(undefined);
    try {
      const result = await client.adoptNativeSession(threadId, choice.nativeSessionId);
      if ("message" in result) setMessage(result.message);
      else setOpen(false);
      await refresh();
    } catch {
      setMessage("This computer could not start this thread from that session. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const adopted = listed?.adopted;
  if (adopted !== undefined) {
    const sessionId = label(adopted.nativeSessionId);
    return (
      <section aria-label="Thread details" className="code-native-session">
        <div className="code-native-session__row">
          <History aria-hidden="true" size={16} className="code-native-session__icon" />
          <span className="code-native-session__label">
            Continues a session started outside Octant
          </span>
          <code className="code-native-session__id" title={sessionId}>
            {sessionId}
          </code>
          <OctantButton
            type="button"
            size="sm"
            variant="ghost"
            aria-label="Copy the session id"
            onClick={() => void navigator.clipboard?.writeText(adopted.nativeSessionId)}
          >
            Copy
          </OctantButton>
        </div>
        {adopted.history === undefined ? null : (
          <ImportedSessionHistory history={adopted.history} />
        )}
      </section>
    );
  }
  const nativeSessions = client?.nativeSessions;
  const importNativeSession = client?.importNativeSession;
  const hasLinkedWorktreeSessions =
    listed !== undefined && listed.sessions.some((session) => session.worktreeBranch !== undefined);
  const adoptableSessions =
    listed === undefined
      ? []
      : listed.sessions.filter((session) => session.worktreeBranch === undefined);
  // The radio also writes its value to a hidden input. Keep provider IDs in state.
  const chosenIndex = adoptableSessions.findIndex((session) => session.nativeSessionId === chosen);
  const canImport =
    onProjectFolder &&
    nativeSessions !== undefined &&
    importNativeSession !== undefined &&
    listed !== undefined &&
    (listed.sessions.length >= 2 || listed.more === true || hasLinkedWorktreeSessions || imported);
  if (
    dismissed ||
    threadHasTurns ||
    listed === undefined ||
    (listed.sessions.length === 0 && !imported)
  )
    return null;
  const count = `${String(listed.sessions.length)}${listed.more === true ? "+" : ""}`;
  return (
    <section
      aria-label="Sessions started outside Octant"
      className="code-native-session code-native-session--notice"
    >
      <div className="code-native-session__row">
        <History aria-hidden="true" size={16} className="code-native-session__icon" />
        <span className="code-native-session__label">
          {listed.sessions.length === 0
            ? "No more sessions in this folder to import"
            : hasLinkedWorktreeSessions
              ? count === "1"
                ? "1 session in this folder or its linked worktrees was started outside Octant"
                : `${count} sessions in this folder and its linked worktrees were started outside Octant`
              : count === "1"
                ? "1 session in this folder was started outside Octant"
                : `${count} sessions in this folder were started outside Octant`}
        </span>
        <div className="code-native-session__bar-actions">
          {adoptableSessions.length === 0 ? null : (
            <OctantButton
              type="button"
              size="sm"
              variant="ghost"
              aria-expanded={open}
              onClick={() => setOpen((value) => !value)}
            >
              {open ? "Hide" : "Continue one"}
            </OctantButton>
          )}
          <OctantButton
            type="button"
            size="icon-xs"
            variant="ghost"
            aria-label="Dismiss outside sessions notice"
            title="Dismiss"
            onClick={() => setDismissed(true)}
          >
            <X aria-hidden="true" size={12} />
          </OctantButton>
        </div>
      </div>
      {canImport ? (
        <CodeNativeSessionImport
          threadId={String(threadId)}
          client={{
            nativeSessions: (_thread, before) => nativeSessions(threadId, before),
            importNativeSession: (_thread, nativeSessionId, before) =>
              importNativeSession(threadId, nativeSessionId, before),
          }}
          firstPage={listed}
          onFinished={() => {
            setImported(true);
            void refresh();
          }}
        />
      ) : null}
      {open && adoptableSessions.length > 0 ? (
        <div className="code-native-session__choices">
          <p className="code-native-session__legend" id={`native-session-${String(threadId)}`}>
            Continue a session in this thread
          </p>
          <OctantRadioGroup
            aria-labelledby={`native-session-${String(threadId)}`}
            className="code-native-session__options"
            onValueChange={(value) => setChosen(adoptableSessions[Number(value)]?.nativeSessionId)}
            value={chosenIndex < 0 ? "" : String(chosenIndex)}
          >
            {adoptableSessions.map((session, index) => (
              <div
                key={session.nativeSessionId}
                className="code-native-session__choice"
                data-checked={chosen === session.nativeSessionId ? "" : undefined}
              >
                <OctantRadioGroupItem
                  className="code-native-session__option"
                  size={null}
                  value={String(index)}
                  variant="ghost"
                >
                  <span className="code-native-session__title">
                    {label(session.title ?? session.nativeSessionId, "nativeTitle")}
                  </span>
                  <span className="code-native-session__meta">
                    {session.gitBranch === undefined
                      ? ""
                      : `${label(session.gitBranch, "branch")} · `}
                    {lastWritten(session.lastModified)}
                  </span>
                </OctantRadioGroupItem>
              </div>
            ))}
          </OctantRadioGroup>
          <div className="code-native-session__actions">
            <OctantButton
              type="button"
              size="sm"
              disabled={busy || chosen === undefined}
              onClick={() => void adopt()}
            >
              Continue in this thread
            </OctantButton>
          </div>
        </div>
      ) : null}
      {message === undefined ? null : (
        <p className="code-native-session__message" role="status">
          {label(message)}
        </p>
      )}
    </section>
  );
}
