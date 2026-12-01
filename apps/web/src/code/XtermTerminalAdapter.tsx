import {
  describeChord,
  isShadowedKeybinding,
  matchTerminalKeybinding,
  type OctantKeybindings,
  type OctantTerminalActionId,
} from "@octant/domain";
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
import { useTerminalColorProjection } from "../theme/ThemeSettingsProvider";
import { useTypographyProjection } from "../theme/TypographyProvider";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";

export interface TerminalOutputSink {
  readonly append: (chunk: string) => void;
  /** Clears visible scrollback/output while keeping active terminal modes intact. */
  readonly clear: () => void;
  /** Pastes clipboard text through the terminal engine so bracketed-paste modes apply. */
  readonly paste: (text: string) => void;
  readonly replace: (output: string) => void;
}

export interface XtermAdapterSession {
  readonly appendOutput?: (chunk: string) => void;
  readonly clear?: () => void;
  readonly dispose: () => void;
  readonly focus: () => void;
  readonly paste?: (text: string) => void;
  /** The text the user has selected in the terminal, empty when none is. */
  readonly readSelection?: () => string;
  readonly replaceOutput?: (output: string) => void;
  readonly setInteractive: (interactive: boolean) => void;
  readonly setOutput: (output: string) => void;
  readonly setTypography?: (typography: TerminalTypographyProjection) => void;
  /** Repaints in the app's current theme while the session stays mounted. */
  readonly setColors?: (colors: TerminalColorProjection) => void;
}

export interface XtermAdapterRuntime {
  readonly mount: (
    element: HTMLElement,
    options: {
      readonly colors?: TerminalColorProjection;
      /** The id of the element that tells a keyboard user how to leave. */
      readonly describedBy?: string;
      readonly interactive: boolean;
      /**
       * Offered every key event before the terminal engine sees it. `true`
       * claims the event: the engine then sends nothing to the shell for it.
       */
      readonly interceptKey?: (event: KeyboardEvent) => boolean;
      readonly onData: (data: string) => void;
      readonly onResize: (columns: number, rows: number) => void;
      readonly output: string;
      readonly typography?: TerminalTypographyProjection;
    },
  ) => XtermAdapterSession;
}

export interface XtermTerminalAdapterProps {
  readonly ariaLabel: string;
  readonly interactive: boolean;
  readonly loadRuntime?: () => Promise<XtermAdapterRuntime>;
  readonly onData: (data: string) => void;
  readonly onOutputSink?: (sink: TerminalOutputSink | undefined) => void;
  readonly onResize: (columns: number, rows: number) => void;
  /**
   * Hands the caller a way to read the terminal's current selection, and
   * `undefined` once the session is gone. The selection lives in the terminal
   * engine, so nothing above this adapter can observe it without being given a
   * reader.
   */
  readonly onSelectionReader?: (read: (() => string) | undefined) => void;
  readonly output: string;
  readonly typography?: TerminalTypographyProjection;
}

