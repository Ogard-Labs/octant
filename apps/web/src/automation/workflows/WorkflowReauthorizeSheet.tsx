import type { ScriptedWorkflowRouteRevisionAnswer } from "@octant/contracts/scripted-workflow-routes";
import { accessLevelName } from "@octant/domain/access-level-names";
import { useRef, useState } from "react";
import { OctantAlert } from "../../ui/base/OctantAlert";
import { OctantButton } from "../../ui/base/OctantButton";
import { OctantCollapsible } from "../../ui/base/OctantCollapsible";
import type { WorkflowCommandOutcome, WorkflowOfferedModel, WorkflowsLoad } from "./workflowLoads";
import {
  WorkflowCodeBlock,
  WorkflowDigest,
  WorkflowFactsList,
  WorkflowSheetFrame,
  workflowRefusalSentence,
} from "./WorkflowReviewSheet";

/**
 * The sheet that asks the person to approve a run again after its authority
 * changed. It leads with what the run was approved for, who it runs as and
 * what changed since, in named fields; the sources and declarations stay
 * behind Details. It sends the digest of the facts it showed.
 */

type RevisionAnswer = ScriptedWorkflowRouteRevisionAnswer;
type Snapshot = RevisionAnswer["approved"]["snapshot"];

export interface WorkflowReauthorizeSheetProps {
  readonly open: boolean;
  readonly read: WorkflowsLoad<ScriptedWorkflowRouteRevisionAnswer>;
  readonly onReauthorize: (reviewed: {
    readonly revisionId: string;
    readonly factsDigest: string;
  }) => Promise<WorkflowCommandOutcome>;
  readonly onClose: () => void;
  /** The models the Project offers, so an approved model reads by its name. */
  readonly offered?: ReadonlyArray<WorkflowOfferedModel>;
}

function displayJson(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2) ?? String(value);
  } catch {
    return String(value);
  }
}

/** A fact's key as a label: "network" reads "Network". */
function factName(key: string): string {
  return key.charAt(0).toUpperCase() + key.slice(1);
}

function factWords(value: unknown): string {
  if (typeof value === "boolean") return value ? "on" : "off";
  return typeof value === "string" ? value : displayJson(value);
}

/** A fact standing alone in the table: a switch reads "On" or "Off", any other value as it is. */
function factCell(value: unknown): string {
  const words = factWords(value);
  return words === "on" ? "On" : words === "off" ? "Off" : words;
}

interface ApprovedModel {
  readonly providerInstanceId: string;
  readonly model: string;
}

/**
 * A model by the name the Project offers it under. The revision carries only
 * the id, so a model no longer offered shows its id, in the meta ink.
 */
function ModelName(props: {
  readonly model: ApprovedModel;
  readonly offered: ReadonlyArray<WorkflowOfferedModel>;
}) {
  const named = props.offered.find(
    (model) =>
      model.modelId === props.model.model &&
      model.providerInstanceId === props.model.providerInstanceId,
  );
  return named === undefined ? (
    <span className="oct-meta">{props.model.model}</span>
  ) : (
    <>{named.label}</>
  );
}

function modelWords(model: ApprovedModel, offered: ReadonlyArray<WorkflowOfferedModel>): string {
  return (
    offered.find(
      (entry) =>
        entry.modelId === model.model && entry.providerInstanceId === model.providerInstanceId,
    )?.label ?? model.model
  );
}

/** Who the run acts as, in words; the principal is the approval's own. */
function principalWords(principal: unknown): string | undefined {
  if (typeof principal !== "object" || principal === null || !("kind" in principal)) {
    return undefined;
  }
  if (principal.kind === "local-user") return "You, on this computer";
  if (principal.kind === "remote-device") return "You, from a paired device";
  return undefined;
}

/** The named fields a person approved: level, models and the facts then. */
function ApprovedFields(props: {
  readonly snapshot: Snapshot;
  readonly principal: unknown;
  readonly offered: ReadonlyArray<WorkflowOfferedModel>;
}) {
  const { snapshot } = props;
  const runsAs = principalWords(props.principal);
  return (
    <dl className="workflow-sheet__pairs">
      <div className="workflow-sheet__pair">
        <dt>Access</dt>
        <dd>{accessLevelName(snapshot.level)}</dd>
      </div>
      <div className="workflow-sheet__pair">
        <dt>Default model</dt>
        <dd>
          <ModelName model={snapshot.defaultModel} offered={props.offered} />
        </dd>
      </div>
      {Object.entries(snapshot.models).map(([key, model]) => (
        <div className="workflow-sheet__pair" key={key}>
          <dt>{`Model for ${key}`}</dt>
          <dd>
            <ModelName model={model} offered={props.offered} />
          </dd>
        </div>
      ))}
      {runsAs === undefined ? null : (
        <div className="workflow-sheet__pair">
          <dt>Runs as</dt>
          <dd>{runsAs}</dd>
        </div>
      )}
      {Object.entries(snapshot.facts).map(([key, value]) => (
        <div className="workflow-sheet__pair" key={`fact-${key}`}>
          <dt>{factName(key)}</dt>
          <dd>{factCell(value)}</dd>
        </div>
      ))}
    </dl>
  );
}

