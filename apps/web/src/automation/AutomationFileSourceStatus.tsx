import {
  DEFAULT_AUTOMATION_FILE_ACTIVITY_WINDOW,
  MAX_AUTOMATION_FILE_ACTIVITY_WINDOW,
  type AutomationThreadDefinition,
  type AutomationFileSourceSummary,
} from "@octant/contracts";
import { routineFolderWords } from "@octant/domain/routine-presentation";
import { useEffect, useId, useRef, useState } from "react";
import { PageSection } from "../surface/PageSection";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogFooter, OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantInput } from "../ui/base/OctantInput";
import type { AutomationCenterController } from "./useAutomationCenterController";
import {
  AUTOMATION_RUN_LEVEL_OPTIONS,
  automationAuthoritySummary,
} from "@octant/domain/automation-center-model";
import {
  routineFileSourceAfterClear,
  routineFileSourceAwaitsReview,
  routineFileSourceLabel,
  routineFileSourceReason,
} from "@octant/domain/routine-file-source-presentation";

/** The note under Clear history: when to, and what the automation does after. */
const CLEAR_HISTORY_NOTES = {
  watches:
    "Clear only once this automation's runs and their cleanup are finished. It then watches again after one quiet check, and files that came meanwhile wait for your review.",
  "needs-review":
    "Clear only once this automation's runs and their cleanup are finished. It still waits for your review.",
  paused:
    "Clear only once this automation's runs and their cleanup are finished. Octant looks at the folder again when you resume the automation.",
} as const;

/** Why the folder starts nothing now and what to do about it. */
function fileSourceExplanation(
  reason: ReturnType<typeof routineFileSourceReason>,
): string | undefined {
  switch (reason) {
    case "activity-history-limit":
      return "Its activity history is full, so it cannot tell when its folder is quiet. Finish its threads and their cleanup, then clear the history below.";
    case "source-limit":
      return "The folder is too large to watch. Choose a smaller one or fewer file types: at most 4,096 entries, 256 matching files, 16 MiB a file and 64 MiB in all.";
    case "source-changed":
    case "authority-changed":
      return "The folder or what the Project may use has changed. Edit and save this automation, then review its files.";
    case "known-activity":
    case "activity-unknown":
      return "Work in the Project may still be writing files. Finish or stop it, then refresh.";
    default:
      return undefined;
  }
}

