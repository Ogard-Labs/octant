import type { CheckoutThreadClient } from "@octant/client-runtime";
import type {
  CodeProjectPullRequestAutoFixState,
  CodeProjectPullRequestRow,
  CodeProjectPullRequestForgeTarget,
  ThreadId,
  ProjectId,
} from "@octant/contracts";
import { useEffect, useId, useMemo, useRef, useState, type RefObject } from "react";
import { scheduleVisibleInterval } from "../polling/documentVisibility";
import { projectPullRequestKey, pullRequestRef } from "./projectPullRequestKey";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogFooter, OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { OctantField, OctantFieldLabel } from "../ui/base/OctantField";
import { OctantSelectField } from "../ui/base/OctantSelect";
import {
  autoFixCopy,
  pullRequestControlsLoadMessage,
  switchRefusalCopy,
} from "./ProjectPullRequestSupport";

import {
  BulkBabysitDialog,
  BabysitRuleFields,
  babysitDescription,
  invalidBabysitLabel,
  targetFor,
  requestNoun,
  type BabysitClient,
} from "./BulkBabysitDialog";
export type { BabysitClient } from "./BulkBabysitDialog";

interface WatchChoice {
  readonly id: string;
  readonly label: string;
  readonly target: CodeProjectPullRequestForgeTarget;
  readonly threadId: ThreadId;
}

export function PullRequestBabysitDialog(props: {
  readonly client: CheckoutThreadClient;
  readonly projectId: ProjectId;
  readonly threadId: ThreadId;
  /**
   * Opens the thread's own Create pull request. A request made there is linked
   * to the thread, so it is the way out when nothing is linked yet: the dialog
   * said to link one and offered only Close.
   */
  readonly onCreatePullRequest?: (() => void) | undefined;
  readonly onClose: () => void;
}) {
  const [rows, setRows] = useState<ReadonlyArray<CodeProjectPullRequestRow>>();
  const [bulk, setBulk] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    void props.client
      .queryProjectPullRequests({ version: 1, threadId: props.threadId, forges: ["gitlab"] })
      .then((view) => {
        if (!live) return;
        setRows(
          view.rows.filter(
            (row) =>
              String(row.projectId) === String(props.projectId) &&
              row.linkedThreads.some(
                (thread) => String(thread.threadId) === String(props.threadId),
              ) &&
              row.state !== "merged" &&
              row.state !== "closed",
          ),
        );
      })
      .catch((error: unknown) => {
        if (live)
          setError(
            pullRequestControlsLoadMessage(error) ??
              "Octant could not read this thread’s linked requests.",
          );
      });
    return () => {
      live = false;
    };
  }, [props.client, props.projectId, props.threadId]);
  const noun = rows?.length ? requestNoun(rows) : "pull or merge request";
  const choices = useMemo(
    () =>
      rows?.map((row) => ({
        id: projectPullRequestKey(row),
        label: `${pullRequestRef(row)} · ${row.title}`,
        target: targetFor(row),
        threadId: props.threadId,
      })),
    [rows, props.threadId],
  );
  if (bulk && rows)
    return (
      <BulkBabysitDialog
        rows={rows}
        client={props.client}
        threadId={props.threadId}
        onClose={props.onClose}
      />
    );
  return (
    <WatchChoiceDialog
      client={props.client}
      choices={choices}
      {...(choices && choices.length > 1 ? { onBulk: () => setBulk(true) } : {})}
      error={error}
      onClose={props.onClose}
      title={`Babysit a ${noun}`}
      field={`Linked ${noun}`}
      placeholder={`Choose a linked ${noun}`}
      missing={`Choose a ${noun} first.`}
      empty={
        props.onCreatePullRequest === undefined
          ? `Link an open ${noun} to this thread to start babysitting.`
          : `No open ${noun} is linked to this thread. Create one from its branch, then babysit it.`
      }
      {...(props.onCreatePullRequest === undefined
        ? {}
        : { emptyAction: { label: "Create pull request", run: props.onCreatePullRequest } })}
    />
  );
}

