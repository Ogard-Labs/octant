import "./project-pull-request-stack.css";
import type { OwnerUnlockNotGiven } from "@octant/client-runtime";
import {
  MAX_CODE_PROJECT_PULL_REQUEST_STACK_MERGE,
  type CodeProjectPullRequestDetailView,
  type CodeProjectPullRequestForge,
  type CodeProjectPullRequestMergeMethod,
  type CodeProjectPullRequestRow,
  type CodeProjectPullRequestStackMergeOutcome,
  type CodeProjectPullRequestStackRebaseOutcome,
} from "@octant/contracts";
import { useEffect, useRef, useState } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { useDiffDisplay } from "./diffDisplayMask";
import { mergeConfirmationSkips, type MergeConfirmationSkips } from "./mergeConfirmationSkips";
import { NewTestSkipNotice } from "./NewTestSkipNotice";
import { pullRequestRowStateMark } from "./pullRequestState";
import {
  reviewStack,
  stackMergeOutcomeCopy,
  stackRebaseOutcomeCopy,
  type ReviewedStack,
  type ReviewedStackLayer,
} from "./pullRequestStack";
import { stackJoin } from "./stackPlace";

const METHOD_WORDS: Readonly<Record<CodeProjectPullRequestMergeMethod, string>> = {
  merge: "a merge commit each",
  squash: "squash and merge",
  rebase: "rebase and merge",
};

export interface StackMergeResult {
  readonly text: string;
  readonly merged: boolean;
}

export interface ProjectPullRequestStackProps {
  /** Bottom first, two or more, with the open pull request among them. */
  readonly layers: ReadonlyArray<CodeProjectPullRequestRow>;
  readonly number: number;
  readonly method: CodeProjectPullRequestMergeMethod;
  /**
   * Open pull requests based on one of the layers' branches that are not
   * layers themselves. A rebase moves their base, so the confirmation names them.
   */
  readonly outsideChildren?: ReadonlyArray<CodeProjectPullRequestRow>;
  /** The snapshot was cut at its bound, so a layer may be missing from it. */
  readonly partial: boolean;
  /** Reads one layer from GitHub, so the confirmation names the head it would merge. */
  readonly readLayer: (
    layer: CodeProjectPullRequestRow,
  ) => Promise<CodeProjectPullRequestDetailView>;
  /** Absent where the host merges no stack. */
  readonly onMergeStack?:
    | ((
        method: CodeProjectPullRequestMergeMethod,
        stack: {
          readonly layers: ReadonlyArray<ReviewedStackLayer>;
          readonly destination: string;
        },
      ) => Promise<CodeProjectPullRequestStackMergeOutcome | OwnerUnlockNotGiven>)
    | undefined;
  /**
   * Absent where the host rebases no stack. Rebasing moves every layer onto
   * the one below and force-pushes each under a lease on the head confirmed.
   */
  readonly onRebaseStack?:
    | ((stack: {
        readonly layers: ReadonlyArray<ReviewedStackLayer>;
        readonly destination: string;
      }) => Promise<CodeProjectPullRequestStackRebaseOutcome>)
    | undefined;
  /**
   * Told what landed and why it stopped. The stack may be gone once the review
   * is read again, so the result is the review's to show, not this section's.
   */
  readonly onSettled: (result: StackMergeResult) => void;
  /** Set for a stack of GitLab merge requests, each written `!12`. */
  readonly forge?: CodeProjectPullRequestForge;
}

type StackAction = "merge" | "rebase";

type MergeState =
  | { readonly step: "idle" }
  | { readonly step: "reading"; readonly action: StackAction }
  | {
      readonly step: "reviewed";
      readonly action: StackAction;
      readonly stack: ReviewedStack;
      readonly findings?: ReadonlyArray<MergeConfirmationSkips | undefined>;
    }
  | {
      readonly step: "merging";
      readonly action: StackAction;
      /** What was sent: the page's method menu stays open to change meanwhile. */
      readonly method: CodeProjectPullRequestMergeMethod;
      readonly stack: Extract<ReviewedStack, { readonly status: "ready" }>;
    };

/**
 * The stack a pull request belongs to, bottom first, and on its bottom layer
 * the one step that lands all of it. Merging reads every layer again first: the
 * list is a cached snapshot, and a person confirms heads, not a remembered order.
 */
