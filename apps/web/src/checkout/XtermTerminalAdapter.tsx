import "./terminal-output.css";
import {
  describeChord,
  isShadowedKeybinding,
  matchKeybinding,
  matchTerminalKeybinding,
  type OctantKeybindings,
  type OctantTerminalActionId,
} from "@octant/domain";
import { displayLabelText } from "@octant/domain/display-masking-policy";
import { useContext, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { TerminalColorProjection } from "@octant/theme/terminal-colors";
import type { TerminalTypographyProjection } from "@octant/theme/typography";
import { useKeybindings } from "../keybindings/useKeybindings";
import { moveFocusOut } from "../lib/moveFocusOut";
import { isApplePlatform } from "../platform";
import { terminalCycleFor, type TerminalCycle } from "../shell/terminalCycle";
import {
  TERMINAL_SURFACE_ATTRIBUTE,
  TerminalShellContext,
  TerminalSlotContext,
} from "../shell/terminalSlot";
import { useSideGlass } from "../theme/sideGlass";
import { useTerminalColorProjection } from "../theme/ThemeSettingsProvider";
import { useTypographyProjection } from "../theme/TypographyProvider";
import { OctantAlert } from "../ui/base/OctantAlert";
import { TranscriptFindBar } from "../transcript/TranscriptFindBar";
import { useTerminalPreferences } from "./terminalPreferences";
import { TerminalDisplayMaskContext, type TerminalDisplayMask } from "./terminalDisplayMask";
import { MarkdownLinkActionsContext } from "../markdown/markdownLinkActions";
import { openExternalUrl } from "../shell/openExternalUrl";
import { NO_FILE_VIEW_NOTICE, TerminalLinkActionsContext } from "./terminalLinkActions";
import type { TerminalLinkTarget } from "./terminalLinks";
import { TerminalSplitContext, type TerminalSplitPlace } from "./terminalSplits";

/** The terminal commands the pane around a terminal carries out. */
export type TerminalPaneCommand =
  | "terminal-new"
  | "terminal-close"
  | "terminal-split-right"
  | "terminal-split-down";

function isPaneCommand(action: OctantTerminalActionId): action is TerminalPaneCommand {
  return (
    action === "terminal-new" ||
    action === "terminal-close" ||
    action === "terminal-split-right" ||
    action === "terminal-split-down"
  );
}

type TerminalOutputSource = "live" | "history";

export interface TerminalOutputSink {
  readonly append: (chunk: string, source: TerminalOutputSource) => void;
  /** Clears visible scrollback/output while keeping active terminal modes intact. */
  readonly clear: () => void;
  /** Pastes clipboard text through the terminal engine so bracketed-paste modes apply. */
  readonly paste: (text: string) => void;
  /**
   * Replaces the output. `opening` marks the opening of a shell this view just
   * started: the shell may still wait on the questions in it, so they are
   * answered. Every other replacement is a replay, whose questions were
   * answered when they were asked.
   */
  readonly replace: (output: string, opening?: boolean) => void;
}

/** Where a find stands: the current match (zero-based, -1 for none) and how many there are. */
export interface TerminalFindResults {
  readonly index: number;
  readonly count: number;
}

export interface XtermAdapterSession {
  readonly appendOutput?: (chunk: string, source?: TerminalOutputSource) => void;
  readonly clear?: () => void;
  readonly dispose: () => void;
  /** Clears a find's marks once the find bar closes. */
  readonly endFind?: () => void;
  /**
   * Finds text in the output and scrollback. `same` re-runs the query as it
   * is typed, staying on the current match while it still matches.
   */
  readonly find?: (query: string, direction: "next" | "previous" | "same") => void;
  readonly focus: () => void;
  readonly paste?: (text: string) => void;
  /** The text the user has selected in the terminal, empty when none is. */
  readonly readSelection?: () => string;
  readonly replaceOutput?: (output: string, opening?: boolean) => void;
  readonly setDisplayMask?: (scope: TerminalDisplayMask | undefined) => void;
  readonly setInteractive: (interactive: boolean) => void;
  readonly setOutput: (output: string) => void;
  /** How many lines of output the terminal keeps above the screen. */
  readonly setScrollback?: (lines: number) => void;
  readonly setTypography?: (typography: TerminalTypographyProjection) => void;
  /** Repaints in the app's current theme while the session stays mounted. */
  readonly setColors?: (colors: TerminalColorProjection) => void;
}

interface PendingWrite {
  readonly replace: boolean;
  readonly text: string;
  readonly opening?: boolean;
}

export interface XtermAdapterRuntime {
  readonly mount: (
    element: HTMLElement,
    options: {
      readonly colors?: TerminalColorProjection;
      /** The id of the element that tells a keyboard user how to leave. */
      readonly describedBy?: string;
      readonly displayMask?: TerminalDisplayMask | undefined;
      readonly interactive: boolean;
      /**
       * Offered every key event before the terminal engine sees it. `true`
       * claims the event: the engine then sends nothing to the shell for it.
       */
      readonly interceptKey?: (event: KeyboardEvent) => boolean;
      readonly onData: (data: string) => void;
      /** Told where a find stands each time its matches change. */
      readonly onFindResults?: (results: TerminalFindResults) => void;
      /** A link in the output was clicked; `modified` is Mod+click. */
      readonly onLink?: (target: TerminalLinkTarget, modified: boolean) => void;
      /**
       * Read at each OSC 8 link: the network name a `file:` link to the
       * terminal's own computer carries, or undefined where no `file:` link
       * names a file this terminal can open.
       */
      readonly fileLinkHost?: () => string | undefined;
      /**
       * The shell this view shows, so that of several views of one shell in
       * a window only one answers a program's queries.
       */
      readonly shellKey?: () => string | undefined;
      readonly onResize: (columns: number, rows: number) => void;
      readonly output: string;
      /** `output` is the opening of a shell this view just started (`TerminalOutputSink.replace`). */
      readonly outputIsOpening?: boolean;
      /** Lines kept above the screen; the default applies when absent. */
      readonly scrollback?: number;
      readonly typography?: TerminalTypographyProjection;
    },
  ) => XtermAdapterSession;
}

export interface XtermTerminalAdapterProps {
  readonly ariaLabel: string;
  /** The host supplies a launch folder, not subsequent changes made by the shell. */
  readonly startingDirectory?: string | undefined;
  readonly interactive: boolean;
  readonly loadRuntime?: () => Promise<XtermAdapterRuntime>;
  readonly onData: (data: string) => void;
  readonly onOutputSink?: (sink: TerminalOutputSink | undefined) => void;
  readonly onResize: (columns: number, rows: number) => void;
  /**
   * Runs New terminal, Close and the splits from their chords, and says
   * whether it did. A chord the pane could not act on (Close with nothing to
   * close, a split in Plan) goes where it went before: to the shell, or to
   * the window's own command on the same keys.
   */
  readonly onCommand?: (command: TerminalPaneCommand) => boolean;
  /**
   * Hands the caller a way to read the terminal's current selection, and
   * `undefined` once the session is gone. The selection lives in the terminal
   * engine, so nothing above this adapter can observe it without being given a
   * reader.
   */
  readonly onSelectionReader?: (read: (() => string) | undefined) => void;
  readonly output: string;
  /** `output` is the opening of a shell this view just started (`TerminalOutputSink.replace`). */
  readonly outputIsOpening?: boolean;
  /**
   * The shell this view shows. Of several views of one shell in a window,
   * only the one last focused answers what a program asks the terminal.
   */
  readonly shellKey?: string;
  readonly typography?: TerminalTypographyProjection;
}

export function XtermTerminalAdapter(props: XtermTerminalAdapterProps) {
  const displayMask = useContext(TerminalDisplayMaskContext);
  const latestDisplayMask = useRef(displayMask);
  const startingDirectory =
    props.startingDirectory === undefined
      ? undefined
      : displayLabelText(props.startingDirectory, displayMask);
  const contextualTypography = useTypographyProjection("terminal");
  const typography = props.typography ?? contextualTypography;
  const colors = useTerminalColorProjection();
  // The engine reads the pane's tone from the document, which changes with it.
  const paneGround = useSideGlass()?.ground;
  const [runtimeUnavailable, setRuntimeUnavailable] = useState(false);
  const [retryCount, setRetryCount] = useState(0);
  const element = useRef<HTMLDivElement>(null);
  const hintId = useId();
  const [focused, setFocused] = useState(false);
  const shell = useContext(TerminalShellContext);
  const slot = useContext(TerminalSlotContext);
  const pathActions = useContext(TerminalLinkActionsContext);
  const urlActions = useContext(MarkdownLinkActionsContext);
  const latestLinkActions = useRef({ pathActions, urlActions });
  latestLinkActions.current = { pathActions, urlActions };
  const [linkNotice, setLinkNotice] = useState<string>();
  const split = useContext(TerminalSplitContext);
  const latestSplit = useRef(split);
  latestSplit.current = split;
  const latestCycle = useRef<{ readonly cycle: TerminalCycle; readonly slot: string }>(undefined);
  // Counts sessions, so each new one says how to take the caret.
  const [sessionNumber, setSessionNumber] = useState(0);
  const { keybindings } = useKeybindings();
  const [preferences] = useTerminalPreferences();
  const latestScrollback = useRef(preferences.scrollbackLines);
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [findResults, setFindResults] = useState<TerminalFindResults>({ index: -1, count: 0 });
  const findInput = useRef<HTMLInputElement>(null);
  const latestKeybindings = useRef(keybindings);
  const latestProps = useRef(props);
  const paneChordClaimed = useRef(false);
  // The pane chord pressed here and not yet let go.
  const paneChordHeld = useRef<string | undefined>(undefined);
  const latestTypography = useRef(typography);
  const latestColors = useRef(colors);
  const session = useRef<XtermAdapterSession | undefined>(undefined);
  const pendingWrites = useRef<Array<PendingWrite>>([]);
  const legacyOutput = useRef(props.output);
  const loader = props.loadRuntime ?? loadXtermRuntime;

  useLayoutEffect(() => {
    latestProps.current = props;
  }, [props]);

  // Repaint before the browser can show a previous, less restrictive view.
  // Keep the live session: streamed output may no longer be in props.output.
  useLayoutEffect(() => {
    latestDisplayMask.current = displayMask;
    session.current?.setDisplayMask?.(displayMask);
  }, [displayMask]);

  const deliverToSession = (
    target: XtermAdapterSession,
    write: PendingWrite,
    source: TerminalOutputSource = "history",
  ) => {
    if (write.replace) {
      if (target.replaceOutput !== undefined) {
        target.replaceOutput(write.text, write.opening === true);
        return;
      }
      legacyOutput.current = write.text;
      target.setOutput(write.text);
      return;
    }
    if (target.appendOutput !== undefined) {
      target.appendOutput(write.text, source);
      return;
    }
    if (write.text === "") return;
    legacyOutput.current = `${legacyOutput.current}${write.text}`;
    target.setOutput(legacyOutput.current);
  };

  useEffect(() => {
    const sink: TerminalOutputSink = {
      append: (chunk, source) => {
        const mounted = session.current;
        if (mounted === undefined) {
          // A view still loading could not have held the keyboard when this arrived.
          if (chunk !== "") pendingWrites.current.push({ replace: false, text: chunk });
          return;
        }
        deliverToSession(mounted, { replace: false, text: chunk }, source);
      },
      clear: () => {
        const mounted = session.current;
        if (mounted === undefined) {
          pendingWrites.current = [];
          return;
        }
        if (mounted.clear !== undefined) {
          mounted.clear();
          return;
        }
        deliverToSession(mounted, { replace: true, text: "" });
      },
      paste: (text) => {
        if (text === "" || !latestProps.current.interactive) return;
        const mounted = session.current;
        if (mounted === undefined) return;
        if (mounted.paste !== undefined) {
          mounted.paste(text);
          return;
        }
        latestProps.current.onData(text);
      },
      replace: (output, opening) => {
        const write = { replace: true, text: output, ...(opening === true ? { opening } : {}) };
        const mounted = session.current;
        if (mounted === undefined) {
          pendingWrites.current = [write];
          return;
        }
        deliverToSession(mounted, write);
      },
    };
    latestProps.current.onOutputSink?.(sink);
    return () => {
      pendingWrites.current = [];
      latestProps.current.onOutputSink?.(undefined);
    };
  }, []);

  useLayoutEffect(() => {
    latestTypography.current = typography;
  }, [typography]);

  useLayoutEffect(() => {
    latestColors.current = colors;
  }, [colors]);

  useLayoutEffect(() => {
    latestKeybindings.current = keybindings;
  }, [keybindings]);

  useLayoutEffect(() => {
    latestScrollback.current = preferences.scrollbackLines;
  }, [preferences.scrollbackLines]);

  // A shell in a split tab offers the tab its caret, for the cycle chords.
  useEffect(() => {
    if (sessionNumber === 0 || split === undefined) return;
    return split.register(() => session.current?.focus());
  }, [split, sessionNumber]);

  // Only a mounted terminal with a place among the thread's own takes part.
  useEffect(() => {
    if (sessionNumber === 0 || shell === undefined || slot === undefined) return;
    const cycle = terminalCycleFor(shell);
    latestCycle.current = { cycle, slot };
    const forget = cycle.register(slot, () => session.current?.focus(), props.interactive);
    return () => {
      latestCycle.current = undefined;
      forget();
    };
  }, [shell, slot, sessionNumber, props.interactive]);

  useEffect(() => {
    let disposed = false;
    setRuntimeUnavailable(false);
    void loader()
      .then((runtime) => {
        if (disposed || element.current === null) return;
        const mounted = runtime.mount(element.current, {
          colors: latestColors.current,
          describedBy: hintId,
          displayMask: latestDisplayMask.current,
          interactive: latestProps.current.interactive,
          interceptKey: (event) => {
            const action = matchTerminalKeybinding(
              latestKeybindings.current,
              event,
              isApplePlatform(),
            );
            if (action === undefined) {
              // The toggle is the window's while the terminal has focus:
              // claimed here so the shell, and a program in it, reads nothing
              // (on Windows and Linux Control+J, which nano, fzf, vim and less
              // bind; rebinding the toggle in Settings gives it back), and
              // left to reach the window's own listener, which runs it.
              return (
                matchKeybinding(latestKeybindings.current, event, isApplePlatform()) ===
                "terminal-toggle"
              );
            }
            // A terminal with no pane around it to split, open or close, or
            // a pane that cannot act on the chord now, leaves it where it
            // went before: to the shell, or to the window's own command on
            // the same keys. The press decides for its keyup and keypress.
            if (isPaneCommand(action)) {
              // Held down, the chord repeats: what it creates or closes
              // happens once, and its repeats are claimed with it, doing
              // nothing, so a held chord neither opens a row of splits nor
              // types into the shell. Repeats of a press another terminal
              // took, whose split or close moved focus here, are claimed too:
              // Control+Shift+D reaching the new shell would end it.
              if (event.type === "keydown" && event.repeat) {
                const claimed = paneChordHeld.current !== action || paneChordClaimed.current;
                if (claimed) event.preventDefault();
                return claimed;
              }
              if (event.type === "keydown") {
                paneChordHeld.current = action;
                paneChordClaimed.current = latestProps.current.onCommand?.(action) === true;
                if (paneChordClaimed.current) event.preventDefault();
              } else if (event.type === "keyup") {
                paneChordHeld.current = undefined;
              }
              return paneChordClaimed.current;
            }
            // Only the press moves focus; the matching keyup and keypress are
            // claimed too so the shell never sees half of the chord.
            if (event.type === "keydown" && element.current !== null) {
              event.preventDefault();
              runTerminalAction(action, {
                terminal: element.current,
                place: latestCycle.current,
                split: latestSplit.current,
                openFind: () => {
                  setFindOpen(true);
                  // Already open: the chord takes the caret back to the field.
                  findInput.current?.focus();
                  findInput.current?.select();
                },
              });
            }
            return true;
          },
          onData: (data) => latestProps.current.onData(data),
          fileLinkHost: () => latestLinkActions.current.pathActions?.fileLinkHost,
          shellKey: () => latestProps.current.shellKey,
          onFindResults: (results) => setFindResults(results),
          onLink: (target, modified) => {
            const actions = latestLinkActions.current;
            if (target.kind === "url") {
              setLinkNotice(undefined);
              // A link in output opens as a reply's link does: in the thread's
              // Browser where the pane has one; Mod+click, the default browser.
              const openInApp = modified ? undefined : actions.urlActions?.openInApp;
              if (openInApp !== undefined) openInApp(target.url);
              else if (actions.urlActions !== undefined)
                actions.urlActions.openExternal(target.url);
              else openExternalUrl(undefined, target.url);
              return;
            }
            if (actions.pathActions === undefined) {
              setLinkNotice(NO_FILE_VIEW_NOTICE);
              return;
            }
            void actions.pathActions
              .openPath(target.file, modified)
              .then((notice) => setLinkNotice(notice))
              .catch(() => setLinkNotice("The file could not be opened."));
          },
          onResize: (columns, rows) => latestProps.current.onResize(columns, rows),
          output: latestProps.current.output,
          ...(latestProps.current.outputIsOpening === true ? { outputIsOpening: true } : {}),
          scrollback: latestScrollback.current,
          typography: latestTypography.current,
        });
        if (disposed) {
          mounted.dispose();
          return;
        }
        session.current = mounted;
        setSessionNumber((current) => current + 1);
        legacyOutput.current = latestProps.current.output;
        const queued = pendingWrites.current;
        pendingWrites.current = [];
        for (const write of queued) {
          deliverToSession(mounted, write);
        }
        const read = mounted.readSelection;
        latestProps.current.onSelectionReader?.(read === undefined ? undefined : () => read());
      })
      .catch(() => {
        if (!disposed) setRuntimeUnavailable(true);
      });
    return () => {
      disposed = true;
      session.current?.dispose();
      session.current = undefined;
      // A disposed session has no caret to give, so its place is forgotten.
      setSessionNumber(0);
      latestProps.current.onSelectionReader?.(undefined);
    };
    // Callers passing a custom loadRuntime must keep its identity stable:
    // swapping loader disposes the xterm session and restarts from props.output.
  }, [loader, hintId, retryCount]);

  useEffect(() => {
    if (session.current === undefined) return;
    legacyOutput.current = props.output;
    session.current.setOutput(props.output);
  }, [props.output]);
  useLayoutEffect(() => session.current?.setInteractive(props.interactive), [props.interactive]);
  useEffect(() => session.current?.setTypography?.(typography), [typography]);
  useEffect(() => session.current?.setColors?.(colors), [colors, paneGround]);
  useEffect(
    () => session.current?.setScrollback?.(preferences.scrollbackLines),
    [preferences.scrollbackLines],
  );
  useEffect(() => {
    if (findOpen) findInput.current?.focus();
  }, [findOpen]);

  const closeFind = () => {
    setFindOpen(false);
    setFindQuery("");
    setFindResults({ index: -1, count: 0 });
    session.current?.endFind?.();
    session.current?.focus();
  };

  return (
    <>
      {findOpen ? (
        <TranscriptFindBar
          className="terminal-find"
          count={findResults.count}
          current={Math.max(findResults.index, 0)}
          label="Find in terminal"
          onClose={closeFind}
          onQueryChange={(query) => {
            setFindQuery(query);
            session.current?.find?.(query, "same");
          }}
          onStep={(direction) =>
            session.current?.find?.(findQuery, direction === 1 ? "next" : "previous")
          }
          query={findQuery}
          ref={findInput}
        />
      ) : null}
      <section
        aria-describedby={hintId}
        aria-label={displayLabelText(props.ariaLabel, displayMask)}
        className="terminal-output"
        data-read-only={!props.interactive}
        {...{ [TERMINAL_SURFACE_ATTRIBUTE]: "" }}
        onBlur={(event) => {
          if (
            event.relatedTarget instanceof Node &&
            element.current?.contains(event.relatedTarget)
          ) {
            return;
          }
          setFocused(false);
        }}
        onFocus={(event) => {
          // Shift+Tab from xterm's inner helper textarea lands on this outer
          // section; rebounding back into session.focus() creates a trap.
          if (
            event.target === event.currentTarget &&
            event.relatedTarget instanceof Node &&
            element.current?.contains(event.relatedTarget)
          ) {
            setFocused(false);
            moveFocusOut(event.currentTarget, "previous");
            return;
          }
          setFocused(true);
          if (event.target === event.currentTarget) session.current?.focus();
        }}
        ref={element}
        tabIndex={0}
      />
      <div className="terminal-status">
        {startingDirectory === undefined ? null : (
          <span className="terminal-status__folder" title={`Started in ${startingDirectory}`}>
            <span>Started in </span>
            <bdi>{startingDirectory}</bdi>
          </span>
        )}
        <p className="terminal-leave-hint" data-visible={focused} id={hintId}>
          {leaveHint(keybindings)}
        </p>
      </div>
      {linkNotice === undefined ? null : (
        <p className="terminal-link-notice" role="status">
          {displayLabelText(linkNotice, displayMask)}
        </p>
      )}
      {runtimeUnavailable ? (
        <OctantAlert layout="row" onRetry={() => setRetryCount((count) => count + 1)} tone="danger">
          Couldn't load the terminal.
        </OctantAlert>
      ) : null}
    </>
  );
}

/**
 * The terminal sends Tab, Shift+Tab, Escape and function keys to its shell, so
 * a keyboard user has no other way out of it. This line names the chord that
 * leaves; it stays in the layout, and is only drawn while the terminal holds
 * the keyboard, so focusing the terminal never moves the output.
 */
function leaveHint(keybindings: OctantKeybindings): string {
  const apple = isApplePlatform();
  // A chord another action already owns does nothing here, so naming it would
  // send the user to a key that does not leave. Few people know the sign for
  // Escape, so the key is named as the keyboard names it.
  const working = (id: "terminal-focus-next" | "terminal-focus-previous") => {
    const chord = keybindings.bindings.get(id);
    return chord === undefined || isShadowedKeybinding(keybindings, id)
      ? undefined
      : describeChord(chord, apple).replace("⎋", " Esc");
  };
  // One chord is enough to leave; the second is only named when it is the one that works.
  const leaves = working("terminal-focus-next") ?? working("terminal-focus-previous");
  const palette = keybindings.bindings.get("command-palette");
  if (leaves !== undefined) return `Press ${leaves} to leave the terminal`;
  return `The chord that leaves the terminal is taken by another action${
    palette === undefined ? "" : `; ${describeChord(palette, apple)} opens the command palette`
  }`;
}

function runTerminalAction(
  action: OctantTerminalActionId,
  context: {
    readonly terminal: HTMLElement;
    readonly place: { readonly cycle: TerminalCycle; readonly slot: string } | undefined;
    readonly split: TerminalSplitPlace | undefined;
    readonly openFind: () => void;
  },
): void {
  const { terminal, place } = context;
  switch (action) {
    case "terminal-focus-next":
      moveFocusOut(terminal, "next");
      return;
    case "terminal-focus-previous":
      moveFocusOut(terminal, "previous");
      return;
    case "terminal-cycle-next":
    case "terminal-cycle-previous": {
      const direction = action === "terminal-cycle-next" ? "next" : "previous";
      // The shells of a split tab come first; past either end the caret
      // moves on to the thread's next terminal.
      if (context.split?.step(direction) === true) return;
      // A terminal with no place among the thread's own stays where it is.
      place?.cycle.cycle(place.slot, direction);
      return;
    }
    case "terminal-find":
      context.openFind();
      return;
    case "terminal-new":
    case "terminal-close":
    case "terminal-split-right":
    case "terminal-split-down":
      // The pane carries these out, before this runs (see the key handler).
      return;
    default:
      action satisfies never;
  }
}

async function loadXtermRuntime(): Promise<XtermAdapterRuntime> {
  const runtime = await import("./xtermRuntime");
  // The engine measures its cells once, from the faces it has when it opens.
  await runtime.loadPromptIconFont();
  return runtime;
}
