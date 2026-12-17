import type { ScriptedWorkflowRouteRevisionAnswer } from "@octant/contracts/scripted-workflow-routes";
import { useState } from "react";
import { OctantAlert } from "../../ui/base/OctantAlert";
import { OctantButton } from "../../ui/base/OctantButton";
import type { WorkflowCommandOutcome, WorkflowsLoad } from "./workflowLoads";
import {
  WorkflowCodeBlock,
  WorkflowFactsList,
  WorkflowSheetFrame,
  workflowRefusalSentence,
} from "./WorkflowReviewSheet";

/**
 * The sheet that asks the person to approve a run again after its authority
 * changed. It shows the run's own revision beside the definition's current
 * one, and sends the digest of the facts it showed.
 */

export interface WorkflowReauthorizeSheetProps {
  readonly open: boolean;
  readonly read: WorkflowsLoad<ScriptedWorkflowRouteRevisionAnswer>;
  readonly onReauthorize: (reviewed: {
    readonly revisionId: string;
    readonly factsDigest: string;
  }) => Promise<WorkflowCommandOutcome>;
  readonly onClose: () => void;
}

function displayJson(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2) ?? String(value);
  } catch {
    return String(value);
  }
}

export function WorkflowReauthorizeSheet(props: WorkflowReauthorizeSheetProps) {
  const revision = props.read.status === "ready" ? props.read.value : undefined;
  const [answer, setAnswer] = useState<{
    readonly read: typeof props.read;
    readonly facts?: { readonly facts: Readonly<Record<string, unknown>>; readonly digest: string };
    readonly message?: string;
  }>({ read: props.read });
  const [busy, setBusy] = useState(false);
  const current = answer.read === props.read ? answer : { read: props.read };

  const factsRead = revision?.current.status === "read" ? revision.current : undefined;
  const factsNow =
    current.facts ??
    (factsRead === undefined
      ? undefined
      : { facts: factsRead.facts, digest: factsRead.factsDigest });
  const canReauthorize = revision !== undefined && factsNow !== undefined && !busy;

  const reauthorize = async () => {
    if (!canReauthorize || revision === undefined || factsNow === undefined) return;
    setBusy(true);
    let outcome: WorkflowCommandOutcome;
    try {
      outcome = await props.onReauthorize({
        revisionId: revision.revisionId,
        factsDigest: factsNow.digest,
      });
    } finally {
      setBusy(false);
    }
    if (outcome.status === "refused") {
      const refusal = outcome.refusal;
      if (
        outcome.reason === "facts-changed" &&
        refusal?.facts !== undefined &&
        refusal.factsDigest !== undefined
      ) {
        setAnswer({
          read: props.read,
          facts: { facts: refusal.facts, digest: refusal.factsDigest },
          message: "The facts changed since you opened this. Review the facts below and try again.",
        });
      } else {
        setAnswer({
          read: props.read,
          message: workflowRefusalSentence(outcome.reason, outcome.message, refusal),
        });
      }
    } else if (outcome.status === "lost") {
      setAnswer({
        read: props.read,
        message: "This computer did not answer. Press Reauthorize again to retry.",
      });
    }
  };

  const snapshot = revision?.approved.snapshot;
  return (
    <WorkflowSheetFrame
      foot={
        <>
          <OctantButton onClick={props.onClose} type="button" variant="outline">
            Close
          </OctantButton>
          <OctantButton disabled={!canReauthorize} onClick={() => void reauthorize()} type="button">
            Reauthorize
          </OctantButton>
        </>
      }
      label="Reauthorize run"
      onClose={props.onClose}
      open={props.open}
      subtitle={revision === undefined ? undefined : <code>{revision.revisionId}</code>}
      title={revision === undefined ? "Reauthorize run" : `Reauthorize ${revision.name}`}
    >
      {props.read.status === "loading" ? (
        <p className="workflow-sheet__note" role="status">
          Reading the run's revision.
        </p>
      ) : null}
      {props.read.status === "refused" ? (
        <OctantAlert tone="warning">
          {workflowRefusalSentence(props.read.reason, props.read.message, undefined)}
        </OctantAlert>
      ) : null}
      {props.read.status === "failed" ? (
        <OctantAlert tone="danger">{props.read.message}</OctantAlert>
      ) : null}
      {revision === undefined || snapshot === undefined ? null : (
        <>
          {current.message === undefined ? null : (
            <OctantAlert tone="warning">{current.message}</OctantAlert>
          )}
          <p className="workflow-sheet__note">
            {revision.definitionActive
              ? "The workflow is enabled."
              : "The workflow is disabled, so a reauthorized run cannot continue until it is enabled."}
          </p>
          <div className="workflow-sheet__columns">
            <section className="workflow-sheet__section">
              <h3>This run's revision</h3>
              <WorkflowCodeBlock label="This run's source" text={revision.source} />
              <WorkflowCodeBlock
                label="This run's declaration"
                text={displayJson(revision.declaration)}
              />
              <WorkflowCodeBlock label="Approved snapshot" text={displayJson(snapshot)} />
              {revision.approved.principal === undefined ? null : (
                <WorkflowCodeBlock
                  label="Approved principal"
                  text={displayJson(revision.approved.principal)}
                />
              )}
            </section>
            {revision.currentRevision === undefined ? null : (
              <section className="workflow-sheet__section">
                <h3>The definition's current revision</h3>
                <WorkflowCodeBlock label="Current source" text={revision.currentRevision.source} />
                <WorkflowCodeBlock
                  label="Current declaration"
                  text={displayJson(revision.currentRevision.declaration)}
                />
                <WorkflowCodeBlock
                  label="Current snapshot"
                  text={displayJson(revision.currentRevision.snapshot)}
                />
              </section>
            )}
          </div>
          <section className="workflow-sheet__section">
            <h3>Facts now</h3>
            {factsNow !== undefined ? (
              <WorkflowFactsList digest={factsNow.digest} facts={factsNow.facts} />
            ) : revision.current.status === "unreadable" ? (
              <p className="workflow-sheet__note">
                {`The facts could not be read from ${revision.current.source}, so the run cannot be reauthorized yet.`}
              </p>
            ) : null}
          </section>
        </>
      )}
    </WorkflowSheetFrame>
  );
}