export function ProjectPullRequestStack(props: ProjectPullRequestStackProps) {
  const display = useDiffDisplay();
  const [state, setState] = useState<MergeState>({ step: "idle" });
  const cancelButton = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef<HTMLButtonElement>(null);
  const { layers } = props;
  const bottom = layers[0];
  const isBottom = bottom?.number === props.number;
  const tooLong = layers.length > MAX_CODE_PROJECT_PULL_REQUEST_STACK_MERGE;
  const gitlab = props.forge === "gitlab";
  const sign = gitlab ? "!" : "#";
  const noun = gitlab ? "merge requests" : "pull requests";

  useEffect(() => {
    if (state.step === "reviewed") cancelButton.current?.focus();
    if (state.step === "idle") {
      restoreFocus.current?.focus();
      restoreFocus.current = null;
    }
  }, [state.step]);

  if (bottom === undefined) return null;

  async function review(action: StackAction): Promise<void> {
    setState({ step: "reading", action });
    try {
      const views = await Promise.all(layers.map((layer) => props.readLayer(layer)));
      const stack = reviewStack(views, action, props.forge);
      const findings =
        action === "merge" && stack.status === "ready"
          ? views.map((view, index) => {
              const layer = layers[index];
              return layer && mergeConfirmationSkips(view, layer, display);
            })
          : [];
      setState({ step: "reviewed", action, stack, findings });
    } catch {
      setState({
        step: "reviewed",
        action,
        stack: {
          status: "blocked",
          reason: gitlab
            ? "The stack could not be read from GitLab."
            : "The stack could not be read from GitHub.",
        },
      });
    }
  }

  function cancel(): void {
    // The trigger stays disabled until React removes the confirmation.
    // Save the actual button before the shared ref switches back to Merge.
    restoreFocus.current = opener.current;
    setState({ step: "idle" });
  }

  async function confirm(
    action: StackAction,
    stack: Extract<ReviewedStack, { readonly status: "ready" }>,
  ): Promise<void> {
    const { method } = props;
    let result: StackMergeResult;
    if (action === "rebase") {
      if (props.onRebaseStack === undefined) return;
      setState({ step: "merging", action, method, stack });
      try {
        const outcome = await props.onRebaseStack(stack);
        result = {
          text: stackRebaseOutcomeCopy(outcome),
          merged: outcome.status === "rebased" || outcome.status === "up-to-date",
        };
      } catch {
        // The request may have reached the host, so it is not said that nothing moved.
        result = {
          text: "This computer did not answer. Check each layer before rebasing again.",
          merged: false,
        };
      }
      setState({ step: "idle" });
      props.onSettled(result);
      return;
    }
    if (props.onMergeStack === undefined) return;
    setState({ step: "merging", action, method, stack });
    try {
      const outcome = await props.onMergeStack(method, stack);
      result = {
        text: stackMergeOutcomeCopy(outcome, props.forge),
        merged: outcome.status === "merged",
      };
    } catch {
      // The request may have reached the host, so it is not said that nothing merged.
      result = {
        text: "This computer did not answer. Check each layer before merging again.",
        merged: false,
      };
    }
    setState({ step: "idle" });
    props.onSettled(result);
  }

  const items = layers.map((layer, index) => ({
    identity: layer,
    stack: {
      position: index + 1,
      size: layers.length,
      ...(index === 0 ? {} : { parent: layers[index - 1]?.number }),
    },
  }));
  const open = state.step === "reviewed" || state.step === "merging" ? state.stack : undefined;
  const merging = state.step === "merging";
  const method = state.step === "merging" ? state.method : props.method;
  const action = state.step === "idle" ? undefined : state.action;
  const busy = state.step === "reading" || merging || open !== undefined;

  return (
    <section aria-label="Stack" className="pr-detail__group code-pr-stack">
      <h2 className="oct-nav-group">Stack of {layers.length}</h2>
      <ol className="code-pr-stack__list">
        {layers.map((layer, index) => {
          const mark = pullRequestRowStateMark(layer);
          return (
            <li
              aria-current={layer.number === props.number ? "true" : undefined}
              className="code-pr-stack__layer"
              data-stack-join={stackJoin(items, index)}
              key={layer.number}
            >
              <span
                aria-label={mark.label}
                className="code-pr-stack__state"
                data-pr-state={mark.tone}
                role="img"
              >
                <mark.Icon aria-hidden="true" size={16} />
              </span>
              <span className="code-pr-stack__number" data-forge-state={mark.tone}>
                {sign}
                {layer.number}
              </span>
              <span className="code-pr-stack__title" title={layer.title}>
                {layer.title}
              </span>
            </li>
          );
        })}
      </ol>
      {props.partial ? (
        <p className="code-pr-stack__note">
          The list is cut at its limit, so this stack may have more layers.
        </p>
      ) : null}
      {props.onMergeStack === undefined ? null : !isBottom ? (
        <p className="code-pr-stack__note">
          Merge the stack from its bottom, {sign}
          {bottom.number}.
        </p>
      ) : tooLong ? (
        <p className="code-pr-stack__note">
          A stack merges up to {MAX_CODE_PROJECT_PULL_REQUEST_STACK_MERGE} layers in one step.
        </p>
      ) : null}
      {(props.onMergeStack === undefined || !isBottom || tooLong) &&
      props.onRebaseStack === undefined ? null : (
        <div className="code-pr-stack__actions">
          {props.onMergeStack === undefined || !isBottom || tooLong ? null : (
            <OctantButton
              disabled={busy}
              onClick={() => void review("merge")}
              ref={action === "rebase" ? undefined : opener}
              size="sm"
              type="button"
              variant="secondary"
            >
              {action !== "merge"
                ? "Merge stack"
                : state.step === "reading"
                  ? "Reading the stack…"
                  : merging
                    ? "Merging…"
                    : "Merge stack"}
            </OctantButton>
          )}
          {props.onRebaseStack === undefined ? null : (
            <OctantButton
              disabled={busy}
              onClick={() => void review("rebase")}
              ref={action === "rebase" ? opener : undefined}
              size="sm"
              type="button"
              variant="secondary"
            >
              {action !== "rebase"
                ? "Rebase stack"
                : state.step === "reading"
                  ? "Reading the stack…"
                  : merging
                    ? "Rebasing…"
                    : "Rebase stack"}
            </OctantButton>
          )}
        </div>
      )}
      {open === undefined ? null : (
        <div
          aria-label={action === "rebase" ? "Confirm stack rebase" : "Confirm stack merge"}
          className="code-pr-review__merge-confirmation octant-card"
          onKeyDown={(event) => {
            if (event.key === "Escape" && !merging) {
              event.preventDefault();
              event.stopPropagation();
              cancel();
            }
          }}
          role="region"
        >
          {open.status === "blocked" ? (
            <>
              <strong>
                {action === "rebase"
                  ? "This stack cannot be rebased now"
                  : "This stack cannot merge now"}
              </strong>
              <p>{open.reason}</p>
            </>
          ) : action === "rebase" ? (
            <>
              <strong>
                Rebase {open.layers.length} pull requests onto {open.destination}?
              </strong>
              <ol className="code-pr-stack__heads">
                {open.layers.map((layer) => (
                  <li key={layer.number}>
                    #{layer.number} <code>{layer.headSha.slice(0, 7)}</code>
                  </li>
                ))}
              </ol>
              <p>
                Octant rebases each layer onto the one below, the bottom onto {open.destination},
                outside your checkouts, then force-pushes every branch only if it is still at the
                head shown. A conflict pushes nothing. A thread checkout on one of these branches is
                left as it is, to pull afterwards.
              </p>
              {(props.outsideChildren ?? []).length === 0 ? null : (
                <p>
                  Also based on a layer, and not rebased:{" "}
                  {(props.outsideChildren ?? [])
                    .map((child) => `#${String(child.number)} on ${child.baseBranch}`)
                    .join(", ")}
                  . Their base branch moves under them.
                </p>
              )}
            </>
          ) : (
            <>
              <strong>
                Merge {open.layers.length} {noun} into {open.destination}?
              </strong>
              <ol className="code-pr-stack__heads">
                {open.layers.map((layer, index) => {
                  const evidence = state.step === "reviewed" ? state.findings?.[index] : undefined;
                  return (
                    <li key={layer.number}>
                      {sign}
                      {layer.number} <code>{layer.headSha.slice(0, 7)}</code>
                      {evidence?.display === display && (
                        <NewTestSkipNotice skips={evidence.skips} truncated={evidence.truncated} />
                      )}
                    </li>
                  );
                })}
              </ol>
              <p>
                They merge bottom first, with {METHOD_WORDS[method]}. Octant points each next layer
                at {open.destination}, and stops at the first that changed since this reading or
                does not merge; those before it stay merged.
              </p>
              {method === "merge" ? null : (
                <p>
                  This method rewrites commits, so a layer that changes the same lines as the one
                  below it can conflict once that one lands. A merge commit avoids that.
                </p>
              )}
            </>
          )}
          <div className="code-pr-review__actions">
            <OctantButton
              disabled={merging}
              onClick={cancel}
              ref={cancelButton}
              size="sm"
              type="button"
              variant="ghost"
            >
              {open.status === "blocked" ? "Close" : "Cancel"}
            </OctantButton>
            {open.status === "blocked" ? null : (
              <OctantButton
                disabled={merging}
                onClick={() => void confirm(action ?? "merge", open)}
                size="sm"
                type="button"
                variant="destructive"
              >
                {action === "rebase" ? "Confirm stack rebase" : "Confirm stack merge"}
              </OctantButton>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
