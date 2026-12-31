import { OctantEmpty } from "../ui/base/OctantEmpty";
import { useEffect, useRef, useState } from "react";
import type { CheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import type { ThreadId } from "@octant/contracts/thread-id";
import { decodeCodeRelativePath, type CodeCheckoutId } from "@octant/contracts/checkout-threads";
import type { CodeProviderFileReviewRead } from "@octant/contracts/code-provider-file-review";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantAlert } from "../ui/base/OctantAlert";
import { MonacoDiffAdapter } from "./MonacoDiffAdapter";
import type { MonacoDiffRuntime } from "./MonacoEditorAdapter";
import { OctantCollapsible } from "../ui/base/OctantCollapsible";

type Reader = NonNullable<CheckoutThreadClient["readProviderFileReview"]>;
const refusal: Readonly<
  Record<Extract<CodeProviderFileReviewRead, { status: "refused" }>["reason"], string>
> = {
  unsupported: "This provider runtime does not support checkpoint reads.",
  "no-session": "This thread has no saved provider session to read.",
  "turn-running": "The provider session is busy. Try again when it finishes.",
  stale: "The session, file or access changed. Read the checkpoint again.",
  unavailable: "The provider could not confirm the request. Check the file before retrying.",
  malformed: "The provider returned an unreadable checkpoint.",
  "too-large": "This checkpoint exceeds the readable size limit.",
  "path-refused": "This file is outside the session's readable files.",
  unauthorized: "Access to this checkpoint is no longer available.",
  "cold-unavailable":
    "This session no longer has a live checkpoint. You can still review the Git diff.",
  cancelled: "The checkpoint request was cancelled.",
  timeout: "The checkpoint request timed out. Check the file before retrying.",
};