export function XtermTerminalAdapter(props: XtermTerminalAdapterProps) {
  const contextualTypography = useTypographyProjection("terminal");
  const typography = props.typography ?? contextualTypography;
  const colors = useTerminalColorProjection();
  const [runtimeUnavailable, setRuntimeUnavailable] = useState(false);
  const [retryCount, setRetryCount] = useState(0);
  const element = useRef<HTMLDivElement>(null);
  const hintId = useId();
  const [focused, setFocused] = useState(false);
  const shell = useContext(TerminalShellContext);
  const slot = useContext(TerminalSlotContext);
  const latestCycle = useRef<{ readonly cycle: TerminalCycle; readonly slot: string }>(undefined);
  // Counts sessions, so each new one says how to take the caret.
  const [sessionNumber, setSessionNumber] = useState(0);
  const { keybindings } = useKeybindings();
  const latestKeybindings = useRef(keybindings);
  const latestProps = useRef(props);
  const latestTypography = useRef(typography);
  const latestColors = useRef(colors);
  const session = useRef<XtermAdapterSession | undefined>(undefined);
  const pendingWrites = useRef<Array<{ readonly replace: boolean; readonly text: string }>>([]);
  const legacyOutput = useRef(props.output);
  const loader = props.loadRuntime ?? loadXtermRuntime;

  useLayoutEffect(() => {
    latestProps.current = props;
  }, [props]);

  const deliverToSession = (
    target: XtermAdapterSession,
    write: { readonly replace: boolean; readonly text: string },
  ) => {
    if (write.replace) {
      if (target.replaceOutput !== undefined) {
        target.replaceOutput(write.text);
        return;
      }
      legacyOutput.current = write.text;
      target.setOutput(write.text);
      return;
    }
    if (write.text === "") return;
    if (target.appendOutput !== undefined) {
      target.appendOutput(write.text);
      return;
    }
    legacyOutput.current = `${legacyOutput.current}${write.text}`;
    target.setOutput(legacyOutput.current);
  };

  useEffect(() => {
    const sink: TerminalOutputSink = {
      append: (chunk) => {
        if (chunk === "") return;
        const mounted = session.current;
        if (mounted === undefined) {
          pendingWrites.current.push({ replace: false, text: chunk });
          return;
        }
        deliverToSession(mounted, { replace: false, text: chunk });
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
      replace: (output) => {
        const mounted = session.current;
        if (mounted === undefined) {
          pendingWrites.current = [{ replace: true, text: output }];
          return;
        }
        deliverToSession(mounted, { replace: true, text: output });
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
          interactive: latestProps.current.interactive,
          interceptKey: (event) => {
            const action = matchTerminalKeybinding(
              latestKeybindings.current,
              event,
              isApplePlatform(),
            );
            if (action === undefined) return false;
            // Only the press moves focus; the matching keyup and keypress are
            // claimed too so the shell never sees half of the chord.
            if (event.type === "keydown" && element.current !== null) {
              event.preventDefault();
              runTerminalAction(action, element.current, latestCycle.current);
            }
            return true;
          },
          onData: (data) => latestProps.current.onData(data),
          onResize: (columns, rows) => latestProps.current.onResize(columns, rows),
          output: latestProps.current.output,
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
  useEffect(() => session.current?.setInteractive(props.interactive), [props.interactive]);
  useEffect(() => session.current?.setTypography?.(typography), [typography]);
  useEffect(() => session.current?.setColors?.(colors), [colors]);

  return (
    <>
      <section
        aria-describedby={hintId}
        aria-label={props.ariaLabel}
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
      <p className="terminal-leave-hint" data-visible={focused} id={hintId}>
        {leaveHint(keybindings)}
      </p>
      {runtimeUnavailable ? (
        <OctantAlert
          action={
            <OctantButton
              onClick={() => setRetryCount((count) => count + 1)}
              size="sm"
              type="button"
              variant="secondary"
            >
              Retry
            </OctantButton>
          }
          layout="row"
          tone="warning"
        >
          The Code terminal engine is unavailable. Retry this tab.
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
  // send the user to a key that does not leave.
  const working = (id: "terminal-focus-next" | "terminal-focus-previous") => {
    const chord = keybindings.bindings.get(id);
    return chord === undefined || isShadowedKeybinding(keybindings, id)
      ? undefined
      : describeChord(chord, apple);
  };
  const next = working("terminal-focus-next");
  const previous = working("terminal-focus-previous");
  const palette = keybindings.bindings.get("command-palette");
  const parts = [
    next === undefined
      ? `The chord that leaves the terminal is taken by another action${
          palette === undefined
            ? ""
            : `; ${describeChord(palette, apple)} opens the command palette`
        }`
      : `${next} leaves the terminal`,
    ...(previous === undefined ? [] : [`${previous} goes back`]),
  ];
  return parts.join(" · ");
}

function runTerminalAction(
  action: OctantTerminalActionId,
  terminal: HTMLElement,
  place: { readonly cycle: TerminalCycle; readonly slot: string } | undefined,
): void {
  switch (action) {
    case "terminal-focus-next":
      moveFocusOut(terminal, "next");
      return;
    case "terminal-focus-previous":
      moveFocusOut(terminal, "previous");
      return;
    case "terminal-cycle-next":
    case "terminal-cycle-previous":
      // A terminal with no place among the thread's own stays where it is.
      place?.cycle.cycle(place.slot, action === "terminal-cycle-next" ? "next" : "previous");
      return;
    default:
      action satisfies never;
  }
}

async function loadXtermRuntime(): Promise<XtermAdapterRuntime> {
  return import("./xtermRuntime");
}
