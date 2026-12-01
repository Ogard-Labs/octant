import type { CodeClient } from "@octant/client-runtime/code-client";
import { CodeClientFailure } from "@octant/client-runtime/code-client";
import {
  decodeCodeTerminalId,
  type CodeCheckoutId,
  type CodeThreadId,
} from "@octant/contracts/code";
import { useCallback, useEffect, useMemo, useRef, useState, lazy, Suspense } from "react";
import { waitForReconnect } from "../lib/waitForReconnect";
import { waitUntilDocumentVisible } from "../polling/documentVisibility";
import type { XtermAdapterRuntime } from "../code/XtermTerminalAdapter";
import { useTypographyProjection } from "../theme/TypographyProvider";
import { DockMiniCard, type DockCardPages } from "./DockShelf";

// The terminal engine's view loads with the first preview, not with the window.
const XtermTerminalAdapter = lazy(() =>
  import("../code/XtermTerminalAdapter").then((module) => ({
    default: module.XtermTerminalAdapter,
  })),
);

/** The smallest size Settings allows for terminal text, so a card holds as many columns as it can. */
const MINI_TERMINAL_FONT_SIZE = 8;
/**
 * A card shows the last few lines, so it keeps a few KiB of output. When the tail
 * outgrows the limit it is cut back to the keep size at a line start, so it
 * never begins inside an escape sequence; the terminal is rewritten then, and
 * only then, which a chatty shell reaches rarely rather than on every frame.
 */
const TAIL_LIMIT_CHARACTERS = 8 * 1024;
const TAIL_KEEP_CHARACTERS = 4 * 1024;
/** Re-reading a shell that ended or was refused: 5 s doubling to 60 s, six tries. */
const RETRY_FIRST_MS = 5_000;
const RETRY_LAST_MS = 60_000;
const MAX_RETRIES = 6;
/** A card with nothing to follow looks again when seen, but not more often than this. */
const MIN_LOOK_INTERVAL_MS = 5_000;

type ShellState = "running" | "exited" | "interrupted";

type TerminalTail =
  | { readonly kind: "loading" }
  | { readonly kind: "none" }
  | { readonly kind: "unavailable"; readonly output: string }
  | { readonly kind: "ended"; readonly output: string }
  | {
      readonly kind: "ready";
      readonly output: string;
      readonly state: ShellState;
      readonly exitCode?: number | null;
    };

/**
 * The thread's shell as a card: its current tail, live, in a read-only terminal.
 *
 * It reads and never acts. It asks the host for the shell's state and follows
 * its live stream, which is outside the journal; it never attaches, starts,
 * writes to or resizes a shell. Attaching on a timer once wrote thousands of
 * journal entries for one pinned card, so there is no code path here that
 * could. A thread with no shell running says so, and expanding opens the tool,
 * where the person may start one. A stream that ends or is refused is asked for
 * again with a bounded back-off, paused while the window is hidden, and the card
 * says "Preview ended" when it gives up. The card belongs to one thread and
 * checkout: the caller keys it by them, and it starts from nothing for another.
 */