export function CodeProviderFileReview(props: {
  readonly read: Reader;
  readonly decide?: NonNullable<CheckoutThreadClient["decideProviderFileReview"]>;
  readonly onRevert?: () => void;
  readonly threadId: ThreadId;
  readonly checkoutId: CodeCheckoutId;
  readonly path: string;
  readonly onClose: () => void;
  readonly loadRuntime?: () => Promise<MonacoDiffRuntime>;
}) {
  const [result, setResult] = useState<
    | Exclude<CodeProviderFileReviewRead, { status: "available" }>
    | { status: "applied"; decision: "approve" | "revert"; saved: boolean }
  >();
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [previewReady, setPreviewReady] = useState(false);
  const action = useRef<AbortController | undefined>(undefined);
  const [scopeId, setScopeId] = useState<string>();
  const [revision, setRevision] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setResult(undefined);
    setConfirming(false);
    setPending(false);
    let path;
    try {
      path = decodeCodeRelativePath(props.path);
    } catch {
      setResult({ status: "refused", reason: "path-refused" });
      return;
    }
    void props
      .read(
        {
          kind: "file",
          threadId: props.threadId,
          checkoutId: props.checkoutId,
          path,
          ...(scopeId === undefined ? {} : { scopeId }),
        },
        controller.signal,
      )
      .then((answer) => {
        if (active && !controller.signal.aborted)
          setResult(
            answer.status === "available"
              ? { status: "refused", reason: "malformed" }
              : answer.status === "ready" && answer.file.path !== props.path
                ? { status: "refused", reason: "stale" }
                : answer,
          );
      })
      .catch(() => {
        if (active && !controller.signal.aborted)
          setResult({ status: "refused", reason: "unavailable" });
      });
    return () => {
      active = false;
      controller.abort();
      action.current?.abort();
      action.current = undefined;
    };
  }, [props.read, props.threadId, props.checkoutId, props.path, scopeId, revision]);
  const comparison = result?.status === "ready" ? result.file.comparison : undefined;
  const saved =
    result?.status === "ready" &&
    result.file.scopes.some(
      (scope) => scope.id === comparison?.scopeId && scope.source === "checkout-turn",
    );
  const canDecide =
    previewReady &&
    props.decide !== undefined &&
    result?.status === "ready" &&
    result.revision !== undefined &&
    comparison !== undefined &&
    comparison.change !== "opaque" &&
    result.file.scopes.some(
      (scope) => scope.id === comparison.scopeId && scope.source !== "manual-edit",
    );
  async function decide(decision: "approve" | "revert") {
    if (
      !canDecide ||
      !props.decide ||
      !comparison ||
      result?.status !== "ready" ||
      !result.revision ||
      action.current
    )
      return;
    const controller = new AbortController();
    action.current = controller;
    setPending(true);
    try {
      const response = await props.decide(
        {
          kind: "decide",
          threadId: props.threadId,
          checkoutId: props.checkoutId,
          path: decodeCodeRelativePath(props.path),
          scopeId: comparison.scopeId,
          revision: result.revision,
          decision,
        },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      setResult(response.status === "applied" ? { status: "applied", decision, saved } : response);
      if (response.status === "applied" && decision === "revert") props.onRevert?.();
    } catch {
      if (!controller.signal.aborted) setResult({ status: "refused", reason: "unavailable" });
    } finally {
      if (!controller.signal.aborted) {
        action.current = undefined;
        setConfirming(false);
        setPending(false);
      }
    }
  }
  return (
    <section
      className="code-provider-file-review"
      aria-label={`Provider checkpoint for ${props.path}`}
    >
      <header>
        <h2 ref={heading} tabIndex={-1}>
          {saved ? "Saved checkout comparison" : "Provider checkpoint"} · {props.path}
        </h2>
        <OctantButton
          type="button"
          size="sm"
          variant="ghost"
          disabled={pending}
          onClick={props.onClose}
        >
          Close checkpoint
        </OctantButton>
      </header>
      {saved ? (
        <p>
          These changes were saved during the turn and can include other writers. Reviewing them
          here only updates Octant.
        </p>
      ) : (
        <p>Compare this edit with the file before the selected turn.</p>
      )}
      {saved && result?.status === "ready" && result.reviewed ? (
        <p role="status">Marked reviewed in Octant.</p>
      ) : null}
      {saved && result?.status === "ready" && !result.reviewed && !result.revision ? (
        <p role="status">
          Check the current file and your write access. This comparison is read-only.
        </p>
      ) : null}
      {result === undefined ? (
        <OctantEmpty state="loading" title="Reading provider checkpoint" />
      ) : result.status === "refused" || result.status === "applied" ? (
        <OctantAlert
          tone={result.status === "applied" ? "success" : "warning"}
          action={
            <OctantButton
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => {
                setScopeId(undefined);
                setRevision((value) => value + 1);
              }}
            >
              Read again
            </OctantButton>
          }
        >
          {result.status === "refused"
            ? refusal[result.reason]
            : result.decision === "approve"
              ? result.saved
                ? "Marked reviewed in Octant."
                : "Edit approved in the provider session."
              : "Edit reverted in the checkout."}
        </OctantAlert>
      ) : (
        <>
          {result.file.scopes.length === 0 ? (
            <p role="status">
              No recorded edit scopes for this file. The session checkpoint is available below.
            </p>
          ) : (
            <OctantSelectField
              aria-label="Provider edit scope"
              options={result.file.scopes}
              disabled={pending}
              value={comparison?.scopeId ?? ""}
              onValueChange={setScopeId}
            />
          )}
          {comparison === undefined ? null : comparison.change === "opaque" ? (
            <p role="status">This scope has no readable text comparison.</p>
          ) : (
            <div className="code-provider-file-review__comparison">
              <MonacoDiffAdapter
                ariaLabel={`Provider scope for ${props.path}`}
                modelUriBase={`octant-code://${props.checkoutId}/provider-review/${props.threadId}/${encodeURIComponent(props.path)}/${encodeURIComponent(comparison.scopeId)}`}
                language="plaintext"
                original={comparison.before}
                modified={comparison.after}
                renderSideBySide={false}
                ignoreTrimWhitespace={false}
                onReadyChange={setPreviewReady}
                {...(props.loadRuntime === undefined ? {} : { loadRuntime: props.loadRuntime })}
              />
            </div>
          )}
          {canDecide ? (
            <div className="code-provider-file-review__actions">
              <OctantButton
                type="button"
                size="sm"
                disabled={pending}
                onClick={() => void decide("approve")}
              >
                {saved ? "Mark reviewed" : "Approve edit"}
              </OctantButton>
              <OctantButton
                type="button"
                size="sm"
                variant="secondary"
                disabled={pending}
                onClick={() => setConfirming(true)}
              >
                Revert edit
              </OctantButton>
            </div>
          ) : null}
          <OctantDialogPresence>
            {canDecide && confirming ? (
              <OctantConfirmDialog
                title={saved ? "Revert saved changes?" : "Revert provider edit?"}
                confirmLabel={saved ? "Revert changes" : "Revert edit"}
                destructive
                pending={pending}
                onCancel={() => setConfirming(false)}
                onConfirm={() => void decide("revert")}
              >
                {comparison?.change === "created" ? "Delete" : "Restore"} {props.path} in the
                checkout?{" "}
                {saved
                  ? "This reverses all changes to this file during the selected turn, including edits by other writers."
                  : "This undoes the selected provider edit and cannot be undone."}
              </OctantConfirmDialog>
            ) : null}
          </OctantDialogPresence>
          <OctantCollapsible summary={saved ? "File before this turn" : "Session checkpoint"}>
            {result.file.checkpoint.length === 0 ? (
              <p>The checkpoint is empty.</p>
            ) : (
              <pre>{result.file.checkpoint}</pre>
            )}
          </OctantCollapsible>
          {result.file.anchors.length === 0 ? null : (
            <p className="code-provider-file-review__anchors">
              Scope anchors:{" "}
              {result.file.anchors.map((anchor) => `${anchor.side} line ${anchor.line}`).join(", ")}
            </p>
          )}
        </>
      )}
    </section>
  );
}
