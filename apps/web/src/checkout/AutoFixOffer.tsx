import { useEffect, useRef, useState } from "react";
import type { CheckoutThreadClient } from "@octant/client-runtime";
import { CheckoutThreadClientFailure } from "@octant/client-runtime/checkout-thread-client";
import {
  CODE_PROJECT_PULL_REQUEST_AUTO_FIX_MAX_ATTEMPTS,
  type CodeProjectPullRequestSwitchTarget,
  type ThreadId,
} from "@octant/contracts";
import { onFirstPress, preventPermissionEnter } from "../ui/base/AskAnswer";
import { OctantButton } from "../ui/base/OctantButton";
import { GitPullRequest } from "../ui/icons";
import { pullRequestControlsLoadMessage, switchRefusalCopy } from "./ProjectPullRequestSupport";

export type AutoFixOfferClient = Pick<
  CheckoutThreadClient,
  "queryProjectPullRequestSwitches" | "setProjectPullRequestAutoFix"
>;

/**
 * Starts Auto-fix on a pull request for the thread that opened it. The answer
 * is why it did not start, or nothing once it is on.
 */
export async function startAutoFix(
  client: Pick<AutoFixOfferClient, "setProjectPullRequestAutoFix">,
  target: CodeProjectPullRequestSwitchTarget,
  threadId: ThreadId,
): Promise<string | undefined> {
  const failed = "Octant could not start Auto-fix.";
  try {
    const outcome = await client.setProjectPullRequestAutoFix?.({
      kind: "enable",
      target,
      threadId,
    });
    if (outcome === undefined) return failed;
    return outcome.status === "applied" ? undefined : switchRefusalCopy("auto-fix", outcome);
  } catch (error) {
    return error instanceof CheckoutThreadClientFailure && error.category === "unauthorized"
      ? "Auto-fix can be started only from this computer's Octant window or a device you paired at Full."
      : (pullRequestControlsLoadMessage(error) ?? failed);
  }
}

export function AutoFixOffer({
  client,
  headed = false,
  target,
  threadId,
  mayStartAutoFix,
  onAnswered,
}: {
  readonly client: AutoFixOfferClient;
  /** The card has a heading with its mark, so the question stands without one. */
  readonly headed?: boolean;
  readonly target: CodeProjectPullRequestSwitchTarget;
  readonly threadId: ThreadId;
  readonly mayStartAutoFix: boolean;
  readonly onAnswered: () => Promise<boolean>;
}) {
  const { projectId, repositoryOwner, repositoryName, number } = target;
  const ref = `${repositoryOwner}/${repositoryName}#${number}`;
  const [attempts, setAttempts] = useState(CODE_PROJECT_PULL_REQUEST_AUTO_FIX_MAX_ATTEMPTS);
  const [state, setState] = useState<"reading" | "off" | "on" | "started">("reading");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();
  const running = useRef(false);
  const read = client.queryProjectPullRequestSwitches;
  const enable = client.setProjectPullRequestAutoFix;

  useEffect(() => {
    let live = true;
    async function load() {
      try {
        const view = await read?.({ projectId, repositoryOwner, repositoryName, number });
        if (!live) return;
        setAttempts(view?.autoFixAttempts ?? CODE_PROJECT_PULL_REQUEST_AUTO_FIX_MAX_ATTEMPTS);
        setState(view?.autoFix.status === "on" ? "on" : "off");
      } catch {
        // The host validates a start even when its initial switch read failed.
        if (live) setState("off");
      }
    }
    // Wait until this mount survives Strict Mode's setup/cleanup pass.
    queueMicrotask(() => {
      if (live) void load();
    });
    return () => {
      live = false;
    };
  }, [read, projectId, repositoryOwner, repositoryName, number]);

  async function answer(start: boolean) {
    if (running.current || !mayStartAutoFix || !enable || state !== "off") return;
    running.current = true;
    setBusy(true);
    setMessage(undefined);
    try {
      if (start) {
        const refusal = await startAutoFix(client, target, threadId);
        if (refusal !== undefined) {
          setMessage(refusal);
          return;
        }
        setState("started");
      }
      if (!(await onAnswered().catch(() => false)))
        setMessage("Octant could not dismiss the offer.");
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  if (state === "on" || state === "started")
    return (
      <div className="reply-card__row">
        <span role="status">
          {state === "on" ? (
            <>Auto-fix is on for #{number}.</>
          ) : (
            <>
              Auto-fix is on for {ref}. {message}
            </>
          )}
        </span>
      </div>
    );
  return (
    <>
      <p className="reply-card__head">
        {headed ? null : <GitPullRequest aria-hidden="true" size={16} />}
        <strong className="reply-card__title">Watch #{number} and fix failing checks?</strong>
      </p>
      <div className="reply-card__body">
        <p>
          Auto-fix wakes this thread when a required check fails, a review thread opens or the
          branch conflicts with its base, at most {attempts} times for each failure. You can turn it
          off from the pull request.
        </p>
        {!mayStartAutoFix || !enable ? (
          <p>Start it from this computer's Octant window or a device you paired at Full.</p>
        ) : null}
        {message && <p role="status">{message}</p>}
      </div>
      {!mayStartAutoFix || !enable || state === "reading" ? null : (
        <div className="reply-card__foot">
          <OctantButton
            type="button"
            variant="ghost"
            aria-label={`Not now for ${ref}`}
            disabled={busy}
            onClick={onFirstPress(() => void answer(false))}
          >
            Not now
          </OctantButton>
          <OctantButton
            type="button"
            variant="secondary"
            aria-label={`Start Auto-fix for ${ref}`}
            disabled={busy}
            onKeyDown={preventPermissionEnter}
            onClick={onFirstPress(() => void answer(true))}
          >
            Start Auto-fix
          </OctantButton>
        </div>
      )}
    </>
  );
}
