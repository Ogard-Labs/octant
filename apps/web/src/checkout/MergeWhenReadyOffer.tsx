import { useState } from "react";
import type { CheckoutThreadClient } from "@octant/client-runtime";
import type { CodeProjectPullRequestSwitchTarget } from "@octant/contracts";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { useMergeConfirmationSkips } from "./mergeConfirmationSkips";
import { NewTestSkipNotice } from "./NewTestSkipNotice";
import { pullRequestControlsLoadMessage, switchRefusalCopy } from "./ProjectPullRequestSupport";

export type MergeWhenReadyOfferClient = Pick<
  CheckoutThreadClient,
  | "queryProjectPullRequestDetail"
  | "refreshProjectPullRequestDetail"
  | "setProjectPullRequestMergeWhenReady"
>;

/**
 * The follow-up's offer on a linked issue's open pull request: the person
 * turns on Merge when ready, for the head Octant reads at the moment they
 * confirm. GitHub merges it once its checks pass; nothing here merges.
 */
export function MergeWhenReadyOffer(props: {
  readonly client: MergeWhenReadyOfferClient;
  readonly target: CodeProjectPullRequestSwitchTarget;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();
  const [done, setDone] = useState(false);
  const { readCached, evidence, clear } = useMergeConfirmationSkips(props.target);
  const turnOn = props.client.setProjectPullRequestMergeWhenReady;
  if (turnOn === undefined) return null;
  const ref = `${props.target.repositoryOwner}/${props.target.repositoryName}#${String(props.target.number)}`;

  function close() {
    clear();
    setOpen(false);
  }

  async function confirm(): Promise<void> {
    if (busy || turnOn === undefined) return;
    setBusy(true);
    try {
      // A pull request the thread just opened has no cached detail yet, as the
      // review page would have read it; the offer reads it from GitHub then.
      const cached = (await props.client.queryProjectPullRequestDetail(props.target)).detail;
      const detail =
        cached.state === "observed" && cached.headSha !== ""
          ? cached
          : (await props.client.refreshProjectPullRequestDetail(props.target)).detail;
      if (detail.state !== "observed" || detail.headSha === "") {
        setMessage("Refresh the pull request to read its head first.");
        return;
      }
      const outcome = await turnOn({
        kind: "enable",
        target: props.target,
        headSha: detail.headSha,
      });
      if (outcome.status === "applied") {
        setDone(true);
        setMessage(`Merge when ready is on for ${ref}.`);
      } else {
        setMessage(switchRefusalCopy("merge-when-ready", outcome));
      }
    } catch (error) {
      setMessage(
        pullRequestControlsLoadMessage(error) ?? "Octant could not turn on Merge when ready.",
      );
    } finally {
      setBusy(false);
      close();
    }
  }

  return (
    <>
      <OctantButton
        aria-label={`Merge ${ref} when ready`}
        disabled={done || busy}
        onClick={() => {
          setOpen(true);
          void readCached(props.client);
        }}
        size="sm"
        type="button"
        variant="secondary"
      >
        Merge when ready…
      </OctantButton>
      {message === undefined ? null : <p role="status">{message}</p>}
      {open ? (
        <OctantConfirmDialog
          confirmLabel="Merge when ready"
          details={
            evidence && <NewTestSkipNotice skips={evidence.skips} truncated={evidence.truncated} />
          }
          onCancel={close}
          onConfirm={() => void confirm()}
          pending={busy}
          title={`Merge ${ref} when ready?`}
        >
          GitHub merges the pull request at its current head once its required checks and reviews
          pass. You can turn it off from the pull request.
          {evidence && (
            <>
              {" "}
              The cached diff is for <code>{evidence.headSha.slice(0, 7)}</code>.
            </>
          )}
        </OctantConfirmDialog>
      ) : null}
    </>
  );
}