export function DockTerminalCard(props: {
  readonly checkoutId: CodeCheckoutId | undefined;
  readonly client: Pick<CodeClient, "inspectTerminal" | "watchTerminal">;
  readonly loadRuntime?: () => Promise<XtermAdapterRuntime>;
  readonly onHide: () => void;
  readonly onExpand: () => void;
  /** The thread's terminal sessions; choosing one shows it in its pane. */
  readonly sessions?: DockCardPages;
  readonly threadId: CodeThreadId;
}) {
  const [tail, setTail] = useState<TerminalTail>({ kind: "loading" });
  const [unseen, setUnseen] = useState(false);
  // Whether the pointer or the keyboard is on the card, read inside the
  // stream's loop, which outlives any one render.
  const engaged = useRef(false);
  const typography = useTypographyProjection("terminal");
  const miniTypography = useMemo(
    () => ({ ...typography, fontSize: MINI_TERMINAL_FONT_SIZE }),
    [typography],
  );
  const { checkoutId, client, threadId } = props;
  // A card with no shell to follow looks once more when it is seen again: the
  // window becoming visible, the pointer or the keyboard arriving, or Show. The
  // count asks for one fresh read, never a timer; a card that is following a
  // shell never restarts, and looks are at least MIN_LOOK_INTERVAL_MS apart.
  const [looks, setLooks] = useState(0);
  const reading = useRef(false);
  const lastLook = useRef(0);
  const requestLook = useCallback(() => {
    // While the card is reading or following, or waiting out its own retries,
    // it already looks; only a card that has stopped asks again.
    if (reading.current) return;
    const now = Date.now();
    if (now - lastLook.current < MIN_LOOK_INTERVAL_MS) return;
    lastLook.current = now;
    setLooks((count) => count + 1);
  }, []);
  const shell = `${String(threadId)}:${String(checkoutId)}`;
  const shownShell = useRef<string | undefined>(undefined);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") requestLook();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [requestLook]);

  useEffect(() => {
    // Another thread's shell is never shown under this one's name; a look at
    // the same shell keeps what the card says until it knows better.
    if (shownShell.current !== shell) {
      shownShell.current = shell;
      setTail({ kind: "loading" });
      setUnseen(false);
    }
    const once = looks > 0;
    if (checkoutId === undefined) {
      setTail({ kind: "none" });
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    // At most one render for the frames of one animation frame.
    let pending: TerminalTail | undefined;
    let scheduled: number | undefined;
    const publish = (next: TerminalTail) => {
      // Only frames come fast enough to need coalescing; a state change is rare.
      if (next.kind !== "ready") {
        pending = undefined;
        if (scheduled !== undefined) cancelFrame(scheduled);
        scheduled = undefined;
        if (!signal.aborted) setTail(next);
        return;
      }
      pending = next;
      if (scheduled !== undefined) return;
      scheduled = scheduleFrame(() => {
        scheduled = undefined;
        if (pending !== undefined && !signal.aborted) setTail(pending);
        pending = undefined;
      });
    };
    let output = "";
    let state: ShellState = "running";

    /** One read of the shell's state and one stream; the outcome says whether to ask again. */
    const readOnce = async (): Promise<{ readonly frames: number; readonly settled: boolean }> => {
      let frames = 0;
      let phase: "inspect" | "watch" = "inspect";
      try {
        const terminalId = decodeCodeTerminalId(String(threadId));
        const inspection = await client.inspectTerminal({ threadId, checkoutId, terminalId });
        if (signal.aborted) return { frames, settled: true };
        phase = "watch";
        state = inspection.state;
        if (client.watchTerminal === undefined) {
          publish({ kind: "unavailable", output });
          return { frames, settled: false };
        }
        publish({ kind: "ready", output, state });
        for await (const frame of client.watchTerminal(
          { threadId, checkoutId, terminalId },
          signal,
        )) {
          const first = frames === 0;
          frames += 1;
          output = frame.replace ? cutTail(frame.text) : appendTail(output, frame.text);
          state = frame.state;
          // The first frame is the tail the shell already had; only what comes
          // after it is something that happened while the card was there.
          if (!first && !engaged.current) setUnseen(true);
          publish({
            kind: "ready",
            output,
            state,
            ...(frame.exitCode === undefined ? {} : { exitCode: frame.exitCode }),
          });
        }
        // The host ended the stream. A shell that exited said so in a frame; one
        // that did not is read again rather than left frozen as running.
        return { frames, settled: state !== "running" };
      } catch (error) {
        if (signal.aborted) return { frames, settled: true };
        // A host that cannot read the shell's state has no shell to show; a
        // refused or dropped stream, or a lost host, is a preview that cannot
        // be had, and the card stays usable either way.
        const unreadable =
          phase === "inspect" &&
          error instanceof CodeClientFailure &&
          error.category !== "disconnected";
        publish(unreadable ? { kind: "none" } : { kind: "unavailable", output });
        return { frames, settled: false };
      }
    };

    reading.current = true;
    void (async () => {
      let tries = 0;
      try {
        while (!signal.aborted) {
          const result = await readOnce();
          if (signal.aborted || result.settled) return;
          // Frames flowing again is a shell worth following: start the count over.
          if (result.frames > 1) tries = 0;
          // A look from a seen card that finds nothing is one read, not a new
          // series of retries; one that finds a shell follows it as usual.
          if (once && result.frames === 0) return;
          if (tries >= MAX_RETRIES) {
            // Nothing was ever shown: the plain note stands, not a preview that
            // ended. Only a tail that was followed can have ended.
            if (output !== "") publish({ kind: "ended", output });
            return;
          }
          await waitForReconnect(signal, Math.min(RETRY_FIRST_MS * 2 ** tries, RETRY_LAST_MS));
          tries += 1;
          // Nothing is asked of the host while the window is hidden.
          await waitUntilDocumentVisible(signal);
        }
      } finally {
        // An abort means a newer read owns the flag.
        if (!signal.aborted) reading.current = false;
      }
    })();
    return () => {
      controller.abort();
      if (scheduled !== undefined) cancelFrame(scheduled);
    };
  }, [checkoutId, client, threadId, looks, shell]);

  const onEngagementChange = useCallback(
    (now: boolean) => {
      engaged.current = now;
      if (now) {
        setUnseen(false);
        requestLook();
      }
    },
    [requestLook],
  );
  const onExpand = props.onExpand;
  const expand = useCallback(() => {
    requestLook();
    onExpand();
  }, [onExpand, requestLook]);

  return (
    <DockMiniCard
      detail={detailOf(tail)}
      newOutput={unseen}
      onHide={props.onHide}
      onEngagementChange={onEngagementChange}
      onExpand={expand}
      pages={props.sessions}
      previewLabel="Show Terminal, live preview"
      surface="terminal"
      title="Terminal"
      toolLabel="Terminal"
    >
      {tail.kind === "loading" ? (
        <span className="skeleton dock-mini-card__skeleton dock-mini-card__skeleton--terminal" />
      ) : tail.kind === "none" ? (
        <p className="dock-mini-card__note">No terminal running</p>
      ) : tail.kind === "unavailable" && tail.output === "" ? (
        <p className="dock-mini-card__note">Preview unavailable</p>
      ) : (
        <div className="dock-mini-card__terminal">
          <Suspense fallback={null}>
            <XtermTerminalAdapter
              ariaLabel="Terminal preview"
              interactive={false}
              {...(props.loadRuntime === undefined ? {} : { loadRuntime: props.loadRuntime })}
              onData={ignore}
              onResize={ignore}
              output={tail.output}
              typography={miniTypography}
            />
          </Suspense>
        </div>
      )}
    </DockMiniCard>
  );
}

function ignore(): void {}

/** Adds output to the tail, cutting it back only when it has outgrown the limit. */
function appendTail(output: string, text: string): string {
  const next = `${output}${text}`;
  return next.length > TAIL_LIMIT_CHARACTERS ? cutTail(next) : next;
}

/** The last part of the output, starting at a line so no escape sequence is cut at its head. */
function cutTail(output: string): string {
  if (output.length <= TAIL_KEEP_CHARACTERS) return output;
  const from = output.length - TAIL_KEEP_CHARACTERS;
  const lineStart = output.indexOf("\n", from);
  return lineStart < 0 ? output.slice(from) : output.slice(lineStart + 1);
}

function scheduleFrame(run: () => void): number {
  return typeof requestAnimationFrame === "function"
    ? requestAnimationFrame(run)
    : window.setTimeout(run, 16);
}

function cancelFrame(handle: number): void {
  if (typeof cancelAnimationFrame === "function") cancelAnimationFrame(handle);
  else window.clearTimeout(handle);
}

function detailOf(tail: TerminalTail): string | undefined {
  if (tail.kind === "ended") return "Preview ended";
  if (tail.kind === "unavailable" && tail.output !== "") return "Preview unavailable";
  if (tail.kind !== "ready") return undefined;
  if (tail.state === "interrupted") return "Interrupted";
  if (tail.state === "exited") {
    return tail.exitCode === undefined || tail.exitCode === null
      ? "Exited"
      : `Exited (${tail.exitCode})`;
  }
  return undefined;
}
