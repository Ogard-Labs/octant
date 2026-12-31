import type { CodeBranchPreview } from "@octant/contracts/code-branch-preview";
import {
  WORKER_STATE_PRESENTATION,
  type WorkerPresentationState,
} from "@octant/theme/work-presentation";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { BranchDialogProps, Choice } from "./BoardBranchPreview";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogFooter, OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantTextarea } from "../ui/base/OctantTextarea";
import { ArrowDown, ArrowUp } from "../ui/icons";
import { StatusMark } from "../ui/StatusMark";
import "./board-branch-preview.css";

function sameSource(left: Choice, right: Choice) {
  return (
    left.threadId === right.threadId &&
    left.checkoutId === right.checkoutId &&
    left.kind === right.kind &&
    left.branch === right.branch &&
    left.worktree === right.worktree &&
    left.checkoutRevision === right.checkoutRevision &&
    left.head === right.head
  );
}

/** Why the host would refuse a worker's branch, or nothing when it can be combined. */
const HELD_WORKER: Partial<Record<WorkerPresentationState, string>> = {
  "needs-you": "is still waiting for you",
  working: "is still working",
  settled: "is settled",
};

function heldReason(row: Choice): string | undefined {
  const held = row.standing === undefined ? undefined : HELD_WORKER[row.standing];
  return held === undefined ? undefined : `${row.title} ${held}.`;
}