export function AutomationFileSourceStatus(props: {
  readonly automation: AutomationThreadDefinition;
  readonly source: AutomationFileSourceSummary | undefined;
  readonly execute: AutomationCenterController["execute"];
  readonly refresh: () => void;
}) {
  const [review, setReview] = useState<
    | {
        readonly automation: AutomationThreadDefinition;
        readonly source: AutomationFileSourceSummary;
      }
    | undefined
  >();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | undefined>();
  const [requiresRefresh, setRequiresRefresh] = useState(false);
  const epoch = useRef(0);
  const closeRef = useRef<HTMLButtonElement>(null);
  const reviewRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  useEffect(
    () => () => {
      epoch.current += 1;
    },
    [],
  );
  const { automation, source } = props;
  if (automation.trigger.kind !== "file-arrival") return null;
  const reason = routineFileSourceReason(source);
  const canReview =
    automation.lifecycle !== "archived" &&
    source !== undefined &&
    routineFileSourceAwaitsReview(source) &&
    source.sourceIdentity !== undefined &&
    source.reviewDigest !== undefined;
  const stale =
    review !== undefined &&
    (review.automation.id !== automation.id ||
      review.automation.version !== automation.version ||
      review.source.observationRevision !== source?.observationRevision ||
      review.source.reviewDigest !== source?.reviewDigest ||
      review.source.sourceIdentity !== source?.sourceIdentity);
  const close = () => {
    epoch.current += 1;
    setReview(undefined);
    setBusy(false);
    setMessage(undefined);
  };
  async function rearm(disposition: "skip" | "run-once") {
    if (
      busy ||
      stale ||
      requiresRefresh ||
      review === undefined ||
      review.source.sourceIdentity === undefined ||
      review.source.reviewDigest === undefined
    )
      return;
    const current = ++epoch.current;
    setBusy(true);
    setMessage(undefined);
    const outcome = await props.execute(
      {
        kind: "rearm-file-automation",
        automationId: review.automation.id,
        expectedVersion: review.automation.version,
        sourceIdentity: review.source.sourceIdentity,
        observationRevision: review.source.observationRevision,
        batchDigest: review.source.reviewDigest,
        disposition,
      },
      disposition === "skip"
        ? "The files were skipped and the automation is on again."
        : "The files started one run.",
    );
    if (current !== epoch.current) return;
    setBusy(false);
    if (outcome.kind === "automation-resumed" || outcome.kind === "automation-run-accepted") {
      close();
      return;
    }
    const failure =
      outcome.kind === "automation-command-failed" || outcome.kind === "automation-transport-failed"
        ? outcome.message
        : "Could not turn the automation on again. Refresh and try again.";
    setMessage(failure);
    setRequiresRefresh(
      outcome.kind === "automation-transport-failed" ||
        (outcome.kind === "automation-command-failed" && outcome.reason === "stale-version"),
    );
  }
  const held = source?.phase === "held" || source?.phase === "needs-rearm";
  const explained = fileSourceExplanation(reason);
  return (
    <div className="automation-events">
      {/* What is wrong and the one thing to do about it come first; what the
          folder is and how it is watched follow as facts. */}
      {explained === undefined && source?.coverageGap !== true && !canReview ? null : (
        <OctantAlert
          layout="row"
          {...(canReview && source !== undefined
            ? {
                action: (
                  <OctantButton
                    ref={reviewRef}
                    size="sm"
                    type="button"
                    variant="secondary"
                    onClick={() => {
                      setMessage(
                        requiresRefresh
                          ? "Refresh before choosing again. Your last review was not confirmed."
                          : undefined,
                      );
                      setReview({ automation, source });
                    }}
                  >
                    Review and turn on again
                  </OctantButton>
                ),
              }
            : {})}
          tone="warning"
        >
          {[
            explained ?? (canReview ? "Changed files wait for your review." : undefined),
            source?.coverageGap === true
              ? "Octant missed some changes. Only changed files that still exist can be recovered."
              : undefined,
          ]
            .filter((sentence) => sentence !== undefined)
            .join(" ")}
        </OctantAlert>
      )}
      <PageSection
        actions={
          <OctantButton
            aria-label="Refresh file input status"
            onClick={props.refresh}
            size="sm"
            type="button"
            variant="ghost"
          >
            Refresh
          </OctantButton>
        }
        label="File input"
        level={3}
      >
        <dl className="automation-detail__facts">
          <div>
            <dt>State</dt>
            <dd role="status">
              {automation.lifecycle === "archived" ? "Archived" : routineFileSourceLabel(source)}
            </dd>
          </div>
          <div>
            <dt>Folder</dt>
            <dd>
              <InputFolder directory={automation.trigger.directory} />
            </dd>
          </div>
          <div>
            <dt>Runs</dt>
            <dd>
              {`Stops after ${String(automation.trigger.automaticStartLimit)} runs, with ${String(source?.remainingStarts ?? automation.trigger.automaticStartLimit)} left.`}
            </dd>
          </div>
          <div>
            <dt>Waits for you</dt>
            <dd>
              {held
                ? "Files that changed while the automation or its Project was busy. Run now starts a separate thread, and they still wait."
                : "Files that change while the automation or its Project is busy."}
            </dd>
          </div>
          <div>
            <dt>Never counted</dt>
            <dd>
              What is there at the first check, hidden files and folders, links, excluded folders
              and protected files.
            </dd>
          </div>
        </dl>
      </PageSection>
      {source !== undefined && automation.lifecycle !== "archived" ? (
        <AutomationFileActivityWindow
          automation={automation}
          source={source}
          execute={props.execute}
        />
      ) : null}
      <OctantDialogPresence>
        {review !== undefined ? (
          <OctantDialog
            open
            onClose={close}
            label="Review file input"
            labelledBy={titleId}
            initialFocus={closeRef}
            restoreFocus={reviewRef}
            className="automation-file-source"
          >
            <OctantDialogHeader title="Review file input" titleId={titleId} />
            <p>
              {review?.automation.displayName}:{" "}
              {review?.automation.trigger.kind === "file-arrival" ? (
                <InputFolder directory={review.automation.trigger.directory} />
              ) : null}
            </p>
            <p>
              These changes may come from outside or from the automation itself. Octant cannot tell
              which program wrote them.
            </p>
            {review === undefined ? null : (
              <dl className="automation-detail__facts">
                <div>
                  <dt>Task</dt>
                  <dd>{review.automation.taskPrompt}</dd>
                </div>
                <div>
                  <dt>Model and access</dt>
                  <dd>
                    {review.automation.executionProfile.modelId} ·{" "}
                    {automationAuthoritySummary(review.automation.authorityProfile)}
                  </dd>
                </div>
                <div>
                  <dt>Most access</dt>
                  <dd>
                    {
                      AUTOMATION_RUN_LEVEL_OPTIONS.find(
                        (option) =>
                          option.id ===
                          (review.automation.projectLevel === "opted-in"
                            ? "project"
                            : (review.automation.runLevel ??
                              (review.automation.authorityProfile.effective.executionPolicy ===
                              "auto-accept-edits"
                                ? "auto-accept-edits"
                                : "ask-first"))),
                      )?.label
                    }
                    ; the Project's current grant can narrow it.
                  </dd>
                </div>
                <div>
                  <dt>Run confirmation</dt>
                  <dd>{review.automation.deliveryTarget.summary}</dd>
                </div>
              </dl>
            )}
            <p>
              Run once starts one new thread with these settings. Skip only notes what is there now
              and starts nothing. Either way its count of runs starts again, up to{" "}
              {automation.trigger.automaticStartLimit}.
            </p>
            <p>
              {review?.source.heldFiles.length === 1
                ? "1 changed file that still exists:"
                : `${String(review?.source.heldFiles.length ?? 0)} changed files that still exist:`}
            </p>
            <ul>
              {review?.source.heldFiles.slice(0, 12).map((path) => (
                <li key={path}>
                  <code>{path}</code>
                </li>
              ))}
            </ul>
            {(review?.source.heldFiles.length ?? 0) > 12 ? (
              <p>{(review?.source.heldFiles.length ?? 0) - 12} more in this review.</p>
            ) : null}
            {review?.source.heldFiles.length === 0 ? (
              <p>No changed files remain. Choose Skip to turn it on again without a run.</p>
            ) : null}
            {stale ? (
              <OctantAlert tone="warning">
                This input review changed. Check input status and review the current batch before
                choosing.
              </OctantAlert>
            ) : null}
            {message === undefined ? null : <OctantAlert tone="warning">{message}</OctantAlert>}
            {busy ? (
              <p role="status">
                Checking and saving your choice. Closing this does not stop a thread that has
                started.
              </p>
            ) : null}
            <OctantDialogFooter>
              <OctantButton ref={closeRef} type="button" variant="secondary" onClick={close}>
                Close review
              </OctantButton>
              {requiresRefresh || stale ? (
                <OctantButton type="button" onClick={props.refresh}>
                  Refresh details and history
                </OctantButton>
              ) : (
                <>
                  <OctantButton
                    type="button"
                    variant="secondary"
                    disabled={busy || review === undefined}
                    onClick={() => {
                      void rearm("skip");
                    }}
                  >
                    Skip these changes and turn on
                  </OctantButton>
                  <OctantButton
                    type="button"
                    disabled={busy || review === undefined || review.source.heldFiles.length === 0}
                    onClick={() => {
                      void rearm("run-once");
                    }}
                  >
                    Run once and turn on
                  </OctantButton>
                </>
              )}
            </OctantDialogFooter>
          </OctantDialog>
        ) : null}
      </OctantDialogPresence>
    </div>
  );
}

