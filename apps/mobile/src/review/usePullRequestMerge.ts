import { useMemo, useState } from "react";
import {
  loadMobilePullRequestDetail,
  loadMobilePullRequestMergeState,
  mergeMobilePullRequest,
  mergeMobilePullRequestStack,
  mobilePullRequestTestSkips,
  setMobileMergeWhenReady,
  type MobilePullRequestSwitchTarget,
  type MobilePullRequestTarget,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import type {
  CodeProjectPullRequestMergeMethod,
  CodeProjectPullRequestDetailView,
  CodeProjectPullRequestDetailObserved,
} from "@octant/contracts";
import {
  gitlabMergeAvailable,
  mergeOutcomeCopy,
  mergeWhenReadyOutcomeCopy,
  reviewMobileStack,
  stackMergeOutcomeCopy,
  testSkipNotice,
  type ReviewedMobileStack,
} from "./pullRequestMergePresentation";
import { createExpoPhoneUnlockKey } from "../hosts/expoOwnerUnlockPorts";
import { phoneOwnerMergeUnlock } from "../hosts/ownerFlow";
import { mobilePinnedListenerTransport } from "../runtime/mobilePinnedListenerTransport";
import { useMobileSession } from "../session/MobileSessionContext";
import { t, tShared } from "../language/translate";

export type PullRequestMergeStep =
  | { readonly kind: "reading" }
  | {
      readonly kind: "confirm";
      readonly branches: string;
      readonly mode: "merge" | "when-ready";
      readonly skipNotice: string | undefined;
      readonly reviewed: CodeProjectPullRequestDetailObserved | undefined;
      readonly state: {
        readonly headSha: string;
        readonly baseBranch?: string;
        readonly mergeOptions?: CodeProjectPullRequestDetailObserved["mergeOptions"];
      };
    }
  | {
      readonly kind: "confirm-stack";
      readonly skipNotice: string | undefined;
      readonly reviewed: CodeProjectPullRequestDetailObserved | undefined;
      readonly bottom: MobilePullRequestSwitchTarget;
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
  readonly reviewed?: CodeProjectPullRequestDetailView | undefined;
  readonly onMerged?: () => void;
  readonly onQueued?: () => void;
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
  const [choice, setMethod] = useState<CodeProjectPullRequestMergeMethod>("squash");
  const [pending, setStep] = useState<PullRequestMergeStep>();
  const [notice, setNotice] = useState<string | undefined>();
  const { transport, target, onMerged, onMergeWhenReady } = input;
  const gitlab = target?.forge === "gitlab";
  const reviewedDetail =
    input.reviewed?.detail.state === "observed" ? input.reviewed.detail : undefined;
  // A refresh can replace the reviewed head or the permitted methods while
  // the confirmation (or its preflight read) is still open.
  const step =
    (pending?.kind === "confirm" || pending?.kind === "confirm-stack") &&
    pending.reviewed !== reviewedDetail
      ? undefined
      : pending;
  const methods = gitlab ? reviewedDetail?.mergeOptions?.methods : undefined;
  const method = methods && !methods.includes(choice) ? (methods[0] ?? choice) : choice;

  async function begin(mode: "merge" | "when-ready"): Promise<void> {
    if (transport === undefined || target === undefined) return;
    setNotice(undefined);
    setStep({ kind: "reading" });
    try {
      if (gitlab) {
        if (!input.reviewed || !reviewedDetail) {
          setStep(undefined);
          return;
        }
        const read = await loadMobilePullRequestDetail(transport, input.reviewed.query, {
          refresh: true,
        });
        const view = read.status === "ready" ? read.view : undefined;
        const detail = view?.detail;
        if (
          detail?.state !== "observed" ||
          view?.freshness.status !== "fresh" ||
          detail.url !== reviewedDetail.url ||
          detail.headSha !== reviewedDetail.headSha ||
          detail.baseBranch !== reviewedDetail.baseBranch ||
          !gitlabMergeAvailable(detail, mode) ||
          !detail.mergeOptions?.methods.includes(method) ||
          detail.mergeOptions.autoMerge === true
        ) {
          setStep(undefined);
          setNotice(
            t(
              "The merge request changed or is no longer ready. Refresh and review it before merging.",
            ),
          );
          return;
        }
        setStep({
          kind: "confirm",
          branches: `${detail.headBranch} → ${detail.baseBranch}`,
          mode,
          skipNotice: testSkipNotice(mobilePullRequestTestSkips(view)),
          reviewed: reviewedDetail,
          state: {
            headSha: detail.headSha,
            baseBranch: detail.baseBranch,
            mergeOptions: detail.mergeOptions,
          },
        });
        return;
      }
      const state = await loadMobilePullRequestMergeState(transport, target);
      if (!state.mergeable) {
        setStep(undefined);
        setNotice(
          t("Not ready to merge here: the pull request must be open, fresh, and mergeable."),
        );
        return;
      }
      setStep({
        kind: "confirm",
        branches: `${state.headBranch} → ${state.baseBranch}`,
        mode,
        reviewed: reviewedDetail,
        state: { headSha: state.headSha },
        skipNotice: testSkipNotice(state.testSkips),
      });
    } catch {
      setStep(undefined);
      setNotice(
        gitlab
          ? t("Could not read the merge request. Try again.")
          : t("Could not read the pull request from the host. Try again."),
      );
    }
  }

  async function beginStack(layers: ReadonlyArray<MobilePullRequestSwitchTarget>): Promise<void> {
    const bottom = layers[0];
    if (
      transport === undefined ||
      !target ||
      !bottom ||
      layers.length < 2 ||
      bottom.forge !== target.forge ||
      bottom.number !== target.number ||
      bottom.projectId !== target.projectId ||
      `${bottom.repositoryOwner}/${bottom.repositoryName}` !== target.baseRepository
    )
      return;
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
      const reviewed = reviewMobileStack(views, method);
      if (reviewed.status === "blocked") {
        setStep(undefined);
        setNotice(t`This stack cannot merge now: ${tShared(reviewed.reason)}`);
        return;
      }
      if (
        gitlab &&
        (views[0]?.detail.state !== "observed" ||
          views[0].detail.url !== reviewedDetail?.url ||
          reviewed.layers[0]?.headSha !== reviewedDetail?.headSha ||
          reviewed.destination !== reviewedDetail?.baseBranch)
      ) {
        setStep(undefined);
        setNotice(t("The bottom merge request changed. Refresh and review it before merging."));
        return;
      }
      const skipNotice = testSkipNotice(
        ...views.map((view) => {
          const evidence = mobilePullRequestTestSkips(view);
          return evidence && { ...evidence, layer: `${gitlab ? "!" : "#"}${view.query.number}` };
        }),
      );
      setStep({
        kind: "confirm-stack",
        stack: reviewed,
        bottom,
        reviewed: reviewedDetail,
        skipNotice,
      });
    } catch {
      setStep(undefined);
      setNotice(t("The stack could not be read from the host. Try again."));
    }
  }

  async function confirm(): Promise<void> {
    if (transport === undefined || target === undefined) return;
    if (step?.kind === "confirm-stack") {
      const { stack, bottom } = step;
      setStep({ kind: "sending" });
      try {
        const outcome = await mergeMobilePullRequestStack(
          transport,
          {
            projectId: target.projectId,
            forge: bottom.forge,
            repositoryOwner: bottom.repositoryOwner,
            repositoryName: bottom.repositoryName,
            method,
            baseBranch: stack.destination,
            items: stack.layers.map(({ number, headSha }) => ({ number, headSha })),
          },
          ownerUnlock,
        );
        setNotice(stackMergeOutcomeCopy(outcome, target.forge));
        if (
          outcome.status === "merged" ||
          (gitlab && outcome.status === "stopped" && outcome.merged.includes(target.number))
        )
          onMerged?.();
        if (
          gitlab &&
          outcome.status === "stopped" &&
          outcome.stoppedAt === target.number &&
          outcome.outcome.status === "not-landed"
        )
          input.onQueued?.();
      } catch {
        setNotice(t("The host did not answer. Check each layer before merging again."));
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
          {
            ...target,
            method,
            headSha: state.headSha,
            ...(state.baseBranch ? { baseBranch: state.baseBranch } : {}),
          },
          ownerUnlock,
        );
        setNotice(mergeOutcomeCopy(outcome, target.forge));
        if (outcome.status === "queued") input.onQueued?.();
        if (outcome.status === "merged") onMerged?.();
      } else {
        const outcome = await setMobileMergeWhenReady(
          transport,
          { ...target, enabled: true, method, headSha: state.headSha },
          ownerUnlock,
        );
        setNotice(mergeWhenReadyOutcomeCopy(outcome, target.forge));
        if (outcome.status === "applied") {
          if (outcome.view.mergeWhenReady.status === "merged") onMerged?.();
          else onMergeWhenReady?.(outcome.view.mergeWhenReady.status === "on");
        }
      }
    } catch {
      setNotice(t("The host did not answer. Check the current state before trying again."));
    } finally {
      setStep(undefined);
    }
  }

  async function turnOffMergeWhenReady(): Promise<void> {
    if (transport === undefined || target === undefined) return;
    setStep({ kind: "sending" });
    try {
      const outcome = await setMobileMergeWhenReady(transport, { ...target, enabled: false });
      setNotice(mergeWhenReadyOutcomeCopy(outcome, target.forge));
      if (outcome.status === "applied")
        onMergeWhenReady?.(outcome.view.mergeWhenReady.status === "on");
    } catch {
      setNotice(t("The host did not answer. Merge when ready may still be on."));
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
