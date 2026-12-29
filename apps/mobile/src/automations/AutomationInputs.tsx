import type { AutomationClientCommand } from "@octant/client-runtime";
import {
  AUTOMATION_WEBHOOK_INTEGRATION_ID,
  DEFAULT_AUTOMATION_FILE_ACTIVITY_WINDOW,
  MAX_AUTOMATION_FILE_ACTIVITY_WINDOW,
  type AutomationDetailResponse,
  type AutomationEventSourceCheckpoint,
  type AutomationFileSourceSummary,
  type AutomationThreadDefinition,
} from "@octant/contracts";
import { automationAuthoritySummary } from "@octant/domain/automation-center-model";
import { automationDraftOfDefinition } from "@octant/domain/automation-editor-form";
import {
  routineFileSourceAfterClear,
  routineFileSourceAwaitsReview,
  routineFileSourceLabel,
  routineFileSourceReason,
} from "@octant/domain/routine-file-source-presentation";
import { useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { space, useTheme } from "../../design-system";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { BottomSheet } from "../ui/BottomSheet";
import { ListNote, ListRow, ListSection } from "../ui/NativeChrome";
import { ToolButton } from "../ui/ToolButton";
import { Fact, FieldNote, OutcomeNote, TextField } from "./AutomationFields";
import { automationAccessLabel } from "./automationsPresentation";
import { AUTOMATIONS_COPY } from "./automationsCopy";
import type { AutomationChanges } from "./useAutomationChange";
import { tParts, tShared } from "../language/translate";

/** Asks for the change, then has the page read what came of it. */
export type RunAutomationChange = (
  command: AutomationClientCommand,
  done: string,
) => ReturnType<AutomationChanges["change"]>;

interface InputProps {
  readonly automation: AutomationThreadDefinition;
  readonly changes: AutomationChanges;
  readonly run: RunAutomationChange;
}

const FILES_SHOWN = 12;

/** What may be decided about held files, and whether what is on screen is still what is held. */
export function fileReviewOf(
  automation: AutomationThreadDefinition,
  source: AutomationFileSourceSummary | undefined,
):
  | {
      readonly key: string;
      readonly sourceIdentity: NonNullable<AutomationFileSourceSummary["sourceIdentity"]>;
      readonly batchDigest: NonNullable<AutomationFileSourceSummary["reviewDigest"]>;
      readonly observationRevision: number;
      readonly files: ReadonlyArray<string>;
    }
  | undefined {
  if (
    automation.lifecycle === "archived" ||
    source?.sourceIdentity === undefined ||
    source.reviewDigest === undefined ||
    !routineFileSourceAwaitsReview(source)
  ) {
    return undefined;
  }
  return {
    key: [
      automation.id,
      automation.version,
      source.observationRevision,
      source.reviewDigest,
      source.sourceIdentity,
    ].join(":"),
    sourceIdentity: source.sourceIdentity,
    batchDigest: source.reviewDigest,
    observationRevision: source.observationRevision,
    files: source.heldFiles.map(String),
  };
}

/** What a file automation watches, what it holds, and the choice it waits for. */
export function AutomationFileInput(
  props: InputProps & { readonly source: AutomationFileSourceSummary | undefined },
) {
  const { automation, changes, run, source } = props;
  const [reviewing, setReviewing] = useState<string>();
  const { trigger } = automation;
  const limit = source?.activityWindowLimit ?? DEFAULT_AUTOMATION_FILE_ACTIVITY_WINDOW;
  const [wanted, setWanted] = useState("");
  if (trigger.kind !== "file-arrival") return null;
  const archived = automation.lifecycle === "archived";
  const review = fileReviewOf(automation, source);
  const why = routineFileSourceReason(source);
  const reason =
    why === undefined
      ? undefined
      : (AUTOMATIONS_COPY.fileReasons as Readonly<Record<string, string>>)[why];
  const stale = reviewing !== undefined && review?.key !== reviewing;
  const raiseTo = Number(wanted);
  const canRaise =
    Number.isInteger(raiseTo) && raiseTo > limit && raiseTo <= MAX_AUTOMATION_FILE_ACTIVITY_WINDOW;

  const decide = async (disposition: "skip" | "run-once") => {
    if (review === undefined || stale) return;
    const answer = await run(
      {
        kind: "rearm-file-automation",
        automationId: automation.id,
        expectedVersion: automation.version,
        sourceIdentity: review.sourceIdentity,
        observationRevision: review.observationRevision,
        batchDigest: review.batchDigest,
        disposition,
      },
      disposition === "skip" ? AUTOMATIONS_COPY.done.inputSkipped : AUTOMATIONS_COPY.done.inputRan,
    );
    if (answer?.status === "done") setReviewing(undefined);
  };
  const changeWindow = (
    change:
      | { readonly kind: "raise"; readonly activityWindowLimit: number }
      | { readonly kind: "clear" },
    done: string,
  ) =>
    run(
      {
        kind: "change-file-automation-activity-window",
        automationId: automation.id,
        expectedVersion: automation.version,
        change,
      } as AutomationClientCommand,
      done,
    );

  return (
    <>
      <ListSection testID="mobile-automation-files" title={AUTOMATIONS_COPY.fileInput}>
        <Fact
          label={AUTOMATIONS_COPY.fileFolder}
          value={formatScreenshotSafeLabel(trigger.directory)}
        />
        <ListNote
          last={
            reason === undefined &&
            source?.coverageGap !== true &&
            source?.phase !== "held" &&
            review === undefined
          }
          text={`${archived ? AUTOMATIONS_COPY.groups.archived : tShared(routineFileSourceLabel(source))} · ${AUTOMATIONS_COPY.startsLeft(source?.remainingStarts ?? trigger.automaticStartLimit)}`}
        />
        {reason === undefined ? null : (
          <ListNote icon="alert-circle-outline" text={tShared(reason)} />
        )}
        {source?.coverageGap === true ? (
          <ListNote icon="alert-circle-outline" text={AUTOMATIONS_COPY.fileGap} />
        ) : null}
        {source?.phase === "held" ? <ListNote text={AUTOMATIONS_COPY.heldRunNow} /> : null}
        {review === undefined ? null : (
          <ListRow
            icon="search"
            label={AUTOMATIONS_COPY.review}
            last
            onPress={() => {
              changes.clear();
              setReviewing(review.key);
            }}
            testID="mobile-automation-review-files"
          />
        )}
      </ListSection>
      {source === undefined || archived ? null : (
        <ListSection
          footer={AUTOMATIONS_COPY.clearHistoryNotes[routineFileSourceAfterClear(source)]}
          testID="mobile-automation-activity"
          title={AUTOMATIONS_COPY.activityHistory}
        >
          <ListNote text={AUTOMATIONS_COPY.activityHeld(source.activityWindowRuns ?? 0, limit)} />
          <TextField
            keyboardType="number-pad"
            label={AUTOMATIONS_COPY.activityLimit(MAX_AUTOMATION_FILE_ACTIVITY_WINDOW)}
            last
            onChangeText={setWanted}
            placeholder={String(limit)}
            value={wanted}
          />
          <View style={styles.buttons}>
            <ToolButton
              disabled={!canRaise || changes.busy}
              label={AUTOMATIONS_COPY.raiseLimit}
              onPress={() =>
                void changeWindow(
                  { kind: "raise", activityWindowLimit: raiseTo },
                  AUTOMATIONS_COPY.done.activityRaised,
                )
              }
            />
            <ToolButton
              disabled={changes.busy}
              label={AUTOMATIONS_COPY.clearHistory}
              onPress={() =>
                void changeWindow({ kind: "clear" }, AUTOMATIONS_COPY.done.activityCleared)
              }
            />
          </View>
        </ListSection>
      )}
      <BottomSheet
        onClose={() => setReviewing(undefined)}
        size="full"
        testID="mobile-automation-files-review"
        title={AUTOMATIONS_COPY.reviewFiles}
        visible={reviewing !== undefined}
      >
        <ScrollView contentContainerStyle={styles.sheet} keyboardShouldPersistTaps="handled">
          {/* The page's own note is behind the sheet. */}
          <OutcomeNote outcome={changes.outcome} />
          <ListSection>
            <Fact label={AUTOMATIONS_COPY.task} value={automation.taskPrompt} />
            <Fact
              label={AUTOMATIONS_COPY.model}
              value={`${String(automation.executionProfile.modelId)} · ${tParts(automationAuthoritySummary(automation.authorityProfile))}`}
            />
            <Fact label={AUTOMATIONS_COPY.access} last value={automationAccessLabel(automation)} />
          </ListSection>
          <ListSection
            footer={AUTOMATIONS_COPY.reviewFilesOrigin}
            title={AUTOMATIONS_COPY.reviewFilesCount(review?.files.length ?? 0)}
          >
            {(review?.files ?? []).slice(0, FILES_SHOWN).map((path) => (
              <ListNote key={path} text={formatScreenshotSafeLabel(path)} />
            ))}
            <ListNote
              last
              text={
                (review?.files.length ?? 0) > FILES_SHOWN
                  ? AUTOMATIONS_COPY.reviewFilesMore((review?.files.length ?? 0) - FILES_SHOWN)
                  : (review?.files.length ?? 0) === 0
                    ? AUTOMATIONS_COPY.reviewFilesNone
                    : AUTOMATIONS_COPY.reviewFilesChoice(trigger.automaticStartLimit)
              }
            />
          </ListSection>
          {stale ? <FieldNote>{AUTOMATIONS_COPY.reviewChanged}</FieldNote> : null}
          <View style={styles.buttons}>
            <ToolButton
              disabled={changes.busy || stale || (review?.files.length ?? 0) === 0}
              label={AUTOMATIONS_COPY.runInput}
              onPress={() => void decide("run-once")}
              primary
              testID="mobile-automation-run-files"
            />
            <ToolButton
              disabled={changes.busy || stale}
              label={AUTOMATIONS_COPY.skipInput}
              onPress={() => void decide("skip")}
              testID="mobile-automation-skip-files"
            />
          </View>
        </ScrollView>
      </BottomSheet>
    </>
  );
}

export function eventReasonText(
  source: AutomationEventSourceCheckpoint | undefined,
  integrationId: string,
  lifecycle: AutomationThreadDefinition["lifecycle"],
): string | undefined {
  if (source?.reason === undefined) return undefined;
  // Resume alone starts no new count of runs, so both steps are named.
  if (source.reason === "automatic-start-limit" && lifecycle === "paused") {
    return AUTOMATIONS_COPY.eventLimitPaused;
  }
  if (source.reason === "source-changed" && integrationId === "gitlab") {
    return AUTOMATIONS_COPY.eventGitLabChanged;
  }
  return AUTOMATIONS_COPY.eventReasons[source.reason] ?? AUTOMATIONS_COPY.eventUnavailable;
}

/** What an event automation's source is doing, the events it holds, and re-arming it. */
export function AutomationEventInput(
  props: InputProps & {
    readonly source: AutomationEventSourceCheckpoint | undefined;
    readonly notRun: AutomationDetailResponse["eventSourceNotRun"];
  },
) {
  const { automation, changes, run, source } = props;
  const { colors } = useTheme();
  const [reviewing, setReviewing] = useState<number>();
  const { trigger } = automation;
  if (trigger.kind !== "integration-event") return null;
  const reason = eventReasonText(source, trigger.integrationId, automation.lifecycle);
  const canRearm =
    automation.lifecycle === "enabled" &&
    (source?.phase === "held" || source?.phase === "needs-rearm");
  const stale = reviewing !== undefined && reviewing !== automation.version;
  const notRun = props.notRun ?? 0;
  const notes = [
    AUTOMATIONS_COPY.eventState(
      formatScreenshotSafeLabel(trigger.sourceLabel ?? AUTOMATIONS_COPY.eventSourceUnnamed),
      automation.lifecycle === "enabled"
        ? AUTOMATIONS_COPY.eventPhases[source?.phase ?? "arming"]
        : AUTOMATIONS_COPY.eventPaused,
    ),
    trigger.automaticStartLimit === undefined
      ? AUTOMATIONS_COPY.eventNoLimit
      : AUTOMATIONS_COPY.eventLimit(
          trigger.automaticStartLimit,
          Math.max(0, trigger.automaticStartLimit - (source?.automaticStarts ?? 0)),
        ),
    ...(notRun === 0
      ? []
      : [
          trigger.integrationId === AUTOMATION_WEBHOOK_INTEGRATION_ID
            ? AUTOMATIONS_COPY.deliveriesNotRun(notRun)
            : AUTOMATIONS_COPY.eventsNotRun(notRun),
        ]),
  ];
  const rearm = async () => {
    if (stale) return;
    const answer = await run(
      {
        kind: "update-automation",
        automationId: automation.id,
        expectedVersion: automation.version,
        definition: automationDraftOfDefinition(automation),
        rearmEvents: true,
      },
      AUTOMATIONS_COPY.done.eventsSkipped,
    );
    if (answer?.status === "done") setReviewing(undefined);
  };
  return (
    <>
      <ListSection testID="mobile-automation-events" title={AUTOMATIONS_COPY.eventInput}>
        {notes.map((note) => (
          <ListNote key={note} text={tShared(note)} />
        ))}
        {reason === undefined ? null : (
          <ListNote icon="alert-circle-outline" text={tShared(reason)} />
        )}
        {source?.coverageGap === true ? (
          <ListNote icon="alert-circle-outline" text={AUTOMATIONS_COPY.eventGap} />
        ) : null}
        {source?.pending.map((event) => (
          <ListNote
            key={event.id}
            text={formatScreenshotSafeLabel(event.label)}
            tone={colors.textSecondary}
          />
        ))}
        {canRearm ? (
          <ListRow
            icon="search"
            label={AUTOMATIONS_COPY.review}
            last
            onPress={() => {
              changes.clear();
              setReviewing(automation.version);
            }}
            testID="mobile-automation-review-events"
          />
        ) : null}
      </ListSection>
      <BottomSheet
        onClose={() => setReviewing(undefined)}
        size="half"
        testID="mobile-automation-events-review"
        title={AUTOMATIONS_COPY.reviewEvents}
        visible={reviewing !== undefined}
      >
        <ScrollView contentContainerStyle={styles.sheet} keyboardShouldPersistTaps="handled">
          <OutcomeNote outcome={changes.outcome} />
          <ListSection footer={AUTOMATIONS_COPY.reviewEventsBody}>
            <Fact label={AUTOMATIONS_COPY.task} value={automation.taskPrompt} />
            <Fact
              label={AUTOMATIONS_COPY.authority}
              last
              value={tParts(automationAuthoritySummary(automation.authorityProfile))}
            />
          </ListSection>
          {stale ? <FieldNote>{AUTOMATIONS_COPY.reviewChanged}</FieldNote> : null}
          <View style={styles.buttons}>
            <ToolButton
              disabled={changes.busy || stale}
              label={AUTOMATIONS_COPY.rearmEvents}
              onPress={() => void rearm()}
              primary
              testID="mobile-automation-rearm-events"
            />
          </View>
        </ScrollView>
      </BottomSheet>
    </>
  );
}

const styles = StyleSheet.create({
  sheet: { paddingTop: space.sm, paddingBottom: space.xl },
  buttons: {
    width: "100%",
    maxWidth: 720,
    alignSelf: "center",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingBottom: space.sm,
  },
});
