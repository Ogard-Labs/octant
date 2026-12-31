import "../checkout/code-terminal-pane.css";
import type { ProjectTerminalClient } from "@octant/client-runtime/project-terminal-client";
import type { CodeTerminalId } from "@octant/contracts/checkout-threads";
import type { ProjectId } from "@octant/contracts/projects";
import type {
  ProjectTerminalCommand,
  ProjectTerminalResult,
  ProjectTerminalView,
} from "@octant/contracts/project-terminals";
import { Ellipsis } from "../ui/icons";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useProjectFileView } from "../checkout/projectFileView";
import { useTerminalEditor } from "../checkout/terminalEditor";
import {
  NO_FILE_VIEW_NOTICE,
  TerminalLinkActionsContext,
  type TerminalLinkActions,
} from "../checkout/terminalLinkActions";
import { withoutTerminalQueries } from "../checkout/terminalQueries";
import { useTerminalPreferences } from "../checkout/terminalPreferences";
import {
  XtermTerminalAdapter,
  type TerminalOutputSink,
  type TerminalPaneCommand,
  type XtermAdapterRuntime,
} from "../checkout/XtermTerminalAdapter";
import { OctantMenu } from "../ui/base/OctantMenu";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { BusyTerminalDialog } from "../checkout/BusyTerminalDialog";
import { useHostNetworkName } from "../platform";

export interface ZenProjectTerminalCardProps {
  readonly client: ProjectTerminalClient;
  readonly projectId: ProjectId;
  readonly terminalId: CodeTerminalId;
  /**
   * Whether this card holds one of the space's live slots. Out of a slot it
   * stops reading the shell; on return it attaches again and draws the
   * shell's recent output.
   */
  readonly live: boolean;
  readonly loadRuntime?: () => Promise<XtermAdapterRuntime>;
  /** This person's shell is an SSH session; stopping it cannot prove remote processes ended. */
  readonly serverConnection?: boolean;
  /**
   * Opens a new shell for the Project in this card's place, through the
   * ordinary start. Offered only for a shell a host restart ended. Resolves
   * true once a new shell started, after which the card offers no second one.
   */
  readonly onRestart?: () => Promise<boolean>;
  /**
   * Opens a terminal running the window's Work task's provider program, in a
   * card of its own. Absent when that provider has none; the host still
   * decides, and refuses anyone but the person.
   */
  readonly onOpenProviderTerminal?: { readonly name: string; readonly open: () => void };
  /**
   * Set when this card's terminal runs the Work task's provider program rather
   * than a shell, as its pinned element records.
   */
  readonly providerProgramName?: string;
  /**
   * Set when this view started the shell a moment ago. The card's first
   * attach then draws the shell's opening output whole, so its questions are
   * answered: the shell may still be waiting on them (fish waits about two
   * seconds for the terminal to say which it is). Every other attach draws
   * past output and answers none of its questions.
   */
  readonly startedHere?: boolean;
  /** Told once the card has drawn the opening of a shell it was told it started. */
  readonly onStartDrawn?: () => void;
  /**
   * Closes the tab this terminal stands in, for the terminal's close chord.
   * Absent on a card, where the chord is left to the window.
   */
  readonly onCloseTab?: () => void;
  /**
   * Told the program running in place of the shell as the host reads it, so
   * the tab that shows this terminal names it and its close asks first.
   */
  readonly onRunningProgram?: (program: string | undefined) => void;
}

/**
 * A pinned window onto a terminal a checkout Project owns without a thread.
 *
 * It attaches to a shell this window already opened and never starts one.
 * Everything it sends names the Project and the shell, and the host decides
 * whether this window may still reach them; a refusal is shown as the host's
 * sentence, so a card whose Project was archived says so instead of going
 * quiet. It offers nothing that hands the shell's output to a thread.
 */
