import type { CheckoutThreadClient } from "@octant/client-runtime";
import type {
  CodeProjectPullRequestRow,
  CodeProjectPullRequestForgeTarget,
  ThreadId,
} from "@octant/contracts";
import { useId, useRef, useState } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogFooter, OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { projectPullRequestKey, pullRequestRef } from "./projectPullRequestKey";
import { pullRequestControlsLoadMessage, switchRefusalCopy } from "./ProjectPullRequestSupport";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import {
  OctantField,
  OctantFieldLabel,
  OctantFieldGroup,
  OctantFieldError,
} from "../ui/base/OctantField";
import { OctantInput } from "../ui/base/OctantInput";
import "./babysit-dialog.css";
export type BabysitClient = Pick<
  CheckoutThreadClient,
  "queryProjectPullRequestSwitches" | "setProjectPullRequestAutoFix" | "mergeProjectPullRequest"
> &
  Partial<Pick<CheckoutThreadClient, "refreshProjectPullRequestDetail">>;

export function targetFor({
  projectId,
  repositoryOwner,
  repositoryName,
  number,
  forge,
}: CodeProjectPullRequestRow): CodeProjectPullRequestForgeTarget {
  return {
    projectId,
    repositoryOwner,
    repositoryName,
    number,
    ...(forge === undefined ? {} : { forge }),
  };
}

export function requestNoun(rows: ReadonlyArray<CodeProjectPullRequestRow>): string {
  if (!rows.some((row) => row.forge === "gitlab")) return "pull request";
  return rows.every((row) => row.forge === "gitlab") ? "merge request" : "pull or merge request";
}

export function invalidBabysitLabel(label: string) {
  return /[,\r\n]/.test(label);
}

/** What a babysitting thread does, said before its rules in every Babysit dialog. */
export function babysitDescription(noun: string): string {
  return `This thread fixes failing checks, reviews open findings, and updates the branch when needed. It stops when the ${noun} is ready to merge and its review threads are clear.`;
}

export function BabysitRuleFields({
  all,
  label,
  busy,
  setAll,
  setLabel,
}: {
  readonly all: boolean;
  readonly label: string;
  readonly busy: boolean;
  readonly setAll: (value: boolean) => void;
  readonly setLabel: (value: string) => void;
}) {
  const labelId = useId();
  const invalidLabel = invalidBabysitLabel(label);
  return (
    <OctantFieldGroup>
      <OctantFieldLabel>
        <OctantCheckbox
          checked={all}
          disabled={busy}
          onChange={(event) => setAll(event.target.checked)}
        />{" "}
        Require all checks, including optional ones
      </OctantFieldLabel>
      <OctantField>
        <OctantFieldLabel htmlFor={labelId}>Required label (optional)</OctantFieldLabel>
        <OctantInput
          id={labelId}
          aria-invalid={invalidLabel}
          value={label}
          maxLength={50}
          disabled={busy}
          onChange={(event) => setLabel(event.target.value)}
          placeholder="e.g. qa-approved"
        />
        {invalidLabel && <OctantFieldError>Enter one label.</OctantFieldError>}
      </OctantField>
    </OctantFieldGroup>
  );
}

interface StartResult {
  readonly done: boolean;
  readonly text: string;
}

