import type { CheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import type { PullRequestReviewClient } from "@octant/client-runtime/pull-request-review-client";
import {
  decodeCodeOperationCommand,
  decodeCodeOperationId,
  decodeCodeReviewFindingId,
  type CodeCheckoutId,
  type ThreadId,
  type CodeOperationId,
  type CodeOperationResult,
  type CodeReviewTarget,
  type CodeReviewFindingAssessment,
  type CodeRepositoryTestStatus,
  type ProviderExecutionPolicy,
  type PullRequestReviewThreadView,
} from "@octant/contracts";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { composerThreadDrafts } from "../composer/composerThreadDraftStore";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { FlaskConical, MessageSquare } from "../ui/icons";
import { CodeReviewPane } from "./CodeReviewPane";

export interface CodeReviewLineSelection {
  readonly reviewOperationId: CodeOperationId;
  readonly captureCursor?: number;
  readonly path: string;
  readonly side: "original" | "modified";
  readonly line: number;
}

/** A finite UI wait also rejects a transport that ignores cancellation. */
export async function readLocalReview<T>(
  read: (signal: AbortSignal) => Promise<T>,
  owner: AbortSignal,
): Promise<T> {
  const controller = new AbortController();
  const stop = () => controller.abort();
  owner.addEventListener("abort", stop, { once: true });
  if (owner.aborted) controller.abort();
  const deadline = setTimeout(stop, 20_000);
  let removeAbort = () => {};
  const stopped = new Promise<never>((_resolve, reject) => {
    const refuse = () => reject(new Error("Local review is unavailable. Refresh before retrying."));
    controller.signal.addEventListener("abort", refuse, { once: true });
    removeAbort = () => controller.signal.removeEventListener("abort", refuse);
    if (controller.signal.aborted) refuse();
  });
  try {
    return await Promise.race([read(controller.signal), stopped]);
  } finally {
    clearTimeout(deadline);
    removeAbort();
    owner.removeEventListener("abort", stop);
  }
}

interface CodeLocalReviewProps {
  readonly client: CheckoutThreadClient;
  readonly scope: { readonly threadId: ThreadId; readonly checkoutId: CodeCheckoutId };
  readonly executionPolicy: ProviderExecutionPolicy;
  readonly line?: CodeReviewLineSelection;
  /** The element under the selected line, where its comment is written. */
  readonly commentHost?: HTMLElement;
  readonly onCloseComment?: () => void;
  readonly createUuid?: () => string;
  readonly onRefreshComparison?: () => void;
  /** Reports what the status row shows: the recorded checks and the open findings. */
  readonly onStatus?: (status: CodeLocalReviewStatus) => void;
  /** The toolbar's refresh: a new value re-reads findings and checks. */
  readonly refreshTick?: number;
  readonly pullRequestReviewClient?: PullRequestReviewClient | undefined;
}

export interface CodeLocalReviewStatus {
  readonly checks: string;
  readonly checksNote: string | undefined;
  readonly findings: number | undefined;
}

/** Checks and findings as quiet meta text with icons, not paragraphs. */
export function ReviewStatusChips(props: { readonly status: CodeLocalReviewStatus }) {
  const { checks, checksNote, findings } = props.status;
  const findingsText =
    findings === undefined
      ? ""
      : findings === 0
        ? "No open findings"
        : `${findings} open ${findings === 1 ? "finding" : "findings"}`;
  // In a narrow tile the words leave and the glyph stays (the stylesheet keys on
  // the words span), so the tooltip carries them too.
  return (
    <>
      <span
        className="review-status-chip"
        title={checksNote === undefined ? checks : `${checks}. ${checksNote}`}
      >
        <FlaskConical aria-hidden="true" size={16} />
        <span className="review-status-chip__words">{checks}</span>
      </span>
      {findings === undefined ? null : (
        <span className="review-status-chip" title={findingsText}>
          <MessageSquare aria-hidden="true" size={16} />
          <span className="review-status-chip__words">{findingsText}</span>
        </span>
      )}
    </>
  );
}

export function CodeLocalReview(props: CodeLocalReviewProps) {
  const client = useRef({ value: props.client, generation: 0 });
  if (client.current.value !== props.client)
    client.current = { value: props.client, generation: client.current.generation + 1 };
  return (
    <BoundCodeLocalReview
      key={`${props.scope.threadId}:${props.scope.checkoutId}:${client.current.generation}`}
      {...props}
    />
  );
}

function BoundCodeLocalReview(props: CodeLocalReviewProps) {
  const [assessments, setAssessments] = useState<ReadonlyArray<CodeReviewFindingAssessment>>([]);
  const [target, setTarget] = useState<CodeReviewTarget>();
  const [targetNotice, setTargetNotice] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [loading, setLoading] = useState(true);
  const [refresh, setRefresh] = useState(0);
  const [checks, setChecks] = useState<CodeRepositoryTestStatus>();
  const [pullRequestReview, setPullRequestReview] = useState<PullRequestReviewThreadView>();
  const [preparing, setPreparing] = useState(false);
  const preparingRef = useRef(false);
  const owner = useRef(new AbortController());
  const identity = `${props.scope.threadId}:${props.scope.checkoutId}`;
  const current = useRef({ identity, client: props.client });
  current.current = { identity, client: props.client };
  const uuid = () => props.createUuid?.() ?? globalThis.crypto.randomUUID();
  const nextOperation = () => decodeCodeOperationId(uuid());

  useEffect(() => {
    const controller = new AbortController();
    owner.current.abort();
    owner.current = controller;
    return () => controller.abort();
  }, [identity, props.client]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    void readLocalReview(
      (signal) =>
        props.client.executeOperation(
          {
            kind: "list-review-findings",
            operationId: decodeCodeOperationId(
              props.createUuid?.() ?? globalThis.crypto.randomUUID(),
            ),
            ...props.scope,
          },
          signal,
        ),
      controller.signal,
    )
      .then((result) => {
        if (controller.signal.aborted) return;
        if (
          result.kind !== "review-findings-state" ||
          result.threadId !== props.scope.threadId ||
          result.checkoutId !== props.scope.checkoutId
        )
          throw new Error("Local findings are unavailable for this thread and checkout.");
        setAssessments(result.findings);
        if (result.truncated)
          setNotice(
            "Only the newest bounded list of findings is shown. Other findings were omitted.",
          );
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setNotice("Local findings could not be loaded. Refresh to retry.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    const readChecks = props.client.readTestStatus;
    setChecks(undefined);
    if (readChecks !== undefined)
      void readLocalReview(
        (signal) =>
          readChecks.call(props.client, props.scope.threadId, props.scope.checkoutId, signal),
        controller.signal,
      )
        .then((result) => {
          if (
            !controller.signal.aborted &&
            result.threadId === props.scope.threadId &&
            result.checkoutId === props.scope.checkoutId
          )
            setChecks(result);
        })
        .catch(() => undefined);
    const reviewClient = props.pullRequestReviewClient;
    setPullRequestReview(undefined);
    if (reviewClient !== undefined) {
      void reviewClient
        .queryThread(props.scope.threadId, controller.signal)
        .then((result) => {
          if (!controller.signal.aborted) setPullRequestReview(result);
        })
        .catch(() => undefined);
    }
    return () => controller.abort();
  }, [
    identity,
    props.client,
    props.createUuid,
    props.pullRequestReviewClient,
    refresh,
    props.refreshTick,
  ]);

  const onStatus = props.onStatus;
  const checksText =
    checks?.result === undefined
      ? "No tests run"
      : `Tests ${checks.result.state}${checks.result.state !== "completed" ? "" : ` · ${checks.result.verdict}`}`;
  const checksNote =
    checks?.result === undefined
      ? "No recorded test result is available for this thread."
      : "Latest recorded checks. This result is not bound to the displayed comparison; recheck Tests after the correction turn.";
  // A comment that is resolved or dismissed asks for nothing more.
  const findingCount = loading
    ? undefined
    : assessments.filter((item) => item.finding.state === "open").length;
  useEffect(() => {
    onStatus?.({ checks: checksText, checksNote, findings: findingCount });
  }, [onStatus, checksText, checksNote, findingCount]);

  const line = props.line;
  useEffect(() => {
    setTarget(undefined);
    setTargetNotice(undefined);
    if (line === undefined) return;
    const controller = new AbortController();
    void readLocalReview(
      (signal) =>
        props.client.executeOperation(
          decodeCodeOperationCommand({
            kind: "prepare-review-target",
            operationId: decodeCodeOperationId(
              props.createUuid?.() ?? globalThis.crypto.randomUUID(),
            ),
            ...props.scope,
            ...line,
          }),
          signal,
        ),
      controller.signal,
    )
      .then((result) => {
        if (controller.signal.aborted) return;
        if (result.kind !== "review-target-state")
          throw new Error(
            "This captured line is unavailable. Refresh the comparison and select it again.",
          );
        setTarget(result.target);
        // A line that is still what the person read needs no sentence about it.
        setTargetNotice(result.anchorState === "current" ? undefined : result.explanation);
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setTargetNotice(
            "This captured line is unavailable. Refresh the comparison and select it again. Binary files and uncaptured lines cannot receive a line finding.",
          );
      });
    return () => controller.abort();
  }, [identity, props.client, props.createUuid, line]);

  const boundedClient = {
    executeOperation: (
      command: Parameters<CheckoutThreadClient["executeOperation"]>[0],
    ): Promise<CodeOperationResult> =>
      readLocalReview(
        (signal) => props.client.executeOperation(command, signal),
        owner.current.signal,
      ),
  };
  const targetAlert =
    targetNotice === undefined ? null : (
      <OctantAlert layout="row" tone="neutral">
        {targetNotice}
        <OctantButton
          type="button"
          size="sm"
          variant="secondary"
          onClick={() => {
            setRefresh((value) => value + 1);
            props.onRefreshComparison?.();
          }}
        >
          Try again
        </OctantButton>
      </OctantAlert>
    );
  return (
    <section aria-label="Review findings and correction draft" className="code-local-review">
      {props.commentHost === undefined || targetAlert === null
        ? targetAlert
        : createPortal(targetAlert, props.commentHost)}
      <CodeReviewPane
        client={boundedClient}
        {...(props.client.repoLessonNotes === undefined
          ? {}
          : { repoLessonNotes: props.client.repoLessonNotes })}
        scope={props.scope}
        executionPolicy={props.executionPolicy}
        findings={assessments.map((item) => item.finding)}
        assessments={assessments}
        effectivePullRequestReview={pullRequestReview?.effective}
        latestPullRequestReview={pullRequestReview?.latestReview}
        createFindingId={() => decodeCodeReviewFindingId(uuid())}
        createOperationId={nextOperation}
        {...(line === undefined ? {} : { comment: line })}
        {...(props.commentHost === undefined ? {} : { commentHost: props.commentHost })}
        {...(props.onCloseComment === undefined ? {} : { onCloseComment: props.onCloseComment })}
        {...(target === undefined ||
        line === undefined ||
        target.anchor.reviewOperationId !== line.reviewOperationId ||
        target.path !== line.path ||
        target.anchor.side !== line.side ||
        target.location.kind !== "line" ||
        target.location.line !== line.line
          ? {}
          : {
              target: {
                fileId: target.fileId,
                fileDigest: target.fileDigest,
                path: target.path,
                line: target.location.line,
                anchor: target.anchor,
              },
            })}
        onFindingChanged={() => setRefresh((value) => value + 1)}
        preparingCorrection={preparing}
        onPrepareCorrection={async (findings) => {
          if (preparingRef.current) return;
          preparingRef.current = true;
          setPreparing(true);
          setNotice(undefined);
          const sameScope = () =>
            current.current.identity === identity &&
            current.current.client === props.client &&
            !owner.current.signal.aborted;
          try {
            const result = await readLocalReview(
              (signal) =>
                props.client.executeOperation(
                  decodeCodeOperationCommand({
                    kind: "prepare-review-correction",
                    operationId: nextOperation(),
                    ...props.scope,
                    findings,
                  }),
                  signal,
                ),
              owner.current.signal,
            );
            if (!sameScope()) return;
            if (
              result.kind !== "review-correction-prepared" ||
              result.prepared.threadId !== props.scope.threadId ||
              result.prepared.checkoutId !== props.scope.checkoutId
            )
              throw new Error("unavailable");
            const saved = composerThreadDrafts.appendReviewCorrection(result.prepared);
            setNotice(
              saved.status === "refused"
                ? saved.message
                : saved.status === "unpersisted"
                  ? "Added to this thread’s draft in this window, but it could not be saved. Nothing was sent or queued."
                  : "Added to this thread’s saved draft. Existing text is kept. Open its composer to edit and send when ready; nothing was sent, queued or approved.",
            );
          } catch {
            if (sameScope())
              setNotice(
                "The correction draft could not be prepared. Refresh the findings and select them again. Nothing was added or sent.",
              );
          } finally {
            preparingRef.current = false;
            if (sameScope()) setPreparing(false);
          }
        }}
      />
      {notice === undefined ? null : (
        <OctantAlert layout="row" tone="neutral">
          {notice}
        </OctantAlert>
      )}
    </section>
  );
}