/** One sentence per difference between what was approved and what holds now. */
function changeSentences(
  revision: RevisionAnswer,
  factsNow: Readonly<Record<string, unknown>> | undefined,
  offered: ReadonlyArray<WorkflowOfferedModel>,
): ReadonlyArray<string> {
  const approved = revision.approved.snapshot;
  const sentences: Array<string> = [];
  if (factsNow !== undefined) {
    const keys = new Set([...Object.keys(approved.facts), ...Object.keys(factsNow)]);
    for (const key of keys) {
      const was = key in approved.facts ? factWords(approved.facts[key]) : undefined;
      const now = key in factsNow ? factWords(factsNow[key]) : undefined;
      if (was === now) continue;
      sentences.push(
        was === undefined
          ? `${factName(key)} is now ${String(now)}.`
          : now === undefined
            ? `${factName(key)} was ${was} and is no longer set.`
            : `${factName(key)} was ${was} and is now ${now}.`,
      );
    }
  }
  const next = revision.currentRevision;
  if (next !== undefined) {
    if (next.source !== revision.source) {
      sentences.push("The workflow file changed since this run started.");
    }
    if (next.snapshot.level !== approved.level) {
      sentences.push(
        `Access is now ${accessLevelName(next.snapshot.level)}; this run keeps ${accessLevelName(approved.level)}.`,
      );
    }
    if (next.snapshot.defaultModel.model !== approved.defaultModel.model) {
      sentences.push(
        `The default model is now ${modelWords(next.snapshot.defaultModel, offered)}; this run keeps ${modelWords(approved.defaultModel, offered)}.`,
      );
    }
  }
  return sentences;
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

  // The sheet's first control is the folded Details. Opening it there would draw a ring round the
  // one part a person need not read, so focus starts on the way out, as a confirmation does.
  const closeButton = useRef<HTMLButtonElement>(null);
  const snapshot = revision?.approved.snapshot;
  const offered = props.offered ?? [];
  const changes = revision === undefined ? [] : changeSentences(revision, factsNow?.facts, offered);
  return (
    <WorkflowSheetFrame
      foot={
        <>
          <OctantButton onClick={props.onClose} ref={closeButton} type="button" variant="secondary">
            Close
          </OctantButton>
          <OctantButton disabled={!canReauthorize} onClick={() => void reauthorize()} type="button">
            Reauthorize
          </OctantButton>
        </>
      }
      initialFocus={closeButton}
      label="Reauthorize run"
      onClose={props.onClose}
      open={props.open}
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
              : "The workflow is disabled and starts no new runs. Reauthorizing lets this one run go on."}
          </p>
          <section className="workflow-sheet__section">
            <h3>Approved for this run</h3>
            <ApprovedFields
              offered={offered}
              principal={revision.approved.principal}
              snapshot={snapshot}
            />
          </section>
          <section className="workflow-sheet__section">
            <h3>Changed since it was approved</h3>
            {factsNow === undefined && revision.current.status === "unreadable" ? (
              <p className="workflow-sheet__note">
                {`The facts could not be read from ${revision.current.source}, so the run cannot be reauthorized yet.`}
              </p>
            ) : null}
            {changes.length > 0 ? (
              <ul className="workflow-sheet__list">
                {changes.map((sentence) => (
                  <li key={sentence}>{sentence}</li>
                ))}
              </ul>
            ) : factsNow !== undefined ? (
              <p className="workflow-sheet__note">Nothing the run was approved for changed.</p>
            ) : null}
          </section>
          <OctantCollapsible
            className="workflow-sheet__details"
            summary="Details"
            summaryClassName="workflow-sheet__details-summary"
          >
            <div className="workflow-sheet__details-body">
              <section className="workflow-sheet__section">
                <h3>This run's revision</h3>
                <p className="workflow-sheet__digest">{`.octant/workflows/${revision.name}.ts`}</p>
                <WorkflowCodeBlock label="This run's source" text={revision.source} />
                <WorkflowCodeBlock
                  label="This run's declaration"
                  text={displayJson(revision.declaration)}
                />
                <p className="workflow-sheet__digest">
                  Revision <WorkflowDigest value={revision.revisionId} />
                </p>
              </section>
              {revision.currentRevision === undefined ? null : (
                <section className="workflow-sheet__section">
                  <h3>The definition's current revision</h3>
                  <WorkflowCodeBlock
                    label="Current source"
                    text={revision.currentRevision.source}
                  />
                  <WorkflowCodeBlock
                    label="Current declaration"
                    text={displayJson(revision.currentRevision.declaration)}
                  />
                  <p className="workflow-sheet__digest">
                    Revision <WorkflowDigest value={revision.currentRevision.revisionId} />
                  </p>
                </section>
              )}
              {factsNow === undefined ? null : (
                <section className="workflow-sheet__section">
                  <h3>Facts now</h3>
                  <WorkflowFactsList digest={factsNow.digest} facts={factsNow.facts} />
                </section>
              )}
            </div>
          </OctantCollapsible>
        </>
      )}
    </WorkflowSheetFrame>
  );
}