export function BulkBabysitDialog(props: {
  readonly rows: ReadonlyArray<CodeProjectPullRequestRow>;
  readonly client: BabysitClient;
  readonly threadId?: ThreadId;
  readonly onClose: () => void;
}) {
  const titleId = useId();
  const descriptionId = useId();
  const reasonId = useId();
  const cancel = useRef<HTMLButtonElement>(null);
  const noun = requestNoun(props.rows);
  const title = `Babysit multiple ${noun}s`;
  const linked = props.rows.filter((row) => row.linkedThreads.length > 0);
  const unlinked = props.rows.length - linked.length;
  // From the page every listed request starts ticked, so Start names how many
  // it will watch; a thread's /babysit picks its own, one at a time.
  const [selected, setSelected] = useState<ReadonlySet<string>>(() =>
    props.threadId === undefined ? new Set(linked.map(projectPullRequestKey)) : new Set(),
  );
  const [owners, setOwners] = useState<Readonly<Record<string, string>>>({});
  const [results, setResults] = useState<Readonly<Record<string, StartResult>>>({});
  const [all, setAll] = useState(false);
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  function owner(row: CodeProjectPullRequestRow) {
    const choice = props.threadId ?? owners[projectPullRequestKey(row)];
    return (
      row.linkedThreads.find((t) => String(t.threadId) === String(choice))?.threadId ??
      (row.linkedThreads.length === 1 ? row.linkedThreads[0]?.threadId : undefined)
    );
  }
  const pending = props.rows.filter(
    (row) => selected.has(projectPullRequestKey(row)) && !results[projectPullRequestKey(row)]?.done,
  );
  const unowned = pending.filter((row) => !owner(row));
  const started = Object.values(results).some((result) => result.done);
  // "pull or merge request" would wrap the lines that name one request.
  const one = noun.includes(" or ") ? "request" : noun;
  async function start() {
    const write = props.client.setProjectPullRequestAutoFix?.bind(props.client);
    if (
      running.current ||
      !write ||
      invalidBabysitLabel(label) ||
      !pending.length ||
      unowned.length > 0
    )
      return;
    running.current = true;
    setBusy(true);
    try {
      for (const row of pending) {
        const threadId = owner(row);
        if (!threadId) continue;
        const key = projectPullRequestKey(row);
        let result: StartResult;
        try {
          const outcome = await write({
            kind: "enable",
            target: targetFor(row),
            threadId,
            babysit: {
              checks: all ? "all" : "required",
              ...(label.trim() ? { requiredLabel: label.trim() } : {}),
            },
          });
          if (outcome.status === "applied")
            result = { done: true, text: outcome.alreadyActive ? "Already active" : "Started" };
          else if (outcome.status === "refused" && outcome.reason === "already-active")
            result = { done: true, text: "Already active with another owner or rules" };
          else result = { done: false, text: switchRefusalCopy("auto-fix", outcome, row.forge) };
        } catch (error) {
          result = {
            done: false,
            text:
              pullRequestControlsLoadMessage(error) ??
              "Could not confirm the watch. Retry to check.",
          };
        }
        setResults((previous) => ({ ...previous, [key]: result }));
      }
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  // The reason the start is held back, in the footer's one place for it; a
  // running start says so on its own button.
  const held = busy
    ? undefined
    : unowned.length > 0
      ? unowned.length === 1
        ? "Choose a repairing thread."
        : "Choose the repairing threads."
      : pending.length === 0 && !started
        ? `Tick a ${one} first.`
        : undefined;
  return (
    <OctantDialog
      open
      label={title}
      labelledBy={titleId}
      describedBy={descriptionId}
      initialFocus={cancel}
      className="babysit-dialog"
      onClose={() => {
        if (!running.current) props.onClose();
      }}
    >
      {/* What starting does stands under the title, where it is read before
          the list; the footer's line is only ever why the start waits. */}
      {/* One list of what can start: a request with no linked thread has no
          checkbox to tick, so the title block's one detail line counts it. A
          second line under the title was a second detail line. */}
      <OctantDialogHeader
        title={title}
        titleId={titleId}
        description={[
          props.threadId === undefined
            ? `Each thread repairs its ${one} until it is ready to merge.`
            : // From a thread's own /babysit that thread repairs them all.
              `This thread repairs each ${one} until it is ready to merge.`,
          ...(unlinked === 0
            ? []
            : [
                unlinked === 1
                  ? `1 ${noun} has no linked thread and is not listed.`
                  : `${unlinked} ${noun}s have no linked thread and are not listed.`,
              ]),
        ].join(" ")}
        descriptionId={descriptionId}
      />
      <div className="pr-page__watch-choices">
        {linked.map((row) => {
          const key = projectPullRequestKey(row);
          const display = pullRequestRef(row);
          const locked = busy || results[key]?.done === true;
          const only = row.linkedThreads.length === 1 ? row.linkedThreads[0] : undefined;
          return (
            <div key={key}>
              <OctantFieldLabel>
                <OctantCheckbox
                  checked={selected.has(key)}
                  disabled={locked}
                  onChange={(event) => {
                    const next = new Set(selected);
                    if (event.target.checked) next.add(key);
                    else next.delete(key);
                    setSelected(next);
                  }}
                />
                {display} · {row.title}
              </OctantFieldLabel>
              {/* Held back rather than hidden while its row is unticked, so
                  ticking a row never changes the dialog's height. A request
                  with one linked thread names it in the chooser's place and
                  height: a row with nothing there read as missing a field. */}
              {props.threadId === undefined && row.linkedThreads.length > 1 && (
                <OctantSelectField
                  aria-label={`Repairing thread for ${display}`}
                  className="babysit-dialog__owner"
                  disabled={locked || !selected.has(key)}
                  value={owner(row) ?? ""}
                  placeholder="Choose the thread for repairs"
                  options={row.linkedThreads.map((t) => ({ id: t.threadId, label: t.title }))}
                  onValueChange={(value) =>
                    setOwners((previous) => ({ ...previous, [key]: value }))
                  }
                />
              )}
              {props.threadId === undefined && only !== undefined && (
                <p className="babysit-dialog__owner babysit-dialog__thread">
                  Repaired in “{only.title}”
                </p>
              )}
              {results[key] && (
                <span className="babysit-dialog__result" role="status">
                  {results[key].text}
                </span>
              )}
            </div>
          );
        })}
      </div>
      <BabysitRuleFields all={all} label={label} busy={busy} setAll={setAll} setLabel={setLabel} />
      <OctantDialogFooter reason={held} reasonId={reasonId}>
        <OctantButton
          ref={cancel}
          type="button"
          variant="secondary"
          disabled={busy}
          onClick={props.onClose}
        >
          {pending.length === 0 ? "Close" : "Cancel"}
        </OctantButton>
        <OctantButton
          type="button"
          aria-describedby={held === undefined ? undefined : reasonId}
          disabled={busy || !pending.length || unowned.length > 0 || invalidBabysitLabel(label)}
          onClick={() => void start()}
        >
          {busy
            ? "Starting watches…"
            : pending.length === 0
              ? "Start babysitting"
              : `Start babysitting ${pending.length} ${requestNoun(pending)}${pending.length === 1 ? "" : "s"}`}
        </OctantButton>
      </OctantDialogFooter>
    </OctantDialog>
  );
}