export function OverviewBabysitDialog(props: {
  readonly client: BabysitClient;
  readonly row: CodeProjectPullRequestRow;
  /**
   * Starts a checkout thread in the request's Project that asks to babysit it.
   * With nothing linked it is the way on: the dialog said where to go and
   * offered only Close.
   */
  readonly onStartThread?: ((row: CodeProjectPullRequestRow) => void) | undefined;
  readonly onClose: () => void;
}) {
  const { row } = props;
  const noun = row.forge === "gitlab" ? "merge request" : "pull request";
  const shortRef = `${row.forge === "gitlab" ? "!" : "#"}${String(row.number)}`;
  const onStartThread = props.onStartThread;
  const choices = useMemo(
    () =>
      row.linkedThreads.map((thread) => ({
        id: String(thread.threadId),
        label: thread.title,
        threadId: thread.threadId,
        target: targetFor(row),
      })),
    [row],
  );
  return (
    <WatchChoiceDialog
      client={props.client}
      choices={choices}
      onClose={props.onClose}
      {...(row.babysit ? { initialChoice: String(row.babysit.threadId) } : {})}
      title={`Babysit “${row.title}”`}
      detail={pullRequestRef(row)}
      field="Repairing thread"
      placeholder="Choose the thread for repairs"
      missing="Choose a thread first."
      // The list has no action that links a thread, so the sentence names the
      // places that do: the checkout thread that made the request, or a new one
      // started from its branch.
      empty={
        onStartThread === undefined
          ? `No thread is linked to this ${noun}. Open the thread that created it and type /babysit.`
          : `No thread is linked to this ${noun}. Open the thread that created it and type /babysit, or start a thread here.`
      }
      {...(onStartThread === undefined
        ? {}
        : {
            emptyAction: {
              label: `Start a thread for ${shortRef}`,
              run: () => onStartThread(row),
            },
          })}
    />
  );
}

