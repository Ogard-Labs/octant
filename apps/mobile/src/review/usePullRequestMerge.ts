import { useMemo, useState } from "react";
import {
  loadMobilePullRequestDetail,
  loadMobilePullRequestMergeState,
  mergeMobilePullRequest,
  mergeMobilePullRequestStack,
  setMobileMergeWhenReady,
  type MobilePullRequestMergeState,
  type MobilePullRequestSwitchTarget,
  type MobilePullRequestTarget,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import type { CodeProjectPullRequestMergeMethod } from "@octant/contracts";
import {
  mergeOutcomeCopy,
  mergeWhenReadyOutcomeCopy,
  reviewMobileStack,
  stackMergeOutcomeCopy,
  type ReviewedMobileStack,
} from "./pullRequestMergePresentation";
import { createExpoPhoneUnlockKey } from "../hosts/expoOwnerUnlockPorts";
import { phoneOwnerMergeUnlock } from "../hosts/ownerFlow";
import { mobilePinnedListenerTransport } from "../runtime/mobilePinnedListenerTransport";
import { useMobileSession } from "../session/MobileSessionContext";

export type PullRequestMergeStep =
  | { readonly kind: "reading" }
  | {
      readonly kind: "confirm";
      readonly mode: "merge" | "when-ready";
      readonly state: MobilePullRequestMergeState;
    }
  | {
      readonly kind: "confirm-stack";
      readonly stack: Extract<ReviewedMobileStack, { readonly status: "ready" }>;
    }
  | { readonly kind: "sending" }
  | undefined;

/**
 * The phone's merge, Merge when ready, and Merge stack, wherever a pull
 * request is shown: it re-reads the pull request (or every layer of the stack)
 * first, so the head the person confirms is one the host has just seen, and
 * the confirm sends that head and nothing older.
 */
export function usePullRequestMerge(input: {
  readonly transport: MobileRemoteTransport | undefined;
  readonly target: MobilePullRequestTarget | undefined;
  readonly onMerged?: () => void;
  /** The computer turned Merge when ready on or off, as it now says. */
  readonly onMergeWhenReady?: (on: boolean) => void;
}) {
  const { deviceKeyStore, guestHubStore } = useMobileSession();
  // A host may ask a paired phone's merge for an owner unlock first; this phone
  // gives it only if it is an owner of that host, asking the person once.
  const ownerUnlock = useMemo(() => {
    const unlockKey = createExpoPhoneUnlockKey();
    return unlockKey === undefined
      ? undefined
      : phoneOwnerMergeUnlock({
          guestHubStore,
          deviceKeyStore,
          transport: mobilePinnedListenerTransport,
          unlockKey,
        });
  }, [deviceKeyStore, guestHubStore]);
  const [method, setMethod] = useState<CodeProjectPullRequestMergeMethod>("squash");
  const [step, setStep] = useState<PullRequestMergeStep>();
  const [notice, setNotice] = useState<string | undefined>();
  const { transport, target, onMerged, onMergeWhenReady } = input;

  async function begin(mode: "merge" | "when-ready"): Promise<void> {
    if (transport === undefined || target === undefined) return;
    setNotice(undefined);
    setStep({ kind: "reading" });
    try {
      const state = await loadMobilePullRequestMergeState(transport, target);
      if (!state.mergeable) {
        setStep(undefined);
        setNotice("Not ready to merge here: the pull request must be open, fresh, and mergeable.");
        return;
      }
      setStep({ kind: "confirm", mode, state });
    } catch {
      setStep(undefined);
      setNotice("Could not read the pull request from the host. Try again.");
    }
  }

  async function beginStack(layers: ReadonlyArray<MobilePullRequestSwitchTarget>): Promise<void> {
    if (transport === undefined || layers.length < 2) return;
    setNotice(undefined);
    setStep({ kind: "reading" });
    try {
      const reads = await Promise.all(
        layers.map((layer) => loadMobilePullRequestDetail(transport, layer, { refresh: true })),
      );
      const failed = reads.find((read) => read.status !== "ready");
      if (failed !== undefined) {
        setStep(undefined);
        setNotice(failed.message);
        return;
      }
      const views = reads.flatMap((read) => (read.status === "ready" ? [read.view] : []));
      const reviewed = reviewMobileStack(views);
      if (reviewed.status === "blocked") {
        setStep(undefined);
        setNotice(`This stack cannot merge now: ${reviewed.reason}`);
        return;
      }
      setStep({ kind: "confirm-stack", stack: reviewed });
    } catch {
      setStep(undefined);
      setNotice("The stack could not be read from the host. Try again.");
    }
  }

  async function confirm(): Promise<void> {
    if (transport === undefined || target === undefined) return;
    if (step?.kind === "confirm-stack") {
      const { stack } = step;
      const [owner, name, ...rest] = target.baseRepository.split("/");
      if (owner === undefined || name === undefined || rest.length > 0) {
        setStep(undefined);
        setNotice("The stack's repository is unreadable.");
        return;
      }
      setStep({ kind: "sending" });
      try {
        const outcome = await mergeMobilePullRequestStack(
          transport,
          {
            projectId: target.projectId,
            repositoryOwner: owner,
            repositoryName: name,
            method,
            baseBranch: stack.destination,
            items: stack.layers.map(({ number, headSha }) => ({ number, headSha })),
          },
          ownerUnlock,
        );
        setNotice(stackMergeOutcomeCopy(outcome));
        if (outcome.status === "merged") onMerged?.();
      } catch {
        setNotice("The host did not answer. Check each layer before merging again.");
      } finally {
        setStep(undefined);
      }
      return;
    }
    if (step?.kind !== "confirm") return;
    const { mode, state } = step;
    setStep({ kind: "sending" });
    try {
      if (mode === "merge") {
        const outcome = await mergeMobilePullRequest(
          transport,
          { ...target, method, headSha: state.headSha },
          ownerUnlock,
        );
        setNotice(mergeOutcomeCopy(outcome));
        if (outcome.status === "merged") onMerged?.();
      } else {
        const outcome = await setMobileMergeWhenReady(
          transport,
          { ...target, enabled: true, method, headSha: state.headSha },
          ownerUnlock,
        );
        setNotice(mergeWhenReadyOutcomeCopy(outcome));
        if (outcome.status === "applied")
          onMergeWhenReady?.(outcome.view.mergeWhenReady.status === "on");
      }
    } catch {
      setNotice("The host did not answer. Nothing was confirmed; check the pull request.");
    } finally {
      setStep(undefined);
    }
  }

  async function turnOffMergeWhenReady(): Promise<void> {
    if (transport === undefined || target === undefined) return;
    setStep({ kind: "sending" });
    try {
      const outcome = await setMobileMergeWhenReady(transport, { ...target, enabled: false });
      setNotice(mergeWhenReadyOutcomeCopy(outcome));
      if (outcome.status === "applied")
        onMergeWhenReady?.(outcome.view.mergeWhenReady.status === "on");
    } catch {
      setNotice("The host did not answer. Merge when ready may still be on.");
    } finally {
      setStep(undefined);
    }
  }

  return {
    method,
    setMethod,
    step,
    notice,
    begin,
    beginStack,
    confirm,
    cancel: () => setStep(undefined),
    turnOffMergeWhenReady,
  };
}
