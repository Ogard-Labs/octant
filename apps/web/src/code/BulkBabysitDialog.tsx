import type { CodeClient } from "@octant/client-runtime";
import type {
  CodeProjectPullRequestRow,
  CodeProjectPullRequestForgeTarget,
  CodeThreadId,
} from "@octant/contracts";
import { useId, useRef, useState } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialog } from "../ui/base/OctantDialog";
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
  CodeClient,
  "queryProjectPullRequestSwitches" | "setProjectPullRequestAutoFix" | "mergeProjectPullRequest"
> &
  Partial<Pick<CodeClient, "refreshProjectPullRequestDetail">>;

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

/**
 * The line in a dialog's footer that says what its held-back start waits for, so the
 * grey button is never the only sign that a choice is missing. In its own row it
 * says what starting does once nothing is missing, so the row stays.
 */
export function BabysitMissing(props: {
  readonly children: string;
  /** A line too long to sit beside the buttons takes the row above them. */
  readonly ownRow?: boolean;
}) {
  return (
    <p className="babysit-dialog__missing" data-own-row={props.ownRow} role="status">
      {props.children}
    </p>
  );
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
  readonly threadId?: CodeThreadId;
  readonly onClose: () => void;
}) {
  const titleId = useId();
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
  // "pull or merge request" would wrap the footer's line in a 420px dialog.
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
  return (
    <OctantDialog
      open
      label={title}
      labelledBy={titleId}
      className="octant-confirmation"
      onClose={() => {
        if (!running.current) props.onClose();
      }}
    >
      <h2 className="octant-confirmation__title babysit-dialog__title" id={titleId}>
        {title}
      </h2>
      {/* One list of what can start: a request with no linked thread has no
          checkbox to tick, so it is counted in one sentence instead. */}
      {unlinked > 0 && (
        <p className="octant-confirmation__description">
          {unlinked === 1
            ? `1 ${noun} has no linked Code thread and is not listed.`
            : `${unlinked} ${noun}s have no linked Code thread and are not listed.`}
        </p>
      )}
      <div className="pr-page__watch-choices">
        {linked.map((row) => {
          const key = projectPullRequestKey(row);
          const display = pullRequestRef(row);
          const locked = busy || results[key]?.done === true;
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
                  ticking a row never changes the dialog's height. */}
              {!props.threadId && row.linkedThreads.length > 1 && (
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
      <div className="octant-dialog__actions">
        {/* The row always holds a sentence, so the dialog keeps one height as
            threads are chosen: what is missing while a thread or every tick
            is, then what starting does. An empty row read as a gap; a row
            that went away moved the title and the buttons. */}
        <BabysitMissing ownRow>
          {!busy && unowned.length > 0
            ? `Choose the thread that repairs each ${requestNoun(unowned)}.`
            : !busy && pending.length === 0 && !started
              ? `Tick a ${one} to babysit it.`
              : props.threadId === undefined
                ? `Each thread repairs its ${one} until it is ready to merge.`
                : // From a thread's own /babysit that thread repairs them all.
                  `This thread repairs each ${one} until it is ready to merge.`}
        </BabysitMissing>
        <OctantButton type="button" variant="outline" disabled={busy} onClick={props.onClose}>
          {pending.length === 0 ? "Close" : "Cancel"}
        </OctantButton>
        <OctantButton
          type="button"
          disabled={busy || !pending.length || unowned.length > 0 || invalidBabysitLabel(label)}
          onClick={() => void start()}
        >
          {busy
            ? "Starting watches…"
            : pending.length === 0
              ? "Start babysitting"
              : `Start babysitting ${pending.length} ${requestNoun(pending)}${pending.length === 1 ? "" : "s"}`}
        </OctantButton>
      </div>
    </OctantDialog>
  );
}