/**
 * The runs a file routine started since its input was last quiet, with the
 * person's two choices about them: hold more before the history overflows, or
 * clear it once those runs are finished.
 */
function AutomationFileActivityWindow(props: {
  readonly automation: AutomationThreadDefinition;
  readonly source: AutomationFileSourceSummary;
  readonly execute: AutomationCenterController["execute"];
}) {
  const { automation, source } = props;
  const limit = source.activityWindowLimit ?? DEFAULT_AUTOMATION_FILE_ACTIVITY_WINDOW;
  const [draft, setDraft] = useState(String(limit));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | undefined>();
  const inputId = useId();
  const clearNoteId = useId();
  const requested = Number(draft);
  const raiseValid =
    Number.isInteger(requested) &&
    requested > limit &&
    requested <= MAX_AUTOMATION_FILE_ACTIVITY_WINDOW;
  async function change(
    change:
      | { readonly kind: "raise"; readonly activityWindowLimit: number }
      | { readonly kind: "clear" },
    notice: string,
  ) {
    if (busy) return;
    setBusy(true);
    setMessage(undefined);
    const outcome = await props.execute(
      {
        kind: "change-file-automation-activity-window",
        automationId: automation.id,
        expectedVersion: automation.version,
        change,
      },
      notice,
    );
    setBusy(false);
    if (
      outcome.kind === "automation-command-failed" ||
      outcome.kind === "automation-transport-failed"
    )
      setMessage(outcome.message);
  }
  return (
    <PageSection label="Activity history" level={3}>
      <div className="automation-file-activity">
        <p>
          {`Holds ${String(source.activityWindowRuns ?? 0)} of ${String(limit)} runs since the folder was last quiet. A file changed while one of them may still be writing is held.`}
        </p>
        <div className="automation-editor__field">
          <label
            htmlFor={inputId}
          >{`Runs to hold, up to ${String(MAX_AUTOMATION_FILE_ACTIVITY_WINDOW)}`}</label>
          <div className="automation-file-activity__change">
            <OctantInput
              id={inputId}
              type="number"
              min={limit}
              max={MAX_AUTOMATION_FILE_ACTIVITY_WINDOW}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
            />
            <OctantButton
              type="button"
              variant="secondary"
              disabled={busy || !raiseValid}
              onClick={() =>
                void change(
                  { kind: "raise", activityWindowLimit: requested },
                  "Activity history raised.",
                )
              }
            >
              Raise limit
            </OctantButton>
          </div>
        </div>
        <div className="automation-file-activity__clear">
          <p id={clearNoteId}>{CLEAR_HISTORY_NOTES[routineFileSourceAfterClear(source)]}</p>
          <OctantButton
            aria-describedby={clearNoteId}
            type="button"
            variant="secondary"
            disabled={busy}
            onClick={() => void change({ kind: "clear" }, "Activity history cleared.")}
          >
            Clear history
          </OctantButton>
        </div>
        {message === undefined ? null : <OctantAlert tone="warning">{message}</OctantAlert>}
      </div>
    </PageSection>
  );
}

/** A folder is a path in the code face; the Project's own folder is said in words. */
function InputFolder(props: { readonly directory: string }) {
  const words = routineFolderWords(props.directory);
  return words === props.directory ? <code>{words}</code> : words;
}