export function ZenProjectTerminalCard(props: ZenProjectTerminalCardProps) {
  const { client, projectId, terminalId, live } = props;
  const [terminal, setTerminal] = useState<ProjectTerminalView>();
  const [initialOutput, setInitialOutput] = useState("");
  // The output a terminal not yet drawn starts with is a new shell's opening.
  const [initialIsOpening, setInitialIsOpening] = useState(false);
  const outputRef = useRef("");
  const outputSinkRef = useRef<TerminalOutputSink | undefined>(undefined);
  const [failure, setFailure] = useState<string>();
  const [endedByRestart, setEndedByRestart] = useState(false);
  const [restarting, setRestarting] = useState(false);
  // Once a replacement started, the button stays spent even if this card
  // lingers, so a second click cannot open a second shell.
  const [replaced, setReplaced] = useState(false);
  // The shell's own exit code after a stop is the signal it was sent, not
  // something it chose; the person pressed Stop, so the card says so.
  const [stopped, setStopped] = useState(false);
  const [confirmingStop, setConfirmingStop] = useState<string>();
  const editor = useTerminalEditor();
  const fileView = useProjectFileView();
  const onServer = props.serverConnection === true;
  const networkName = useHostNetworkName();
  const runningProgram = terminal?.state === "running" ? terminal.runningProgram : undefined;
  const onRunningProgram = props.onRunningProgram;
  // Kept as the card unmounts: a tab behind another still runs its program,
  // and its close asks about it.
  useEffect(() => onRunningProgram?.(runningProgram), [onRunningProgram, runningProgram]);
  // A Project terminal has no checkout: a printed path opens in the person's
  // editor where the window can launch one, else in Work's own file view.
  const linkActions = useMemo<TerminalLinkActions>(
    () => ({
      openPath: async (file) => {
        if (onServer) return "Octant has no file view for a server Project's files yet.";
        // Naming the terminal lets the host start a relative path in the
        // folder this shell started in, not only the Project's main folder.
        if (editor !== undefined)
          return editor(
            { kind: "project", projectId: String(projectId), terminalId: String(terminalId) },
            file,
          );
        if (fileView !== undefined) return fileView(projectId, file, String(terminalId));
        return NO_FILE_VIEW_NOTICE;
      },
      ...(onServer ? {} : { fileLinkHost: networkName ?? "" }),
    }),
    [editor, fileView, networkName, onServer, projectId, terminalId],
  );
  const cursor = useRef(0);
  const [preferences] = useTerminalPreferences();
  // Read on each request, so a changed setting applies from the next read.
  const scrollbackLines = useRef(preferences.scrollbackLines);
  scrollbackLines.current = preferences.scrollbackLines;
  const wakeReader = useRef<(() => void) | undefined>(undefined);
  const writes = useRef(Promise.resolve());
  const pending = useRef("");
  // The shell this card has attached to before. A later attach to it, once
  // the card is back in its slot, draws output it already drew.
  const attachedTo = useRef<string | undefined>(undefined);
  // `startedHere` is read when an attach answers rather than as one of the
  // reader's inputs, so Zen dropping it once the opening is drawn does not
  // restart the reader and attach again.
  const latestProps = useRef(props);
  useLayoutEffect(() => {
    latestProps.current = props;
  });

  const send = useCallback(
    (command: ProjectTerminalCommand, signal?: AbortSignal): Promise<ProjectTerminalResult> =>
      client.execute(command, signal),
    [client],
  );

  useEffect(() => {
    if (!live) {
      // On return the terminal is drawn again from this text before the
      // attach answers, so a question answered while live would be answered
      // twice. Out of its slot the card draws nothing in the meantime.
      const scrubbed = withoutTerminalQueries(outputRef.current);
      outputRef.current = scrubbed;
      setInitialOutput(scrubbed);
      setInitialIsOpening(false);
      return;
    }
    const controller = new AbortController();
    void (async () => {
      let idleDelayMs = 150;
      let first = true;
      let reconnecting = false;
      while (!controller.signal.aborted) {
        let result: ProjectTerminalResult;
        try {
          result = first
            ? await send(
                { kind: "attach", projectId, terminalId, replayLines: scrollbackLines.current },
                controller.signal,
              )
            : await send(
                {
                  kind: "read-output",
                  projectId,
                  terminalId,
                  afterCharacters: cursor.current,
                  replayLines: scrollbackLines.current,
                },
                controller.signal,
              );
        } catch {
          if (controller.signal.aborted) return;
          // Break a partial clipboard request now, even if recovery brings
          // no text. An ordinary empty poll still leaves the request intact.
          if (!first && !reconnecting) outputSinkRef.current?.append("", "history");
          reconnecting = true;
          setFailure(
            props.serverConnection
              ? "SSH status is unavailable. No input was retried."
              : "This terminal is unavailable. Reconnecting…",
          );
          await wait(controller.signal, 2_000);
          continue;
        }
        if (controller.signal.aborted || latestProps.current.terminalId !== terminalId) return;
        if (result.kind !== "project-terminal") {
          setEndedByRestart(
            result.kind === "project-terminal-refused" && result.reason === "host-restarted",
          );
          setFailure(
            result.kind === "project-terminal-refused"
              ? result.message
              : "This terminal is unavailable.",
          );
          return;
        }
        const read = result.output;
        if (first) {
          // An attach draws the shell's recent output from the start. The
          // questions in it were asked of whoever was watching then, and
          // answered now they would reach the shell as typed keys; the host
          // passes on the answers of whoever typed last, which can be this
          // view. Only the opening of a shell this view just started is drawn
          // whole, once.
          const answersStart =
            latestProps.current.startedHere === true && attachedTo.current !== String(terminalId);
          attachedTo.current = String(terminalId);
          const text = read?.text ?? "";
          const opening = answersStart ? text : withoutTerminalQueries(text);
          outputRef.current = opening;
          if (outputSinkRef.current !== undefined) {
            outputSinkRef.current.replace(opening, answersStart);
          } else {
            setInitialOutput(opening);
            setInitialIsOpening(answersStart);
          }
          if (answersStart) latestProps.current.onStartDrawn?.();
          first = false;
        } else if (read !== undefined && read.text.length > 0) {
          outputRef.current = read.replace ? read.text : `${outputRef.current}${read.text}`;
          if (outputSinkRef.current !== undefined) {
            if (read.replace) outputSinkRef.current.replace(read.text);
            else {
              const liveDelta =
                !reconnecting &&
                result.terminal.state === "running" &&
                result.terminal.terminalId === terminalId &&
                read.characters === cursor.current + read.text.length;
              outputSinkRef.current.append(read.text, liveDelta ? "live" : "history");
            }
          } else {
            setInitialOutput(outputRef.current);
          }
        }
        reconnecting = false;
        if (read !== undefined) cursor.current = read.characters;
        setTerminal(result.terminal);
        setFailure(undefined);
        if (result.terminal.state !== "running") return;
        if (read !== undefined && read.text.length > 0) {
          idleDelayMs = 150;
          continue;
        }
        const wake = new AbortController();
        wakeReader.current = () => wake.abort();
        await wait(controller.signal, idleDelayMs, wake.signal);
        wakeReader.current = undefined;
        // A keystroke wakes the reader; the echo it expects must not wait
        // behind an idle back-off that had grown to two seconds.
        idleDelayMs = wake.signal.aborted ? 150 : Math.min(idleDelayMs * 2, 2_000);
      }
    })();
    return () => controller.abort();
  }, [live, projectId, send, terminalId, props.serverConnection]);

  const write = (data: string) => {
    if (data === "") return;
    pending.current += data;
    const flush = async () => {
      const buffered = pending.current;
      if (buffered === "") return;
      pending.current = "";
      try {
        const result = await send({ kind: "write", projectId, terminalId, data: buffered });
        if (result.kind === "project-terminal-refused") setFailure(result.message);
        wakeReader.current?.();
      } catch {
        setFailure(
          props.serverConnection
            ? "Terminal input could not be confirmed. Nothing was retried."
            : "Terminal input failed. Reconnect and retry.",
        );
      }
    };
    writes.current = writes.current.then(flush, flush);
  };

  const resize = (columns: number, rows: number) => {
    void send({ kind: "resize", projectId, terminalId, columns, rows }).catch(() => undefined);
  };

  const stop = async () => {
    try {
      const result = await send({ kind: "stop", projectId, terminalId });
      if (result.kind !== "project-terminal") {
        setFailure(
          result.kind === "project-terminal-refused"
            ? result.message
            : "The terminal did not stop.",
        );
      } else {
        setStopped(true);
        setTerminal(result.terminal);
      }
    } catch {
      setFailure(
        props.serverConnection
          ? "The SSH close could not be confirmed. Check the server."
          : "The terminal could not be stopped. Reconnect and retry.",
      );
    }
  };

  const { onRestart } = props;
  // A shell a host restart ended is offered back in one click: an ordinary
  // start at the Project's root, which the host checks as it would any
  // start. Nothing the ended shell held is replayed into the new one. This
  // holds whether the card had never shown the shell or was following it.
  if (endedByRestart && failure !== undefined && onRestart !== undefined) {
    return (
      <div className="zen-terminal-card__notice zen-terminal-card__ended">
        <p role="status">{failure}</p>
        <OctantButton
          disabled={restarting || replaced}
          onClick={() => {
            if (restarting || replaced) return;
            setRestarting(true);
            void onRestart()
              .then((started) => {
                if (started) setReplaced(true);
              })
              .catch(() => undefined)
              .finally(() => setRestarting(false));
          }}
          size="sm"
          type="button"
          variant="secondary"
        >
          {restarting ? "Restarting…" : "Restart terminal"}
        </OctantButton>
      </div>
    );
  }
  if (failure !== undefined && terminal === undefined) {
    return (
      <p className="zen-terminal-card__notice" role="status">
        {failure}
      </p>
    );
  }
  if (!live) {
    return (
      <p className="zen-terminal-card__notice" role="status">
        Paused while this card is out of view. It picks the shell back up when you return to it.
      </p>
    );
  }
  if (terminal === undefined) {
    return (
      <p className="zen-terminal-card__notice" role="status">
        Opening this terminal…
      </p>
    );
  }
  const running = terminal.state === "running" && failure === undefined;
  return (
    <section aria-label="Project terminal" className="code-delivery-pane code-terminal-pane">
      {failure === undefined ? null : <OctantAlert tone="warning">{failure}</OctantAlert>}
      {props.providerProgramName === undefined ? null : (
        <OctantAlert layout="row" className="code-terminal-pane__provider" tone="neutral">
          {props.providerProgramName} runs here on its own, with its own approvals. What you do in
          it stays outside this thread's record and usage.
        </OctantAlert>
      )}
      {terminal.state === "running" ? (
        <div className="code-terminal-pane__actions-menu">
          <OctantMenu
            items={[
              { value: "stop", label: "Stop terminal" },
              ...(props.onOpenProviderTerminal === undefined
                ? []
                : [
                    {
                      value: "provider",
                      label: `Open ${props.onOpenProviderTerminal.name} terminal`,
                    },
                  ]),
            ]}
            onValueChange={(value) => {
              if (value !== "stop") props.onOpenProviderTerminal?.open();
              // A program at work in the shell is what a stop would cut off.
              else if (terminal.runningProgram !== undefined && preferences.confirmStopWhileBusy)
                setConfirmingStop(terminal.runningProgram);
              else void stop();
            }}
            selectionMode="action"
            trigger={<Ellipsis aria-hidden="true" size={16} />}
            triggerClassName="code-terminal-pane__actions-trigger"
            triggerLabel="More terminal actions"
            value="stop"
          />
        </div>
      ) : (
        <p className="code-delivery-pane__notice" role="status">
          {props.serverConnection
            ? terminal.uncertainty === "server-stop-unconfirmed"
              ? "SSH session close requested. Programs may still be running on the server."
              : "SSH connection ended. Programs may still be running on the server."
            : stopped
              ? "Stopped"
              : terminal.state === "exited"
                ? terminal.exitCode === undefined
                  ? "Exited without a reported code"
                  : `Exited with code ${terminal.exitCode}`
                : "Stopped"}
        </p>
      )}
      <TerminalLinkActionsContext value={linkActions}>
        <XtermTerminalAdapter
          ariaLabel="Project terminal"
          interactive={running}
          {...(props.loadRuntime === undefined ? {} : { loadRuntime: props.loadRuntime })}
          {...(props.onCloseTab === undefined
            ? {}
            : {
                onCommand: (command: TerminalPaneCommand) => {
                  if (command !== "terminal-close") return false;
                  props.onCloseTab?.();
                  return true;
                },
              })}
          onData={write}
          onOutputSink={(sink) => {
            outputSinkRef.current = sink;
          }}
          onResize={resize}
          output={initialOutput}
          outputIsOpening={initialIsOpening}
          shellKey={String(terminalId)}
        />
      </TerminalLinkActionsContext>
      {terminal.state === "running" ? (
        <span className="sr-only" role="status">
          {terminal.runningProgram === undefined
            ? "Running"
            : `Running: ${terminal.runningProgram}`}
        </span>
      ) : null}
      <OctantDialogPresence>
        {confirmingStop === undefined ? null : (
          <BusyTerminalDialog
            action="stop"
            onCancel={() => setConfirmingStop(undefined)}
            onConfirm={() => {
              setConfirmingStop(undefined);
              void stop();
            }}
            program={confirmingStop}
          />
        )}
      </OctantDialogPresence>
    </section>
  );
}

async function wait(signal: AbortSignal, delayMs: number, wake?: AbortSignal): Promise<void> {
  if (signal.aborted || wake?.aborted === true) return;
  await new Promise<void>((resolve) => {
    const done = () => {
      globalThis.clearTimeout(timeout);
      signal.removeEventListener("abort", done);
      wake?.removeEventListener("abort", done);
      resolve();
    };
    const timeout = globalThis.setTimeout(done, delayMs);
    signal.addEventListener("abort", done, { once: true });
    wake?.addEventListener("abort", done, { once: true });
  });
}
