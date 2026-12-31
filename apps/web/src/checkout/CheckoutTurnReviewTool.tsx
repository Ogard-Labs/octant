import { OctantEmpty } from "../ui/base/OctantEmpty";
import type { CheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import {
  decodeCodeOperationCommand,
  decodeCodeRelativePath,
  type CodeDiffLayout,
  type ThreadId,
  type CheckoutThreadView,
  type CodeRelativePath,
  type CheckoutTurnReviewCapture,
  type CheckoutTurnReviewPreview,
} from "@octant/contracts";
import { useCallback, useEffect, useRef, useState } from "react";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { CodeDiffPane } from "./CodeDiffPane";
import {
  CodeLineNotes,
  type CodeLineNoteAnchor,
  type CodeLineNotesSendResult,
} from "./CodeLineNotes";
import { CodeLocalReview, readLocalReview, type CodeReviewLineSelection } from "./CodeLocalReview";
import type { CodeReceiptFileRequest } from "./codeReviewNavigation";
import type { MonacoDiffRuntime } from "./MonacoEditorAdapter";
import { useCodeDiffIgnoreWhitespace } from "./codeDiffWhitespacePreference";
import { scheduleVisibleInterval } from "../polling/documentVisibility";
import { absoluteTimeFormatter } from "../lib/relativeTime";

interface Props {
  readonly client: CheckoutThreadClient;
  readonly view: CheckoutThreadView;
  readonly threadId: ThreadId;
  readonly request: CodeReceiptFileRequest;
  readonly capture: CheckoutTurnReviewCapture;
  readonly defaultDiffLayout?: CodeDiffLayout;
  readonly createUuid?: () => string;
  readonly loadRuntime?: () => Promise<MonacoDiffRuntime>;
  readonly onOpenFile?: (path: CodeRelativePath) => void;
  readonly onSendLineNotes?: (message: string) => Promise<CodeLineNotesSendResult>;
  readonly lineNotesSendUnavailable?: string;
}

export function CheckoutTurnReviewTool(props: Props) {
  const client = useRef({ value: props.client, generation: 0 });
  if (client.current.value !== props.client)
    client.current = { value: props.client, generation: client.current.generation + 1 };
  return (
    <BoundTurnReview
      key={`${props.threadId}:${props.request.checkoutId}:${props.request.receiptOperationId}:${client.current.generation}`}
      {...props}
    />
  );
}

function BoundTurnReview(props: Props) {
  const owner = useRef(new AbortController());
  const generation = useRef(0);
  const [display, setDisplay] = useState<{ capture: CheckoutTurnReviewCapture; text: string }>();
  const [latest, setLatest] = useState<CheckoutTurnReviewPreview>({
    status: "ready",
    capture: props.capture,
    explanation: "Showing the requested captured version. Later checkout edits may be uncaptured.",
  });
  const [notice, setNotice] = useState<string>();
  const [loading, setLoading] = useState(true);
  const [capturing, setCapturing] = useState(false);
  const capturePending = useRef(false);
  const [updates, setUpdates] = useState(0);
  const [line, setLine] = useState<CodeReviewLineSelection>();
  const [noteAnchor, setNoteAnchor] = useState<CodeLineNoteAnchor>();
  const [ignoreWhitespace, setIgnoreWhitespace] = useCodeDiffIgnoreWhitespace();
  const scope = { threadId: props.threadId, checkoutId: props.request.checkoutId };
  const operationId = props.request.receiptOperationId;

  useEffect(() => {
    const controller = new AbortController();
    owner.current.abort();
    owner.current = controller;
    return () => controller.abort();
  }, []);

  const load = useCallback(
    async (capture: CheckoutTurnReviewCapture) => {
      const signal = owner.current.signal;
      const request = ++generation.current;
      setLoading(true);
      setNotice(undefined);
      try {
        const text = await readLocalReview(async (readSignal) => {
          const bytes = await props.client.operationContent(
            props.threadId,
            operationId,
            capture.diff.contentId,
            readSignal,
          );
          if (bytes.byteLength !== capture.diff.byteLength)
            throw new Error("Captured bytes changed.");
          const digest = await crypto.subtle.digest("SHA-256", new Uint8Array(bytes));
          const hex = Array.from(new Uint8Array(digest), (byte) =>
            byte.toString(16).padStart(2, "0"),
          ).join("");
          if (hex !== capture.diff.digest) throw new Error("Captured comparison digest changed.");
          return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
        }, signal);
        if (signal.aborted || request !== generation.current) return;
        setDisplay({ capture, text });
        setLine(undefined);
      } catch {
        if (!signal.aborted && request === generation.current)
          setNotice(
            "This captured version could not be read. The displayed version was kept; retry or reopen its original thread. No current checkout diff was substituted.",
          );
      } finally {
        if (!signal.aborted && request === generation.current) setLoading(false);
      }
    },
    [props.client, props.threadId, operationId],
  );

  useEffect(() => {
    void load(props.capture);
  }, [load, props.capture]);

  const inspect = useCallback(
    async (refresh: boolean, signal: AbortSignal) => {
      const result = await readLocalReview(
        (readSignal) =>
          props.client.executeOperation(
            decodeCodeOperationCommand({
              kind: "observe-turn-review",
              operationId: props.createUuid?.() ?? globalThis.crypto.randomUUID(),
              threadId: props.threadId,
              checkoutId: props.request.checkoutId,
              turnOperationId: operationId,
              refresh,
            }),
            readSignal,
          ),
        signal,
      );
      if (signal.aborted) return;
      if (
        result.kind !== "turn-review-preview" ||
        result.threadId !== props.threadId ||
        result.checkoutId !== props.request.checkoutId ||
        result.turnOperationId !== operationId
      )
        throw new Error("Captured turn metadata is unavailable.");
      const preview = result.preview;
      if (
        preview.capture !== undefined &&
        (preview.capture.checkoutId !== props.request.checkoutId ||
          preview.capture.baseline !== props.capture.baseline)
      )
        throw new Error("The original captured baseline changed.");
      setLatest((previous) => {
        const before = previous.capture;
        const next = preview.capture;
        if (
          before !== undefined &&
          next !== undefined &&
          (next.version < before.version ||
            (next.version === before.version && next.cursor !== before.cursor))
        )
          return previous;
        const capture = next ?? before;
        return { ...preview, ...(capture === undefined ? {} : { capture }) };
      });
      return preview;
    },
    [
      props.client,
      props.threadId,
      props.request.checkoutId,
      props.createUuid,
      props.capture.baseline,
      operationId,
    ],
  );

  useEffect(() => {
    const controller = new AbortController();
    let reading = false;
    let stop: (() => void) | undefined;
    const poll = async () => {
      if (reading || controller.signal.aborted) return;
      reading = true;
      try {
        const preview = await inspect(false, controller.signal);
        if (preview?.settled === true) stop?.();
      } catch {
        if (!controller.signal.aborted) {
          setNotice(
            "Live capture updates are unavailable. The displayed version was kept. Reconnect to retry.",
          );
          stop?.();
        }
      } finally {
        reading = false;
      }
    };
    void poll();
    // Metadata only. Passive reads never trigger Git capture. A hidden window
    // holds no timer and reads once when it is shown again.
    stop = scheduleVisibleInterval(() => void poll(), 2_000);
    return () => {
      controller.abort();
      stop?.();
    };
  }, [inspect, updates]);

  async function captureNow() {
    if (capturePending.current) return;
    const signal = owner.current.signal;
    capturePending.current = true;
    setCapturing(true);
    setNotice(undefined);
    try {
      await inspect(true, signal);
    } catch {
      if (!signal.aborted)
        setNotice(
          "A fresh capture could not be confirmed. The displayed version was kept. Reconnect to read the latest recorded state before retrying.",
        );
    } finally {
      capturePending.current = false;
      if (!signal.aborted) setCapturing(false);
    }
  }

  const newer =
    latest.capture !== undefined &&
    latest.capture.cursor !== (display?.capture.cursor ?? props.capture.cursor)
      ? latest.capture
      : undefined;
  return (
    <>
      <section aria-label="Turn capture identity">
        <p>
          Turn {String(operationId).slice(-8)} · start tree {props.capture.baseline.slice(0, 8)}
        </p>
        <p role="status">{latest.explanation}</p>
        {display === undefined ? null : (
          <p>
            Viewing capture {display.capture.version} from{" "}
            <time dateTime={display.capture.capturedAt}>
              {absoluteTimeFormatter.format(display.capture.capturedAt)}
            </time>
            . Other writers may be included; later edits may be uncaptured.
          </p>
        )}
        {newer === undefined ? null : (
          <OctantAlert tone="neutral">
            <p>
              {newer.final ? "The final" : "A newer"} capture {newer.version} is available. Existing
              notes keep their original version.
            </p>
            <OctantButton
              type="button"
              size="sm"
              variant="secondary"
              disabled={loading}
              onClick={() => void load(newer)}
            >
              View {newer.final ? "final" : "newer"} capture
            </OctantButton>
          </OctantAlert>
        )}
        <OctantButton
          type="button"
          size="sm"
          variant="secondary"
          disabled={
            capturing || latest.settled === true || props.view.thread.executionPolicy === "plan"
          }
          onClick={() => void captureNow()}
        >
          {capturing ? "Capturing…" : "Capture now"}
        </OctantButton>
        {props.view.thread.executionPolicy === "plan" ? (
          <p>
            Plan access can read retained captures. Creating a fresh checkout comparison is
            unavailable at this access level.
          </p>
        ) : null}
        <OctantButton
          type="button"
          size="sm"
          variant="secondary"
          onClick={() => {
            setNotice(undefined);
            setUpdates((value) => value + 1);
          }}
        >
          Reconnect updates
        </OctantButton>
        {loading ? (
          <p role="status">Reading the requested capture; the displayed version stays in place.</p>
        ) : null}
        {notice === undefined ? null : (
          <OctantAlert tone="warning">
            {notice}
            <OctantButton
              type="button"
              size="sm"
              variant="secondary"
              disabled={loading}
              onClick={() => void load(newer ?? props.capture)}
            >
              Retry captured view
            </OctantButton>
          </OctantAlert>
        )}
      </section>
      {display === undefined ? (
        <OctantEmpty
          state={loading ? "loading" : "warning"}
          title="Captured comparison unavailable"
        />
      ) : (
        <CodeDiffPane
          client={props.client}
          diff={{
            state: "turn",
            ...scope,
            operationId,
            capture: display.capture,
            text: display.text,
          }}
          requestedCodeReviewFile={props.request}
          onSelectReviewLine={(selection, text) => {
            // A partial capture cannot anchor a finding, but a line note is
            // the person's own message about a line they can see.
            if (display.capture.diff.truncated !== true) setLine(selection);
            setNoteAnchor({
              path: selection.path,
              side: selection.side,
              line: selection.line,
              text,
            });
          }}
          executionPolicy={props.view.thread.executionPolicy}
          ignoreWhitespace={{ value: ignoreWhitespace, onChange: setIgnoreWhitespace }}
          {...(props.defaultDiffLayout === undefined
            ? {}
            : { defaultLayout: props.defaultDiffLayout })}
          {...(props.loadRuntime === undefined ? {} : { loadRuntime: props.loadRuntime })}
          {...(props.onOpenFile === undefined
            ? {}
            : {
                onOpenFile: (path) => {
                  try {
                    props.onOpenFile?.(decodeCodeRelativePath(path));
                  } catch {
                    setNotice("This captured path cannot be opened in the current checkout.");
                  }
                },
              })}
        />
      )}
      <CodeLineNotes
        {...(noteAnchor === undefined ? {} : { anchor: noteAnchor })}
        {...(props.onSendLineNotes === undefined ? {} : { onSend: props.onSendLineNotes })}
        {...(props.lineNotesSendUnavailable === undefined
          ? {}
          : { sendUnavailable: props.lineNotesSendUnavailable })}
      />
      <CodeLocalReview
        client={props.client}
        scope={scope}
        executionPolicy={props.view.thread.executionPolicy}
        {...(line === undefined ? {} : { line })}
        {...(props.createUuid === undefined ? {} : { createUuid: props.createUuid })}
        onRefreshComparison={() => setUpdates((value) => value + 1)}
      />
    </>
  );
}
