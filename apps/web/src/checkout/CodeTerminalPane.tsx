import { THREAD_PROTOCOL } from "@octant/contracts/thread-protocol";
import "./code-terminal-pane.css";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import { useDockBarControls } from "../shell/dockBarControls";
import type { CheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import { CheckoutThreadClientFailure } from "@octant/client-runtime/checkout-thread-client";
import type { ThreadId } from "@octant/contracts/thread-id";
import type { CodeCheckoutId, CodeTerminalId } from "@octant/contracts/checkout-threads";
import type { CodeOperationId, CodeOperationResult } from "@octant/contracts/code-operations";
import type { ProviderExecutionPolicy } from "@octant/contracts/providers";
import type {
  TerminalBrowserGrantOutcome,
  TerminalBrowserGrantRefusalReason,
} from "@octant/contracts/terminal-browser-grants";
import {
  Ban,
  ClipboardPaste,
  ColumnsTwo,
  Copy,
  Ellipsis,
  Folder,
  Globe,
  MessageSquarePlus,
  Pin,
  Plus,
  RotateCw,
  Rows2,
  Stop,
  Terminal as TerminalIcon,
  X,
} from "../ui/icons";
import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { MarkdownFileActionsContext } from "../markdown/markdownLinkActions";
import { useTerminalEditor } from "./terminalEditor";
import {
  NO_FILE_VIEW_NOTICE,
  TerminalLinkActionsContext,
  type TerminalLinkActions,
} from "./terminalLinkActions";
import { OctantContextMenu } from "../ui/base/OctantContextMenu";
import type { OctantMenuItem } from "../ui/base/OctantMenu";
import { OctantMenu } from "../ui/base/OctantMenu";
import {
  XtermTerminalAdapter,
  type TerminalOutputSink,
  type TerminalPaneCommand,
  type XtermAdapterRuntime,
} from "./XtermTerminalAdapter";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { waitForReconnect } from "../lib/waitForReconnect";
import { useTerminalPreferences } from "./terminalPreferences";
import { BusyTerminalDialog } from "./BusyTerminalDialog";
import { useHostNetworkName } from "../platform";

type TerminalResult = Extract<CodeOperationResult, { readonly kind: "terminal-state" }>;

export interface CodeTerminalPaneProps {
  /**
   * `watchTerminal` is the live path. A client without it reads the journal,
   * which is also what a host that refuses or lacks the stream falls back to.
   */
  readonly client: Pick<
    CheckoutThreadClient,
    "executeOperation" | "operationContent" | "subscribeOperation" | "watchTerminal"
  >;
  readonly createOperationId: () => CodeOperationId;
  readonly executionPolicy: ProviderExecutionPolicy;
  readonly loadRuntime?: () => Promise<XtermAdapterRuntime>;
  /**
   * Puts the text selected in this terminal into the thread's composer. Absent
   * when no composer is reachable, which hides the affordance rather than
   * offering a button that would drop what the user selected.
   */
  readonly onAddSelectionToThread?: (selection: string) => void;
  /**
   * Offers to restart this checkout thread terminal with its Browser grant on.
   * Only a thread terminal this surface can restart offers it; the host still
   * decides, admitting a local window or a Full person-paired device and
   * refusing every other caller.
   */
  readonly offerBrowserGrant?: boolean;
  /** Opens a second terminal for this thread. Absent when tabs cannot open. */
  readonly onOpenAnotherTerminal?: () => void;
  /**
   * Opens a terminal tab running the thread's provider's own program. Absent
   * when the provider has none or tabs cannot open; the host still decides,
   * and refuses anyone but the person.
   */
  readonly onOpenProviderTerminal?: { readonly name: string; readonly open: () => void };
  /** Set when this pane runs the thread's provider's own program rather than a shell. */
  readonly providerProgramName?: string;
  /**
   * Told the program running in place of the shell whenever that changes, and
   * nothing once the shell is back at its prompt or ended, so the tab that
   * shows this pane can name it.
   */
  readonly onRunningProgram?: (program: string | undefined) => void;
  /** Opens the thread composer's Access menu when shown with Plan access. */
  readonly onOpenModeMenu?: () => void;
  /** Puts a new shell beside (`right`) or below (`down`) this one, in the same tab. */
  readonly onSplit?: (direction: "right" | "down") => void;
  /**
   * Takes this terminal's split away once its shell has stopped. The pane
   * stops the shell first, asking when a program is at work in it.
   */
  readonly onCloseSplit?: () => void;
  /**
   * Closes the tab this terminal is the first shell of. The tab's own close
   * asks about a busy program and stops what it stops. Absent, the close
   * chord does nothing.
   */
  readonly onCloseTab?: () => void;
  /**
   * Pins this terminal to the focus zone. Absent on a card that is already a
   * pinned window onto the shell, which has nothing to pin.
   */
  readonly onPinTerminal?: () => void;
  readonly restart?: {
    readonly columns: number;
    readonly createTerminalId: () => CodeTerminalId;
    readonly credentialRefs: readonly string[];
    /**
     * The Project's extra folders, by absolute path. Each is offered as a
     * place to restart this terminal; the host accepts only a folder the
     * Project still lists.
     */
    readonly folders?: ReadonlyArray<string>;
    /** Restart the provider's program rather than a shell. */
    readonly program?: "provider";
    readonly rows: number;
  };
  readonly result: TerminalResult;
  /**
   * Set for a thread whose Project is on a server: its files are there, out
   * of the desktop's editor's reach, so every click opens its Files tab.
   */
  readonly onServer?: boolean;
  /**
   * Set when this view started `result`'s shell, so its first frame is the
   * shell's opening and is answered. Unset, the first frame is a replay of a
   * shell started elsewhere, and a query in it is not this view's to answer.
   */
  readonly startedHere?: boolean;
  /**
   * Told once the opening of a shell `startedHere` names is drawn, so the view
   * that started it stops saying so: a pane it mounts again for that shell,
   * after Plan or a checkout that went away, draws the history as a replay
   * and answers none of the queries in it.
   */
  readonly onOpeningDrawn?: () => void;
  /** Told whenever the pane switches to a replacement shell (restart or Browser grant). */
  readonly onTerminalIdChange?: (terminalId: CodeTerminalId) => void;
  readonly scope: { readonly checkoutId: CodeCheckoutId; readonly threadId: ThreadId };
  /**
   * The thread's working directory inside its checkout, where the shell starts
   * unless a restart picked an extra folder. A relative path the shell prints
   * is relative to it, not to the checkout.
   */
  readonly startsIn?: string;
}

export function CodeTerminalPane(props: CodeTerminalPaneProps) {
  const [preferences] = useTerminalPreferences();
  // Read when the stream (re)opens; a changed setting applies to the next one.
  const scrollbackLines = useRef(preferences.scrollbackLines);
  scrollbackLines.current = preferences.scrollbackLines;
  const [result, setResult] = useState(props.result);
  const [initialOutput, setInitialOutput] = useState("");
  const replayKey = terminalReplayKey(result);
  const replayContentId = result.transcript?.contentId;
  const [loadedReplayKey, setLoadedReplayKey] = useState<string | undefined>(() =>
    props.result.transcript === undefined ? terminalReplayKey(props.result) : undefined,
  );
  const [failure, setFailure] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [confirmingFolder, setConfirmingFolder] = useState<string>();
  // The extra folder a restart started the shell in, as the host reports it,
  // so a window that attaches after a reload knows it too; a relative path the
  // shell prints is relative to that folder rather than the checkout.
  const startedIn = result.startedIn;
  const fileActions = useContext(MarkdownFileActionsContext);
  const editor = useTerminalEditor();
  const networkName = useHostNetworkName();
  const threadId = String(props.scope.threadId);
  const startsIn = props.startsIn === "." ? undefined : props.startsIn;
  const onServer = props.onServer === true;
  const linkActions = useMemo<TerminalLinkActions>(
    () => ({
      openPath: async (printed, modified) => {
        const rooted = printed.path.startsWith("/") || printed.path.startsWith("~/");
        const base = startedIn ?? startsIn;
        const file =
          rooted || base === undefined ? printed : { ...printed, path: `${base}/${printed.path}` };
        // Mod+click opens the person's editor where the window can launch one;
        // a plain click, one with no editor, or one on a server thread, whose
        // files the editor here cannot open, opens the thread's Files tab.
        if (modified && editor !== undefined && !onServer)
          return editor({ kind: "thread.checkout", threadId }, file);
        if (fileActions === undefined) return NO_FILE_VIEW_NOTICE;
        fileActions.openCitedFile(file);
        return undefined;
      },
      // A thread on a server is refused by the host for any path outside its
      // folder, so a `file:` link there opens nothing either.
      fileLinkHost: networkName ?? "",
    }),
    [editor, fileActions, networkName, onServer, startedIn, startsIn, threadId],
  );
  const [confirmingBrowser, setConfirmingBrowser] = useState(false);
  const [confirmingBusy, setConfirmingBusy] = useState<
    { readonly action: "stop" | "restart" | "close"; readonly program: string } | undefined
  >(undefined);
  /** What the host last said runs in place of the shell; unknown means the prompt. */
  const [runningProgram, setRunningProgram] = useState<string>();
  const onRunningProgram = useRef(props.onRunningProgram);
  onRunningProgram.current = props.onRunningProgram;
  const onTerminalIdChange = useRef(props.onTerminalIdChange);
  onTerminalIdChange.current = props.onTerminalIdChange;
  const [browserPending, setBrowserPending] = useState(false);
  const [browserRefusal, setBrowserRefusal] = useState<string>();
  const readSelection = useRef<(() => string) | undefined>(undefined);
  const outputSink = useRef<TerminalOutputSink | undefined>(undefined);
  const operationQueue = useRef(Promise.resolve());
  const pendingWrite = useRef<{ terminalId: CodeTerminalId; data: string } | undefined>(undefined);
  const pendingResize = useRef<
    | { readonly terminalId: CodeTerminalId; readonly columns: number; readonly rows: number }
    | undefined
  >(undefined);
  const resizeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const lastResized = useRef<string | undefined>(undefined);
  const latestTerminalId = useRef(result.terminalId);
  latestTerminalId.current = result.terminalId;
  const queuedWrites = useRef(0);
  const coalesceScheduled = useRef(false);
  const wakeReplay = useRef<(() => void) | undefined>(undefined);
  /** The transcript the journal handed this pane, which the journal path resumes from. */
  const replayText = useRef("");
  /**
   * Where that transcript ends in the terminal's own offsets, so the live stream
   * continues it instead of replacing it. Unknown once the host truncated it:
   * the offset of its first character is then not the pane's to know.
   */
  const replayOffset = useRef<number | undefined>(0);
  const replayTruncated = result.transcript?.truncated === true;
  const interactive = props.executionPolicy !== "plan" && result.state === "running";
  const replayReady = loadedReplayKey === replayKey;
  // Read from the host's last answer about this shell, never from having asked:
  // an attach reports a live grant, and a shell that stopped took its grant
  // with it.
  const browserOn = result.state === "running" && result.browserGrant?.status === "granted";
  const canOfferBrowser =
    props.offerBrowserGrant === true &&
    props.restart !== undefined &&
    props.executionPolicy !== "plan" &&
    !browserOn;

  useEffect(() => setResult(props.result), [props.result]);

  /** The shell whose first frame is its opening, until that frame is drawn. */
  const openingOf = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (props.startedHere === true) openingOf.current = String(props.result.terminalId);
  }, [props.startedHere, props.result.terminalId]);
  const startedHere = (next: TerminalResult) => {
    openingOf.current = String(next.terminalId);
    setResult(next);
  };

  useEffect(() => {
    onTerminalIdChange.current?.(result.terminalId);
  }, [result.terminalId]);

  useEffect(() => {
    if (result.state !== "running") setRunningProgram(undefined);
  }, [result.state, result.terminalId]);

  // Not cleared when the pane unmounts: a terminal in a tab behind another
  // keeps running, and its tab, and a close that would stop it, still need
  // its program. The close that ends the shell clears it.
  useEffect(() => {
    onRunningProgram.current?.(runningProgram);
  }, [runningProgram]);

  useEffect(() => {
    return () => {
      if (resizeTimer.current !== undefined) {
        clearTimeout(resizeTimer.current);
        resizeTimer.current = undefined;
      }
      pendingResize.current = undefined;
    };
  }, [result.terminalId]);

  useEffect(() => {
    let active = true;
    setInitialOutput("");
    outputSink.current?.replace("");
    replayText.current = "";
    replayOffset.current = replayTruncated ? undefined : 0;
    if (replayContentId === undefined) {
      setLoadedReplayKey(replayKey);
      return () => void (active = false);
    }
    setLoadedReplayKey(undefined);
    void props.client
      .operationContent(props.scope.threadId, result.operationId, replayContentId)
      .then((bytes) => {
        if (!active) return;
        const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
        replayText.current = text;
        replayOffset.current = replayTruncated ? undefined : text.length;
        setInitialOutput(text);
        setLoadedReplayKey(replayKey);
      })
      .catch(() => {
        if (active) {
          setFailure("Terminal replay is unavailable. Restart from an explicit command.");
          setLoadedReplayKey(replayKey);
        }
      });
    return () => void (active = false);
  }, [
    props.client,
    props.scope.threadId,
    replayContentId,
    replayKey,
    replayTruncated,
    result.operationId,
  ]);

  useEffect(() => {
    if (!replayReady || result.state !== "running") return;
    const controller = new AbortController();
    let cursor = 0;
    const watchTerminal = props.client.watchTerminal?.bind(props.client);
    /**
     * Output as the shell prints it, from the host's live stream. It resumes a
     * dropped stream from the offset of the last frame, so nothing is skipped
     * or shown twice. Returns "settled" when the shell ended and "unavailable"
     * when the host will not stream, which sends the pane to the journal.
     */
    const followLive = async (
      watch: NonNullable<typeof watchTerminal>,
    ): Promise<"settled" | "unavailable"> => {
      let offset = replayOffset.current;
      let reconnecting = false;
      let barren = 0;
      while (!controller.signal.aborted) {
        let received = 0;
        try {
          for await (const frame of watch(
            {
              threadId: props.scope.threadId,
              checkoutId: props.scope.checkoutId,
              terminalId: result.terminalId,
              operationId: result.operationId,
              ...(offset === undefined ? {} : { afterCharacters: offset }),
              replayLines: scrollbackLines.current,
            },
            controller.signal,
          )) {
            if (controller.signal.aborted || latestTerminalId.current !== result.terminalId)
              return "settled";
            received += 1;
            const continues =
              offset !== undefined && frame.characters === offset + frame.text.length;
            offset = frame.characters;
            // A running frame without a name means the shell is at its prompt.
            setRunningProgram(frame.state === "running" ? frame.runningProgram : undefined);
            const opens = openingOf.current === String(result.terminalId);
            if (opens) {
              openingOf.current = undefined;
              props.onOpeningDrawn?.();
            }
            // A program-name update carries no bytes. The first frame of
            // each connection, even an empty one, still separates live runs.
            const metadataOnly =
              received > 1 && continues && frame.text === "" && frame.state === "running";
            if (frame.replace) outputSink.current?.replace(frame.text, opens);
            else if (!metadataOnly) {
              // Attach, reconnect and the later pieces of a replacement can
              // all append history. Only the observing host can tell them apart.
              const live = continues && frame.live === true && frame.state === "running";
              outputSink.current?.append(frame.text, live ? "live" : "history");
            }
            if (reconnecting) {
              reconnecting = false;
              setFailure(undefined);
            }
            if (frame.state !== "running") {
              setResult((current) =>
                frame.state === "exited"
                  ? { ...current, state: "exited", exitCode: frame.exitCode ?? null }
                  : { ...current, state: frame.state },
              );
              return "settled";
            }
          }
        } catch (error) {
          if (controller.signal.aborted) return "settled";
          // A refusal asked again is the same refusal; the journal still holds
          // the output, so that is where the pane goes.
          if (
            received === 0 &&
            error instanceof CheckoutThreadClientFailure &&
            error.category !== "disconnected"
          ) {
            return "unavailable";
          }
        }
        barren = received === 0 ? barren + 1 : 0;
        if (barren >= 3) return "unavailable";
        if (!controller.signal.aborted && received === 0) {
          reconnecting = true;
          setFailure("Live terminal output is temporarily unavailable. Reconnecting…");
        }
        await waitForReconnect(controller.signal, received === 0 ? 500 * barren : 50);
      }
      return "settled";
    };
    void (async () => {
      if (watchTerminal !== undefined) {
        if ((await followLive(watchTerminal)) === "settled") return;
        if (controller.signal.aborted) return;
        // The journal carries no program name, so a name the stream gave
        // last would stand, and ask before every stop, long after it ended.
        setRunningProgram(undefined);
        // Whatever the stream delivered is rebuilt from the journal's own
        // record, so the two paths never both contribute the same bytes.
        outputSink.current?.replace(replayText.current);
        setFailure(undefined);
      }
      let idleDelayMs = 150;
      while (!controller.signal.aborted) {
        let received = 0;
        try {
          for await (const frame of props.client.subscribeOperation(
            props.scope.threadId,
            result.operationId,
            cursor,
            controller.signal,
          )) {
            if (
              frame.event.kind === "terminal-output" &&
              frame.event.terminalId === result.terminalId
            ) {
              const terminalOutput = frame.event;
              let text = frame.displayText;
              if (text === undefined) {
                const bytes = await props.client.operationContent(
                  props.scope.threadId,
                  result.operationId,
                  terminalOutput.content.contentId,
                );
                if (controller.signal.aborted) return;
                text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
              }
              if (terminalOutput.replace) outputSink.current?.replace(text);
              else outputSink.current?.append(text, "history");
              setFailure(undefined);
            }
            if (
              frame.event.kind === "terminal-state-changed" &&
              frame.event.terminalId === result.terminalId
            ) {
              const terminalEvent = frame.event;
              setResult((current) =>
                terminalEvent.state === "exited"
                  ? {
                      ...current,
                      state: "exited",
                      exitCode: terminalEvent.exitCode ?? null,
                    }
                  : { ...current, state: terminalEvent.state },
              );
              if (terminalEvent.state !== "running") controller.abort();
            }
            cursor = Number(frame.cursor);
            received += 1;
          }
        } catch {
          if (!controller.signal.aborted) {
            setFailure("Live terminal output is temporarily unavailable. Reconnecting…");
          }
        }
        if (!controller.signal.aborted && received === 0) {
          const wake = new AbortController();
          wakeReplay.current = () => wake.abort();
          await waitForTerminalReplay(controller.signal, idleDelayMs, wake.signal);
          wakeReplay.current = undefined;
          // Keystrokes wake the wait; the echo they expect must not sit
          // behind an idle back-off that had grown to two seconds.
          idleDelayMs = wake.signal.aborted ? 150 : Math.min(idleDelayMs * 2, 2_000);
        } else if (received > 0) {
          idleDelayMs = 150;
        }
      }
    })();
    return () => controller.abort();
  }, [
    props.client,
    props.scope.checkoutId,
    props.scope.threadId,
    replayReady,
    result.operationId,
    result.state,
    result.terminalId,
  ]);

  const execute = async (
    terminalId: CodeTerminalId,
    kind: "write" | "resize",
    value: string | readonly [number, number],
  ) => {
    if (!interactive) return;
    try {
      const operationId = props.createOperationId();
      const base = {
        operationId,
        terminalId,
        ...props.scope,
      } as const;
      const command =
        kind === "write"
          ? ({ kind: "write-terminal", ...base, data: value as string } as const)
          : ({
              kind: "resize-terminal",
              ...base,
              columns: (value as readonly [number, number])[0],
              rows: (value as readonly [number, number])[1],
            } as const);
      const next = await props.client.executeOperation(command);
      if (kind === "write") wakeReplay.current?.();
      if (next.kind === "terminal-state" && kind === "write" && next.state !== "running") {
        setResult({ ...next, operationId: result.operationId });
      }
      if (next.kind === "operation-failed") setFailure(next.failure.message);
    } catch (error) {
      // A dropped keystroke is otherwise invisible except as missing
      // characters (observed `HEAD` -> `HED` on the Linux ADE host), and the
      // transport category tells whether it was disconnected vs unauthorized.
      setFailure(
        error instanceof CheckoutThreadClientFailure
          ? `Terminal input was not delivered: ${error.message}${kind === "write" ? " Retype the last keystroke." : ""}`
          : "Terminal command failed. Reconnect and retry.",
      );
    }
  };

  const enqueueOperation = (
    terminalId: CodeTerminalId,
    kind: "write" | "resize",
    value: string | readonly [number, number],
  ) => {
    if (kind === "write") queuedWrites.current += 1;
    const run = async () => {
      try {
        await execute(terminalId, kind, value);
      } finally {
        if (kind === "write") {
          queuedWrites.current -= 1;
          const buffered = pendingWrite.current;
          if (queuedWrites.current === 0 && buffered !== undefined && buffered.data !== "") {
            pendingWrite.current = undefined;
            enqueueOperation(buffered.terminalId, "write", buffered.data);
          }
        }
      }
    };
    operationQueue.current = operationQueue.current.then(run, run);
  };

  const flushPendingWrite = () => {
    const buffered = pendingWrite.current;
    if (buffered === undefined || buffered.data === "") return;
    pendingWrite.current = undefined;
    enqueueOperation(buffered.terminalId, "write", buffered.data);
  };

  const scheduleCoalesceFlush = () => {
    if (coalesceScheduled.current || queuedWrites.current > 0) return;
    coalesceScheduled.current = true;
    queueMicrotask(() => {
      coalesceScheduled.current = false;
      if (queuedWrites.current > 0) return;
      flushPendingWrite();
    });
  };

  const enqueueWrite = (data: string) => {
    if (data === "") return;
    const terminalId = latestTerminalId.current;
    if (isCoalescableTerminalWrite(data)) {
      const buffered = pendingWrite.current;
      if (buffered !== undefined && String(buffered.terminalId) !== String(terminalId)) {
        flushPendingWrite();
      }
      pendingWrite.current = {
        terminalId,
        data:
          buffered !== undefined && String(buffered.terminalId) === String(terminalId)
            ? buffered.data + data
            : data,
      };
      scheduleCoalesceFlush();
      return;
    }
    flushPendingWrite();
    enqueueOperation(terminalId, "write", data);
  };

  const enqueueResize = (columns: number, rows: number) => {
    const terminalId = latestTerminalId.current;
    const key = `${String(terminalId)}:${String(columns)}x${String(rows)}`;
    if (lastResized.current === key) {
      if (resizeTimer.current !== undefined) {
        clearTimeout(resizeTimer.current);
        resizeTimer.current = undefined;
      }
      pendingResize.current = undefined;
      return;
    }
    pendingResize.current = { terminalId, columns, rows };
    if (resizeTimer.current !== undefined) clearTimeout(resizeTimer.current);
    resizeTimer.current = setTimeout(() => {
      resizeTimer.current = undefined;
      const next = pendingResize.current;
      pendingResize.current = undefined;
      if (next === undefined) return;
      const nextKey = `${String(next.terminalId)}:${String(next.columns)}x${String(next.rows)}`;
      if (lastResized.current === nextKey) return;
      lastResized.current = nextKey;
      flushPendingWrite();
      enqueueOperation(next.terminalId, "resize", [next.columns, next.rows]);
    }, 80);
  };

  // The split goes with its shell, and so does the program its tab named.
  const closeSplit = () => {
    onRunningProgram.current?.(undefined);
    props.onCloseSplit?.();
  };

  const control = async (action: "restart" | "stop" | "close") => {
    const restart = props.restart;
    if (props.executionPolicy === "plan" || (action === "restart" && restart === undefined)) return;
    // An ended shell has nothing left to stop; its split just goes.
    if (action === "close" && result.state !== "running") {
      closeSplit();
      return;
    }
    try {
      const operationId = props.createOperationId();
      const command =
        action !== "restart" || restart === undefined
          ? ({
              kind: "stop-terminal",
              operationId,
              terminalId: result.terminalId,
              ...props.scope,
            } as const)
          : ({
              kind: "start-terminal",
              operationId,
              terminalId: restart.createTerminalId(),
              columns: restart.columns,
              rows: restart.rows,
              credentialRefs: restart.credentialRefs,
              ...(restart.program === undefined ? {} : { program: restart.program }),
              ...props.scope,
            } as const);
      // The person at the window restarting their own terminal is the
      // approval; the host authorizes it as a user-initiated operation.
      setFailure(undefined);
      setBrowserRefusal(undefined);
      const next = await props.client.executeOperation(command);
      // A split closes only once its shell is gone, or the host no longer has
      // it, so no shell runs on with nothing on screen to reach it.
      if (
        action === "close" &&
        (next.kind === "terminal-state" ||
          (next.kind === "operation-failed" && next.failure.message === "Terminal is unavailable."))
      ) {
        closeSplit();
        return;
      }
      if (next.kind === "terminal-state" && command.kind === "start-terminal") startedHere(next);
      else if (next.kind === "terminal-state") setResult(next);
      if (next.kind === "operation-failed") setFailure(next.failure.message);
    } catch {
      setFailure(
        action === "close"
          ? "Terminal close failed. Reconnect and retry."
          : `Terminal ${action} failed. Reconnect and retry.`,
      );
    }
  };

  // A program at work in the shell is what a stop would cut off, so the
  // person is asked first; a shell at its prompt has nothing to lose.
  const askThenControl = (action: "stop" | "restart" | "close") => {
    if (
      runningProgram !== undefined &&
      result.state === "running" &&
      preferences.confirmStopWhileBusy
    ) {
      setConfirmingBusy({ action, program: runningProgram });
      return;
    }
    void control(action);
  };

  // The terminal's own chords: a split's close takes the split away, and the
  // tab's own shell's close takes its tab as the tab's close would. Where
  // there is no tab to close (a pinned card) the chord does nothing: the
  // thread's own shell keeps running when the place that shows it goes.
  /** Carries out a pane chord, and says whether there was anything to do. */
  const runCommand = (command: TerminalPaneCommand): boolean => {
    switch (command) {
      case "terminal-new":
        if (props.onOpenAnotherTerminal === undefined) return false;
        props.onOpenAnotherTerminal();
        return true;
      case "terminal-split-right":
      case "terminal-split-down":
        if (props.executionPolicy === "plan" || props.onSplit === undefined) return false;
        props.onSplit(command === "terminal-split-right" ? "right" : "down");
        return true;
      case "terminal-close":
        if (props.onCloseSplit !== undefined) {
          // Plan stops no shell, so a split stays and the chord goes on.
          if (props.executionPolicy === "plan") return false;
          askThenControl("close");
          return true;
        }
        if (props.onCloseTab === undefined) return false;
        props.onCloseTab();
        return true;
      default:
        command satisfies never;
        return false;
    }
  };

  const restartInFolder = async (folder: string) => {
    const restart = props.restart;
    if (restart === undefined || props.executionPolicy === "plan") return;
    setFailure(undefined);
    setNotice(undefined);
    try {
      // A running shell cannot change its starting folder, so the pick comes
      // with a fresh shell; the person chose the folder to get it.
      if (result.state === "running") {
        const stopped = await props.client.executeOperation({
          kind: "stop-terminal",
          operationId: props.createOperationId(),
          terminalId: result.terminalId,
          ...props.scope,
        });
        if (stopped.kind === "operation-failed") {
          setFailure(stopped.failure.message);
          return;
        }
      }
      const next = await props.client.executeOperation({
        kind: "start-terminal",
        operationId: props.createOperationId(),
        terminalId: restart.createTerminalId(),
        columns: restart.columns,
        rows: restart.rows,
        credentialRefs: restart.credentialRefs,
        folder,
        ...props.scope,
      });
      if (next.kind === "terminal-state") startedHere(next);
      else if (next.kind === "operation-failed") setFailure(next.failure.message);
    } catch {
      setFailure("Octant could not restart the terminal in that folder. Reconnect and retry.");
    }
  };

  const switchBrowserOn = async () => {
    const restart = props.restart;
    if (restart === undefined || props.executionPolicy === "plan") return;
    setBrowserPending(true);
    setBrowserRefusal(undefined);
    setFailure(undefined);
    setNotice(undefined);
    try {
      // A running shell cannot be handed the grant's variables, so the grant
      // comes with a fresh shell. The person agreed to the restart first.
      if (result.state === "running") {
        const stopped = await props.client.executeOperation({
          kind: "stop-terminal",
          operationId: props.createOperationId(),
          terminalId: result.terminalId,
          ...props.scope,
        });
        if (stopped.kind === "operation-failed") {
          setFailure(stopped.failure.message);
          return;
        }
      }
      const next = await props.client.executeOperation({
        kind: "start-terminal",
        operationId: props.createOperationId(),
        terminalId: restart.createTerminalId(),
        columns: restart.columns,
        rows: restart.rows,
        credentialRefs: restart.credentialRefs,
        browserGrant: "on",
        ...props.scope,
      });
      if (next.kind === "terminal-state") {
        startedHere(next);
        const refusal = browserGrantRefusal(next.browserGrant);
        if (refusal !== undefined) setBrowserRefusal(refusal);
      } else if (next.kind === "operation-failed") {
        setFailure(next.failure.message);
      }
    } catch {
      setFailure("Octant could not restart the terminal with the Browser. Reconnect and retry.");
    } finally {
      setBrowserPending(false);
      setConfirmingBrowser(false);
    }
  };

  const switchBrowserOff = async () => {
    setBrowserPending(true);
    setBrowserRefusal(undefined);
    setFailure(undefined);
    try {
      const next = await props.client.executeOperation({
        kind: "revoke-terminal-browser-grant",
        operationId: props.createOperationId(),
        terminalId: result.terminalId,
        ...props.scope,
      });
      if (next.kind === "operation-failed") {
        setFailure(next.failure.message);
        return;
      }
      if (next.kind !== "terminal-state") return;
      const grant = next.browserGrant;
      if (grant?.status === "refused" && grant.reason !== "no-live-grant") {
        setBrowserRefusal(REFUSALS[grant.reason]);
        return;
      }
      // Only the grant changes: the shell keeps running, and its output stays
      // on the operation that started it.
      setResult(withoutBrowserGrant);
      setNotice(
        "Browser off for this terminal. A CLI that used it stops at its next Browser call; to use it again, switch it back on and start the CLI again.",
      );
    } catch {
      setFailure("Octant could not switch the Browser off. Reconnect and retry.");
    } finally {
      setBrowserPending(false);
    }
  };

  const addSelectionToThread = () => {
    const selected = readSelection.current?.() ?? "";
    if (selected.trim() === "") {
      setNotice("Select terminal output first, then add it to the thread.");
      return;
    }
    setNotice(undefined);
    props.onAddSelectionToThread?.(selected);
  };

  const copySelection = async () => {
    const selected = readSelection.current?.() ?? "";
    if (selected === "") {
      setNotice("Select terminal output first to copy.");
      return;
    }
    try {
      await navigator.clipboard.writeText(selected);
      setNotice("Copied selection.");
    } catch {
      setFailure("Could not copy selection to clipboard.");
    }
  };

  const pasteClipboard = async () => {
    if (!interactive) return;
    try {
      const text = await navigator.clipboard.readText();
      if (text !== "") outputSink.current?.paste(text);
    } catch {
      setFailure("Could not read clipboard for paste.");
    }
  };

  const clearOutput = () => {
    outputSink.current?.clear();
    setNotice(undefined);
  };

  // What the menu offers, one kind of action to a group.
  const actionGroups: ReadonlyArray<ReadonlyArray<OctantMenuItem>> = [
    [
      { value: "copy", label: "Copy", icon: <Copy aria-hidden="true" size={16} /> },
      ...(interactive
        ? [
            {
              value: "paste",
              label: "Paste",
              icon: <ClipboardPaste aria-hidden="true" size={16} />,
            },
          ]
        : []),
      { value: "clear", label: "Clear", icon: <Ban aria-hidden="true" size={16} /> },
    ],
    [
      ...(props.onAddSelectionToThread === undefined
        ? []
        : [
            {
              value: "add-selection",
              label: "Add selection to thread",
              icon: <MessageSquarePlus aria-hidden="true" size={16} />,
            },
          ]),
      ...(props.onPinTerminal === undefined
        ? []
        : [{ value: "pin", label: "Pin to Zen desk", icon: <Pin aria-hidden="true" size={16} /> }]),
    ],
    [
      ...(props.onOpenAnotherTerminal === undefined
        ? []
        : [{ value: "new", label: "New terminal", icon: <Plus aria-hidden="true" size={16} /> }]),
      ...(props.onSplit === undefined || props.executionPolicy === "plan"
        ? []
        : [
            {
              value: "split-right",
              label: "Split right",
              icon: <ColumnsTwo aria-hidden="true" size={16} />,
            },
            {
              value: "split-down",
              label: "Split down",
              icon: <Rows2 aria-hidden="true" size={16} />,
            },
          ]),
      ...(props.onCloseSplit === undefined || props.executionPolicy === "plan"
        ? []
        : [
            {
              value: "close-split",
              label: "Close split",
              icon: <X aria-hidden="true" size={16} />,
            },
          ]),
      ...(props.onOpenProviderTerminal === undefined || props.executionPolicy === "plan"
        ? []
        : [
            {
              value: "provider",
              label: `Open ${props.onOpenProviderTerminal.name} terminal`,
              icon: <TerminalIcon aria-hidden="true" size={16} />,
            },
          ]),
    ],
    [
      ...(canOfferBrowser
        ? [
            {
              value: "browser-on",
              label: "Let this terminal use the Browser…",
              icon: <Globe aria-hidden="true" size={16} />,
            },
          ]
        : []),
      ...(browserOn
        ? [
            {
              value: "browser-off",
              label: "Switch the Browser off",
              icon: <Globe aria-hidden="true" size={16} />,
            },
          ]
        : []),
    ],
    // Ending the shell stands apart from everything that works in it.
    [
      ...(props.executionPolicy === "plan"
        ? []
        : result.state === "running"
          ? [
              {
                value: "stop",
                label: "Stop terminal",
                icon: <Stop aria-hidden="true" size={16} />,
                destructive: true,
              },
            ]
          : props.restart === undefined
            ? []
            : [
                {
                  value: "restart",
                  label: "Restart terminal",
                  icon: <RotateCw aria-hidden="true" size={16} />,
                },
              ]),
      ...(props.executionPolicy === "plan"
        ? []
        : (props.restart?.folders ?? []).map((folder) => ({
            value: `folder:${folder}`,
            label: `Restart in ${folder.slice(folder.lastIndexOf("/") + 1)}`,
            icon: <Folder aria-hidden="true" size={16} />,
          }))),
    ],
  ];
  const actions = actionGroups
    .filter((group) => group.length > 0)
    .flatMap((group, groupIndex) =>
      group.map((action, index) =>
        groupIndex > 0 && index === 0 ? { ...action, startsGroup: true } : action,
      ),
    );
  const selectAction = (value: string) => {
    if (value === "copy") void copySelection();
    else if (value === "paste") void pasteClipboard();
    else if (value === "clear") clearOutput();
    else if (value === "add-selection") addSelectionToThread();
    else if (value === "pin") props.onPinTerminal?.();
    else if (value === "new") props.onOpenAnotherTerminal?.();
    else if (value === "split-right") runCommand("terminal-split-right");
    else if (value === "split-down") runCommand("terminal-split-down");
    else if (value === "close-split") runCommand("terminal-close");
    else if (value === "provider") props.onOpenProviderTerminal?.open();
    else if (value === "browser-on") setConfirmingBrowser(true);
    else if (value === "browser-off") void switchBrowserOff();
    else if (value === "stop" || value === "restart") askThenControl(value);
    else if (value.startsWith("folder:")) setConfirmingFolder(value.slice("folder:".length));
  };

  // The actions menu stands in the bar or the single row where one hosts it,
  // clear of the output; it floats over the output only where nothing does.
  const hosted = useDockBarControls(
    actions.length === 0
      ? []
      : [
          {
            kind: "menu",
            id: "actions",
            label: "More terminal actions",
            icon: Ellipsis,
            items: actions.map(({ value, ...action }) => ({ id: value, ...action })),
            onSelect: selectAction,
            alsoInContextMenu: true,
          },
        ],
  );

  const pane = (
    <section aria-label="Terminal pane" className="code-delivery-pane code-terminal-pane">
      {actions.length === 0 || hosted !== undefined ? null : (
        <div className="code-terminal-pane__actions-menu">
          <OctantMenu
            items={actions}
            onValueChange={selectAction}
            selectionMode="action"
            trigger={<Ellipsis aria-hidden="true" size={16} />}
            triggerClassName="code-terminal-pane__actions-trigger"
            triggerLabel="More terminal actions"
            value={actions[0]?.value ?? ""}
          />
        </div>
      )}
      {result.state === "running" ? (
        <span className="sr-only" role="status">
          {runningProgram === undefined
            ? terminalState(result)
            : `${terminalState(result)}: ${runningProgram}`}
        </span>
      ) : (
        // Any ended shell (exited, failed, or interrupted) offers a direct
        // one-click restart under the thread's current posture, with a fresh
        // terminal id and no Browser grant.
        <OctantAlert
          action={
            props.restart !== undefined && props.executionPolicy !== "plan" ? (
              <OctantButton
                onClick={() => void control("restart")}
                size="sm"
                type="button"
                variant="secondary"
              >
                Restart terminal
              </OctantButton>
            ) : undefined
          }
          layout="row"
        >
          {terminalState(result)}
        </OctantAlert>
      )}
      {props.providerProgramName === undefined ? null : (
        <OctantAlert layout="row" className="code-terminal-pane__provider" tone="neutral">
          {props.providerProgramName} runs here on its own, with its own approvals. What you do in
          it stays outside this thread's record and usage.
        </OctantAlert>
      )}
      {result.transcript?.truncated === true ? (
        <OctantAlert layout="row" className="code-delivery-pane__warning" tone="warning">
          Terminal output is truncated. Earlier output is no longer available.
        </OctantAlert>
      ) : null}
      {browserOn ? (
        <OctantAlert
          layout="row"
          action={
            <OctantButton
              disabled={browserPending}
              onClick={() => void switchBrowserOff()}
              size="sm"
              type="button"
              variant="secondary"
            >
              Switch off
            </OctantButton>
          }
          className="code-terminal-pane__browser"
          title="Browser on"
        >
          A CLI started here with octant mcp can use this thread's Browser. If this window changes
          Project, start the CLI again.
        </OctantAlert>
      ) : null}
      {browserRefusal === undefined ? null : (
        <OctantAlert layout="row" className="code-terminal-pane__browser" tone="warning">
          {browserRefusal}
        </OctantAlert>
      )}
      {failure === undefined ? null : (
        <OctantAlert layout="row" tone="warning">
          {failure}
        </OctantAlert>
      )}
      {notice === undefined ? null : <OctantAlert layout="row">{notice}</OctantAlert>}
      {props.executionPolicy === "plan" ? (
        <OctantAlert
          {...(props.onOpenModeMenu === undefined
            ? {}
            : {
                action: (
                  <OctantButton
                    onClick={props.onOpenModeMenu}
                    size="sm"
                    type="button"
                    variant="secondary"
                  >
                    Change access
                  </OctantButton>
                ),
              })}
          layout="row"
          tone="neutral"
        >
          Plan access keeps terminal replay read-only.
        </OctantAlert>
      ) : null}
      {replayReady ? (
        <TerminalLinkActionsContext value={linkActions}>
          <XtermTerminalAdapter
            ariaLabel="Repository terminal"
            startingDirectory={
              startedIn ?? (props.startsIn === "." ? "the thread's folder" : startsIn)
            }
            interactive={interactive}
            {...(props.loadRuntime === undefined ? {} : { loadRuntime: props.loadRuntime })}
            onCommand={runCommand}
            onData={(data) => enqueueWrite(data)}
            onOutputSink={(sink) => {
              outputSink.current = sink;
            }}
            onResize={(columns, rows) => enqueueResize(columns, rows)}
            onSelectionReader={(read) => {
              readSelection.current = read;
            }}
            output={initialOutput}
            shellKey={String(result.terminalId)}
          />
        </TerminalLinkActionsContext>
      ) : (
        <OctantEmpty state="loading" title="Loading terminal" />
      )}
    </section>
  );
  return (
    <>
      <OctantContextMenu
        items={actions}
        onValueChange={selectAction}
        triggerClassName="code-terminal-pane__context-menu"
      >
        {pane}
      </OctantContextMenu>
      <OctantDialogPresence>
        {confirmingFolder === undefined ? null : (
          <OctantConfirmDialog
            title="Restart terminal in another folder?"
            confirmLabel="Stop and restart here"
            onCancel={() => setConfirmingFolder(undefined)}
            onConfirm={() => {
              const folder = confirmingFolder;
              setConfirmingFolder(undefined);
              void restartInFolder(folder);
            }}
            details={
              <>
                <p>
                  Destination: <code>{confirmingFolder}</code>
                </p>
                {props.onOpenAnotherTerminal === undefined ? null : (
                  <OctantButton
                    type="button"
                    onClick={() => {
                      setConfirmingFolder(undefined);
                      props.onOpenAnotherTerminal?.();
                    }}
                  >
                    Open another terminal instead
                  </OctantButton>
                )}
              </>
            }
          >
            {runningProgram === undefined
              ? "Restarting stops this shell and any command running in it."
              : `Restarting stops this shell and ${runningProgram}, which is running in it.`}{" "}
            Its current process state does not transfer. The thread's working folder does not
            change.
          </OctantConfirmDialog>
        )}
      </OctantDialogPresence>
      <OctantDialogPresence>
        {confirmingBusy === undefined ? null : (
          <BusyTerminalDialog
            action={confirmingBusy.action}
            onCancel={() => setConfirmingBusy(undefined)}
            onConfirm={() => {
              const { action } = confirmingBusy;
              setConfirmingBusy(undefined);
              void control(action);
            }}
            program={confirmingBusy.program}
          />
        )}
      </OctantDialogPresence>
      <OctantDialogPresence>
        {confirmingBrowser ? (
          <OctantConfirmDialog
            confirmLabel="Restart with the Browser"
            details={
              <p>
                The CLI reaches it through the octant mcp command. The Octant app for macOS adds
                octant to this terminal's PATH; with a headless install, use the install's own.
              </p>
            }
            onCancel={() => setConfirmingBrowser(false)}
            onConfirm={() => void switchBrowserOn()}
            pending={browserPending}
            title="Let this terminal use the Browser?"
          >
            The terminal restarts, so anything running in it stops. A CLI you then start in it can
            use this thread's Browser, and the first visit to each new site asks you in the thread.
          </OctantConfirmDialog>
        ) : null}
      </OctantDialogPresence>
    </>
  );
}