export default function BoardBranchDialog(props: BranchDialogProps) {
  const titleId = useId();
  const descriptionId = useId();
  const reasonId = useId();
  const baseInput = useRef<HTMLInputElement>(null);
  const [projectId, setProject] = useState(props.initialProject);
  const [base, setBase] = useState(props.initialPair?.baseBranch ?? props.initialBaseBranch ?? "");
  const [criteria, setCriteria] = useState("");
  const [picked, setPicked] = useState<ReadonlyArray<Choice>>(
    props.initialPair?.sources ?? props.initialSources ?? [],
  );
  const [result, setResult] = useState<CodeBranchPreview>();
  const [busy, setBusy] = useState(false);
  const [sendingPlan, setSendingPlan] = useState(false);
  const [planError, setPlanError] = useState<string>();
  const pending = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => pending.current?.abort(), []);
  const candidates = props.projects.find(([id]) => id === projectId)?.[1] ?? [];
  // Keep the draft in its original Project across background refreshes. Never
  // substitute a different checkout or commit under an existing selection.
  const selected = picked.flatMap((item) => {
    const live = candidates.find((row) => sameSource(row, item));
    return live ? [live] : [];
  });
  const changed = selected.length !== picked.length;
  useLayoutEffect(() => {
    if (!changed) return;
    invalidate();
    setPicked(selected);
    setResult({
      kind: "refused",
      message: "Selected branches changed or became unavailable. Review the order again.",
    });
  }, [changed, selected]);
  const remaining = candidates.filter(
    (row) => !selected.some((item) => item.threadId === row.threadId),
  );
  const snapshot = result?.kind === "preview" ? result : undefined;
  const baseBranch = base.trim();
  const acceptanceCriteria = criteria.trim();
  const held = selected.map(heldReason).find((each) => each !== undefined);
  const reason = !props.ready
    ? "Wait for the Board to refresh."
    : selected.length < 2
      ? "Choose two to six branches."
      : held !== undefined
        ? held
        : !baseBranch
          ? "Enter the local base branch."
          : selected.some((row) => row.branch === baseBranch)
            ? "Choose a separate base branch."
            : !acceptanceCriteria
              ? "Describe how to verify the result."
              : new TextEncoder().encode(acceptanceCriteria).length > 4096
                ? "Shorten the acceptance criteria."
                : undefined;
  // The host refuses one source by its place in the order; a person knows it
  // by its thread.
  const refusedSource =
    result?.kind === "refused" && result.step !== undefined ? selected[result.step - 1] : undefined;

  // Once a combination is checked and a coordinator can take it, sending the
  // plan is the dialog's step and checking again stands beside the way out.
  const canSendPlan = snapshot !== undefined && props.onIntegrateWithCoordinator !== undefined;

  function invalidate() {
    pending.current?.abort();
    pending.current = undefined;
    setResult(undefined);
    setPlanError(undefined);
    setBusy(false);
  }

  function changeOrder(next: ReadonlyArray<Choice>) {
    invalidate();
    setPicked(next);
  }

  async function check() {
    if (pending.current || reason) return;
    const request = new AbortController();
    pending.current = request;
    setBusy(true);
    setResult(undefined);
    try {
      const answer = await props.preview(
        {
          projectId,
          baseBranch,
          acceptanceCriteria,
          sources: selected.map(({ threadId, checkoutId, branch }) => ({
            threadId,
            checkoutId,
            branch,
          })),
          ...(snapshot ? { expectedRevision: snapshot.revision } : {}),
        },
        request.signal,
      );
      if (!request.signal.aborted) {
        props.onChecked(projectId);
        setResult(answer);
      }
    } catch {
      if (!request.signal.aborted)
        setResult({
          kind: "refused",
          message: "Couldn’t check these branches. Check your access and the local branch names.",
        });
    } finally {
      if (pending.current === request) {
        pending.current = undefined;
        setBusy(false);
      }
    }
  }

  return (
    <OctantDialog
      open
      label="Preview branches"
      labelledBy={titleId}
      describedBy={descriptionId}
      className="board-branch-preview"
      initialFocus={baseInput}
      restoreFocus={props.trigger}
      onClose={props.onClose}
    >
      <OctantDialogHeader
        title="Preview branches"
        titleId={titleId}
        descriptionId={descriptionId}
        description="This only checks. Nothing is merged."
      />
      <div className="board-branch-preview__fields">
        <label>
          Project
          <OctantSelectField
            aria-label="Project"
            placeholder="Project unavailable"
            value={projectId}
            options={props.projects.map(([id]) => ({
              id,
              label: props.projectNames.get(id) ?? id,
            }))}
            onValueChange={(value) => {
              const next = props.projects.find(([id]) => id === value);
              if (!next || next[0] === projectId) return;
              changeOrder([]);
              setProject(next[0]);
              setBase("");
              setCriteria("");
            }}
          />
        </label>
        <label>
          Base branch
          <OctantInput
            ref={baseInput}
            placeholder="e.g. main"
            autoComplete="off"
            spellCheck={false}
            maxLength={255}
            value={base}
            onChange={(event) => {
              invalidate();
              setBase(event.target.value);
            }}
          />
        </label>
      </div>
      {snapshot && (
        <div className="board-branch-preview__commit">
          Base commit <code>{snapshot.base.commit}</code>
        </div>
      )}
      <label>
        Acceptance criteria
        <OctantTextarea
          rows={2}
          maxLength={4096}
          placeholder="How will you verify the combined result?"
          value={criteria}
          onChange={(event) => {
            invalidate();
            setCriteria(event.target.value);
          }}
        />
      </label>
      <div className="board-branch-preview__count" aria-live="polite">
        Order to combine · {selected.length} selected, up to 6
      </div>
      <ol aria-label="Source branches" className="board-branch-preview__rows">
        {[...selected, ...remaining].map((row, index) => {
          const checked = index < selected.length;
          const pin = snapshot?.sources[index];
          const duplicate = selected.some(
            (item) => item.checkoutId === row.checkoutId || item.branch === row.branch,
          );
          function move(delta: number) {
            if (index + delta < 0 || index + delta >= selected.length) return;
            const next = selected.slice();
            next.splice(index, 1);
            next.splice(index + delta, 0, row);
            changeOrder(next);
          }
          return (
            <li key={row.threadId}>
              <div className="board-branch-preview__row">
                <label>
                  <OctantCheckbox
                    checked={checked}
                    disabled={
                      !checked &&
                      (selected.length === 6 ||
                        duplicate ||
                        row.branch === baseBranch ||
                        heldReason(row) !== undefined)
                    }
                    aria-label={`Select ${row.branch} from ${row.title}`}
                    onChange={() =>
                      changeOrder(
                        checked
                          ? selected.filter((item) => item.threadId !== row.threadId)
                          : [...selected, row],
                      )
                    }
                  />
                  <span>
                    {checked ? `${index + 1}. ` : ""}
                    {row.title}
                    {pin && (
                      <span className="board-branch-preview__state">
                        {pin.state === "included" ? " · Already included" : " · Clean"}
                        {pin.dependsOn.length > 0
                          ? ` · Depends on ${pin.dependsOn.join(", ")}`
                          : ""}
                      </span>
                    )}
                  </span>
                </label>
                {checked && (
                  <div className="board-branch-preview__order">
                    <OctantIconButton
                      label={`Move ${row.branch} up`}
                      aria-disabled={index === 0}
                      onClick={() => move(-1)}
                    >
                      <ArrowUp size={16} />
                    </OctantIconButton>
                    <OctantIconButton
                      label={`Move ${row.branch} down`}
                      aria-disabled={index === selected.length - 1}
                      onClick={() => move(1)}
                    >
                      <ArrowDown size={16} />
                    </OctantIconButton>
                  </div>
                )}
              </div>
              <div className="board-branch-preview__detail">
                {row.standing === undefined ? null : (
                  <span className="board-branch-preview__standing">
                    <StatusMark state={WORKER_STATE_PRESENTATION[row.standing]} />
                    {WORKER_STATE_PRESENTATION[row.standing].label}
                    {" · "}
                  </span>
                )}
                {row.branch}
                {" · "}
                {row.worktree}
                {props.onOpenThread ? (
                  <>
                    {" · "}
                    <OctantButton
                      aria-label={`Open ${row.title}`}
                      variant="link"
                      size="sm"
                      onClick={() => {
                        props.onClose();
                        props.onOpenThread?.({ threadId: row.threadId, projectId: row.projectId });
                      }}
                    >
                      Open thread
                    </OctantButton>
                  </>
                ) : null}
                {pin && <code>{pin.commit}</code>}
              </div>
            </li>
          );
        })}
      </ol>
      {result?.kind === "refused" && (
        <OctantAlert layout="row" tone="warning">
          {refusedSource === undefined
            ? result.message
            : `${refusedSource.title}: ${result.message}`}
        </OctantAlert>
      )}
      {snapshot && (
        <OctantAlert layout="row" tone="success">
          No conflicts in this order. The acceptance criteria still need testing.
        </OctantAlert>
      )}
      {planError && (
        <OctantAlert layout="row" tone="danger">
          {planError}
        </OctantAlert>
      )}
      <OctantDialogFooter reason={reason} reasonId={reasonId}>
        <OctantButton variant="secondary" onClick={props.onClose}>
          Close
        </OctantButton>
        <OctantButton
          variant={canSendPlan ? "secondary" : "default"}
          disabled={busy || !!reason}
          aria-describedby={reason ? reasonId : undefined}
          onClick={() => void check()}
        >
          {busy ? "Checking…" : snapshot ? "Recheck" : "Check branches"}
        </OctantButton>
        {canSendPlan ? (
          <OctantButton
            disabled={busy || sendingPlan}
            onClick={() => {
              setSendingPlan(true);
              setPlanError(undefined);
              const sources = selected.map((row, idx) => ({
                branch: row.branch,
                title: row.title,
                commit: snapshot.sources[idx]?.commit ?? row.head,
              }));
              void Promise.resolve(
                props.onIntegrateWithCoordinator?.({
                  baseBranch,
                  baseCommit: snapshot.base.commit,
                  acceptanceCriteria,
                  sources,
                }),
              )
                .then(() => props.onClose())
                .catch((error: unknown) => {
                  const detail = error instanceof Error ? ` ${error.message}`.trimEnd() : "";
                  setPlanError(`Couldn't send the integration plan to the coordinator.${detail}`);
                })
                .finally(() => setSendingPlan(false));
            }}
          >
            {sendingPlan ? "Sending…" : "Send integration plan to coordinator"}
          </OctantButton>
        ) : null}
      </OctantDialogFooter>
    </OctantDialog>
  );
}