function WatchChoiceDialog(props: {
  readonly client: BabysitClient;
  readonly choices: ReadonlyArray<WatchChoice> | undefined;
  readonly error?: string;
  readonly onClose: () => void;
  readonly title: string;
  /** The request's reference under a title that names it. */
  readonly detail?: string;
  readonly onBulk?: () => void;
  readonly initialChoice?: string;
  readonly field: string;
  readonly placeholder: string;
  /** Says what the held-back start waits for while nothing is chosen. */
  readonly missing: string;
  readonly empty: string;
  readonly emptyAction?: { readonly label: string; readonly run: () => void };
}) {
  const titleId = useId();
  const descriptionId = useId();
  const reasonId = useId();
  const fieldId = useId();
  // Focus starts on the way out, as in every dialog that starts work: on the
  // heading it drew no ring, on a field it could start a watch by accident.
  const cancel = useRef<HTMLButtonElement>(null);
  const [selected, setSelected] = useState(props.initialChoice ?? "");
  // Rules set before a thread is chosen carry into its form.
  const [draft, setDraft] = useState<BabysitDraft>();
  const choice =
    props.choices?.length === 1
      ? props.choices[0]
      : props.choices?.find((item) => item.id === selected);
  const first = props.choices?.[0];
  // The linked requests arrive after the dialog opens and the answers change
  // with them: the Close that held focus while they loaded goes, so focus
  // moves to the answers that replace it instead of falling to the page.
  const loaded = props.choices !== undefined || Boolean(props.error);
  useEffect(() => {
    if (!loaded) return;
    const button = cancel.current;
    const dialog = button?.closest('[role="dialog"]');
    if (!button || !dialog) return;
    const active = document.activeElement;
    if (active === null || active === dialog || !dialog.contains(active)) button.focus();
  }, [loaded]);
  return (
    <OctantDialog
      initialFocus={cancel}
      open
      label={props.title}
      labelledBy={titleId}
      {...(props.detail === undefined ? {} : { describedBy: descriptionId })}
      className="babysit-dialog"
      onClose={props.onClose}
    >
      <OctantDialogHeader
        title={props.title}
        titleId={titleId}
        {...(props.detail === undefined ? {} : { description: props.detail, descriptionId })}
      />
      {props.error ? (
        <OctantAlert tone="warning">{props.error}</OctantAlert>
      ) : !props.choices ? (
        <p className="octant-confirmation__description" role="status">
          Loading linked requests…
        </p>
      ) : props.choices.length === 0 ? (
        <p className="octant-confirmation__description">{props.empty}</p>
      ) : (
        <OctantField>
          <OctantFieldLabel htmlFor={fieldId}>{props.field}</OctantFieldLabel>
          <OctantSelectField
            id={fieldId}
            value={choice?.id ?? ""}
            placeholder={props.placeholder}
            onValueChange={setSelected}
            options={props.choices}
          />
        </OctantField>
      )}
      {props.onBulk && (
        <OctantButton
          className="babysit-dialog__bulk"
          type="button"
          variant="secondary"
          onClick={props.onBulk}
        >
          Babysit multiple…
        </OctantButton>
      )}
      {choice ? (
        <BabysitControls
          key={choice.id}
          target={choice.target}
          threadId={choice.threadId}
          client={props.client}
          onClose={props.onClose}
          cancel={cancel}
          {...(draft === undefined ? {} : { draft })}
        />
      ) : first !== undefined && props.choices !== undefined && props.choices.length > 1 ? (
        // Several linked threads: the form stands whole from the start, its
        // start held back under one line that says what it waits for, so the
        // dialog keeps one height when the thread is chosen.
        <>
          <p className="octant-confirmation__description">
            {babysitDescription(first.target.forge === "gitlab" ? "merge request" : "pull request")}
          </p>
          <BabysitRuleFields
            all={draft?.all ?? false}
            label={draft?.label ?? ""}
            busy={false}
            setAll={(all) => setDraft({ all, label: draft?.label ?? "" })}
            setLabel={(label) => setDraft({ all: draft?.all ?? false, label })}
          />
          <OctantDialogFooter reason={props.missing} reasonId={reasonId}>
            <OctantButton ref={cancel} type="button" variant="secondary" onClick={props.onClose}>
              Cancel
            </OctantButton>
            <OctantButton type="button" aria-describedby={reasonId} disabled>
              Start babysitting
            </OctantButton>
          </OctantDialogFooter>
        </>
      ) : (
        <OctantDialogFooter>
          {/* Cancel beside something to choose or start, as every form
              dialog says it; Close where the dialog only tells. */}
          <OctantButton ref={cancel} type="button" variant="secondary" onClick={props.onClose}>
            {(props.choices?.length ?? 0) > 0 ||
            (props.choices?.length === 0 && props.emptyAction !== undefined)
              ? "Cancel"
              : "Close"}
          </OctantButton>
          {props.choices?.length === 0 && props.emptyAction !== undefined ? (
            <OctantButton
              type="button"
              onClick={() => {
                props.emptyAction?.run();
                props.onClose();
              }}
            >
              {props.emptyAction.label}
            </OctantButton>
          ) : null}
        </OctantDialogFooter>
      )}
    </OctantDialog>
  );
}

interface BabysitDraft {
  readonly all: boolean;
  readonly label: string;
}