function withoutBrowserGrant(result: TerminalResult): TerminalResult {
  const { browserGrant: _ended, ...rest } = result;
  return rest;
}

/** What the person reads when the host would not let this terminal use the Browser. */
function browserGrantRefusal(grant: TerminalBrowserGrantOutcome | undefined): string | undefined {
  if (grant === undefined || grant.status === "granted") return undefined;
  if (grant.status === "revoked") {
    return grant.reason === "terminal-not-started"
      ? "The terminal stopped before it could use the Browser. Restart it from its menu."
      : undefined;
  }
  return `${REFUSALS[grant.reason]} Restart the terminal from its menu to go on without it.`;
}

const REFUSALS: Readonly<Record<TerminalBrowserGrantRefusalReason, string>> = {
  "not-local-window":
    "Only the person at a window on this computer can let a terminal use the Browser.",
  [THREAD_PROTOCOL.checkoutRequired]:
    "Open the Browser from a terminal in a thread with a checkout.",
  "thread-not-active":
    "This thread is archived or settled, so its terminal cannot use the Browser.",
  "window-cannot-open-thread": "This window cannot open this thread's Project.",
  "browser-unavailable": "This thread has no Browser to lend.",
  "terminal-already-granted": "This terminal can already use the Browser.",
  "no-live-grant": "This terminal was not using the Browser.",
  "grant-unavailable": "Octant could not set up the Browser for this terminal.",
};

async function waitForTerminalReplay(
  signal: AbortSignal,
  delayMs: number,
  wake: AbortSignal,
): Promise<void> {
  if (signal.aborted || wake.aborted) return;
  await new Promise<void>((resolve) => {
    const done = () => {
      globalThis.clearTimeout(timeout);
      signal.removeEventListener("abort", done);
      wake.removeEventListener("abort", done);
      resolve();
    };
    const timeout = globalThis.setTimeout(done, delayMs);
    signal.addEventListener("abort", done, { once: true });
    wake.addEventListener("abort", done, { once: true });
  });
}

function terminalState(result: TerminalResult): string {
  switch (result.state) {
    case "running":
      return "Running";
    case "exited":
      return result.exitCode === null
        ? "Exited without a reported code"
        : `Exited with code ${result.exitCode}`;
    case "interrupted":
      return "Interrupted · explicit restart required";
    case "unavailable":
      return "Unavailable";
    case "failed":
      return "Failed";
  }
}

function terminalReplayKey(result: TerminalResult): string {
  return `${result.operationId}:${result.terminalId}:${result.transcript?.contentId ?? "empty"}`;
}

function isCoalescableTerminalWrite(data: string): boolean {
  // A paste, IME commit, or escape sequence arrives as one onData payload.
  // Only single printable keystrokes may share a write with their neighbors.
  if (data.length !== 1) return false;
  const code = data.charCodeAt(0);
  return code >= 0x20 && code !== 0x7f && (code < 0x80 || code > 0x9f);
}