function BabysitControls(props: {
  readonly onClose: () => void;
  readonly target: CodeProjectPullRequestForgeTarget;
  readonly threadId: ThreadId;
  readonly client: BabysitClient;
  /** The dismissing answer, where the dialog starts its focus. */
  readonly cancel: RefObject<HTMLButtonElement | null>;
  /** Rules the person set before choosing the thread. */
  readonly draft?: BabysitDraft;
}) {
  const noun = props.target.forge === "gitlab" ? "merge request" : "pull request";
  const [state, setState] = useState<CodeProjectPullRequestAutoFixState>();
  /** The tries per failure Settings has, which the watch's own words count. */
  const [attempts, setAttempts] = useState<number>();
  const [all, setAll] = useState(props.draft?.all ?? false);
  const [label, setLabel] = useState(props.draft?.label ?? "");
  // Rules the person set win over a stopped watch's saved ones, read later.
  const drafted = useRef(props.draft !== undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const seededStop = useRef<string | undefined>(undefined);
  const revision = useRef(0);
  const writing = useRef(false);
  const [readError, setReadError] = useState("");
  const reasonId = useId();
  useEffect(() => {
    let live = true;
    const read = () => {
      if (writing.current) return;
      const pendingRead = ++revision.current;
      void props.client
        .queryProjectPullRequestSwitches?.(props.target)
        .then((view) => {
          if (live && revision.current === pendingRead) {
            const watch = view.autoFix;
            if (
              watch.status === "stopped" &&
              String(watch.threadId) === String(props.threadId) &&
              watch.babysit &&
              seededStop.current !== watch.stoppedAt &&
              !drafted.current
            ) {
              setAll(watch.babysit.checks === "all");
              setLabel(watch.babysit.requiredLabel ?? "");
              seededStop.current = watch.stoppedAt;
            }
            setState(watch);
            setAttempts(view.autoFixAttempts);
            setReadError("");
          }
        })
        .catch((error: unknown) => {
          if (live && revision.current === pendingRead)
            setReadError(
              pullRequestControlsLoadMessage(error) ??
                "Octant could not read the current Auto-fix settings.",
            );
        });
    };
    read();
    const cancel = scheduleVisibleInterval(read, 20_000);
    return () => {
      live = false;
      cancel();
    };
  }, [props.client, props.target, props.threadId]);

  const invalidLabel = invalidBabysitLabel(label);
  const active = state?.status === "on";
  const saved =
    state?.status === "stopped" &&
    String(state.threadId) === String(props.threadId) &&
    state.babysit;
  const anotherThread = active && String(state.threadId) !== String(props.threadId);
  async function change() {
    if (writing.current || !state || anotherThread || !props.client.setProjectPullRequestAutoFix)
      return;
    writing.current = true;
    revision.current++;
    setBusy(true);
    setError("");
    try {
      const requiredLabel = label.trim();
      const outcome = await props.client.setProjectPullRequestAutoFix(
        active
          ? { kind: "disable", target: props.target, threadId: props.threadId }
          : {
              kind: "enable",
              ...(saved && { expectedStoppedAt: state.stoppedAt }),
              target: props.target,
              threadId: props.threadId,
              babysit: {
                checks: all ? "all" : "required",
                ...(requiredLabel ? { requiredLabel } : {}),
              },
            },
      );
      if (outcome.status === "applied") {
        setState(outcome.view.autoFix);
        setAttempts(outcome.view.autoFixAttempts);
      } else setError(switchRefusalCopy("auto-fix", outcome, props.target.forge));
    } catch (error) {
      setError(
        pullRequestControlsLoadMessage(error) ??
          `Octant could not update this ${noun}. Reopen the command to check its status.`,
      );
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }
  // While the watch is read the form keeps its place with its start held, so
  // the dialog does not shrink and grow back once a thread is chosen.
  const reading = !state && !readError;
  return (
    <>
      {state?.status === "stopped" && (
        <p role="status">{autoFixCopy(state, undefined, attempts, props.target.forge)}</p>
      )}
      {active ? (
        <p role="status">
          {anotherThread
            ? `Another linked thread is fixing this ${noun}.`
            : autoFixCopy(state, undefined, attempts, props.target.forge)}
        </p>
      ) : (
        (state || reading) && (
          <>
            <p className="octant-confirmation__description">{babysitDescription(noun)}</p>
            <BabysitRuleFields
              all={all}
              label={label}
              busy={busy}
              setAll={(value) => {
                drafted.current = true;
                setAll(value);
              }}
              setLabel={(value) => {
                drafted.current = true;
                setLabel(value);
              }}
            />
          </>
        )
      )}
      {readError && <OctantAlert tone="warning">{readError}</OctantAlert>}
      {error && <OctantAlert tone="warning">{error}</OctantAlert>}
      <OctantDialogFooter
        reason={reading ? "Reading watch settings…" : undefined}
        reasonId={reasonId}
      >
        {/* Beside Start or Resume it is Cancel, as in every form dialog; once
            the watch runs there is nothing to cancel, only to close. */}
        <OctantButton ref={props.cancel} type="button" variant="secondary" onClick={props.onClose}>
          {(state || reading) && !anotherThread && !active ? "Cancel" : "Close"}
        </OctantButton>
        {(state || reading) && !anotherThread && (
          <OctantButton
            type="button"
            aria-describedby={reading ? reasonId : undefined}
            disabled={reading || busy || (!active && invalidLabel)}
            onClick={() => void change()}
          >
            {active
              ? state.babysit
                ? "Stop babysitting"
                : "Stop Auto-fix"
              : saved
                ? "Resume babysitting"
                : "Start babysitting"}
          </OctantButton>
        )}
      </OctantDialogFooter>
    </>
  );
}
