import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { AutomationClientCommand, MobileInboxRow } from "@octant/client-runtime";
import type { AutomationRun, AutomationThreadDefinition } from "@octant/contracts";
import {
  AUTOMATION_RUN_PRESENTATION,
  automationAuthoritySummary,
  automationBlockedMessage,
  automationFinishWaitSummary,
  automationMissedRunPolicyLabel,
  automationRunIsActive,
  automationRunResultLabel,
  automationRunThreadTarget,
  automationTriggerSummary,
  formatAutomationInstant,
} from "@octant/domain/automation-center-model";
import { routineNextRunLabel } from "@octant/domain/routine-presentation";
import { routineMissedRunsApply } from "@octant/domain/routine-schedule-form";
import { useCallback, useMemo, type ReactNode } from "react";
import { ActivityIndicator, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { space, typography, useTheme } from "../../design-system";
import { useMobileThreads } from "../inbox/MobileThreadsContext";
import { STAGE_COLUMN_WIDTH } from "../navigation/columns";
import { inboxRowFromDeepLinkTarget } from "../navigation/deepLinkNavigation";
import { PageScroll } from "../navigation/pageScroll";
import { ScreenBody } from "../navigation/ScreenBody";
import { ScreenHeader } from "../navigation/ScreenHeader";
import { mobileId } from "../runtime/mobileId";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { ActionMenu } from "../ui/ActionMenu";
import { askFirst } from "../ui/askFirst";
import { EmptyPlace } from "../ui/EmptyPlace";
import { ListNote, ListRow, ListSection } from "../ui/NativeChrome";
import { statusInk } from "../ui/statusPresentation";
import { Text } from "../ui/Text";
import { ToolButton } from "../ui/ToolButton";
import { Fact, OutcomeNote } from "./AutomationFields";
import { AutomationEventInput, AutomationFileInput } from "./AutomationInputs";
import { StateMark } from "./AutomationRow";
import { AUTOMATIONS_COPY } from "./automationsCopy";
import {
  automationAccessLabel,
  automationRunCanRetry,
  automationRunKindLabel,
  type AutomationTarget,
} from "./automationsPresentation";
import { useAutomationChange } from "./useAutomationChange";
import { useAutomationDetail } from "./useAutomationDetail";
import { spokenLabels, t, tParts, tShared } from "../language/translate";

const DONE = AUTOMATIONS_COPY.done;

/** One automation on its own page. */
export function AutomationDetailScreen(props: {
  readonly target: AutomationTarget;
  readonly onEdit: () => void;
  readonly onOpenThread: (row: MobileInboxRow) => void;
  readonly onArchived: () => void;
}) {
  const { hostLabel } = useMobileThreads();
  return (
    <ScreenBody style={{ flex: 1 }} testID="mobile-automation">
      <ScreenHeader
        subtitle={formatScreenshotSafeLabel(hostLabel(props.target.hostId))}
        title={AUTOMATIONS_COPY.automation}
      />
      <AutomationDetail
        onArchived={props.onArchived}
        onEdit={props.onEdit}
        onOpenThread={props.onOpenThread}
        target={props.target}
      />
    </ScreenBody>
  );
}

/**
 * What an automation is, what it is doing and has done, and everything a
 * person may do about it. The computer decides each change; what it answers is
 * shown over the page.
 */
export function AutomationDetail(props: {
  readonly target: AutomationTarget;
  readonly onOpenThread: (row: MobileInboxRow) => void;
  readonly onEdit: () => void;
  /** Beside the list, whose scrolling the page's bar follows. */
  readonly beside?: boolean;
  /** A change landed, so a list beside this one is behind. */
  readonly onChanged?: () => void;
  readonly onArchived?: () => void;
}) {
  const { colors } = useTheme();
  const { hostId } = props.target;
  const { hostLabel, projectFor, rows } = useMobileThreads();
  const { detail, more, problem, reload, runs } = useAutomationDetail(props.target);
  const changes = useAutomationChange(hostId);
  const { busy, change } = changes;
  const { onChanged } = props;
  const run = useCallback(
    async (command: AutomationClientCommand, done: string) => {
      const answer = await change(command, done);
      // Read again whatever was answered: a refusal says this page is behind.
      if (answer !== undefined) {
        await reload();
        onChanged?.();
      }
      return answer;
    },
    [change, onChanged, reload],
  );
  const styles = useMemo(
    () =>
      StyleSheet.create({
        content: { flexGrow: 1, paddingTop: space.sm, paddingBottom: space.xl * 2 },
        waiting: { flex: 1, minHeight: 200, alignItems: "center", justifyContent: "center" },
        head: {
          width: "100%",
          maxWidth: STAGE_COLUMN_WIDTH,
          alignSelf: "center",
          paddingHorizontal: space.md,
          marginBottom: space.md,
          gap: 6,
        },
        name: { ...typography.heading, color: colors.textStrong },
        state: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 6 },
        stateText: { ...typography.detail, color: colors.textSecondary },
        buttons: {
          flexDirection: "row",
          flexWrap: "wrap",
          gap: space.sm,
          marginTop: space.xs,
        },
      }),
    [colors],
  );

  const page = (children: ReactNode) => {
    const scroll = {
      contentContainerStyle: styles.content,
      keyboardShouldPersistTaps: "handled" as const,
      refreshControl: (
        <RefreshControl
          onRefresh={() => void reload()}
          refreshing={false}
          tintColor={colors.accent}
        />
      ),
    };
    return props.beside === true ? (
      <ScrollView {...scroll}>{children}</ScrollView>
    ) : (
      <PageScroll {...scroll}>{children}</PageScroll>
    );
  };

  if (detail === undefined) {
    return page(
      problem === undefined ? (
        <View style={styles.waiting}>
          <ActivityIndicator
            accessibilityLabel={AUTOMATIONS_COPY.loading}
            color={colors.textSecondary}
          />
        </View>
      ) : (
        <EmptyPlace
          actions={[{ label: AUTOMATIONS_COPY.retry, onPress: () => void reload() }]}
          icon="alert-circle-outline"
          text={`${AUTOMATIONS_COPY.unavailableTitle} ${AUTOMATIONS_COPY.notRead[problem]}`}
        />
      ),
    );
  }

  const { automation, finishWait } = detail;
  const name = formatScreenshotSafeLabel(automation.displayName);
  const active = runs.find((entry) => automationRunIsActive(entry.lifecycle));
  const latest = active ?? runs[0];
  const archived = automation.lifecycle === "archived";
  const failure =
    !archived && (latest?.lifecycle === "failed" || latest?.lifecycle === "interrupted")
      ? latest
      : undefined;
  const history = failure === undefined ? runs : runs.slice(1);
  const now = new Date().toISOString();
  const base = { automationId: automation.id, expectedVersion: automation.version };
  // The ids are phone-made UUIDs, which the command carries as branded text.
  const send = (command: object, done: string) =>
    void run({ ...base, ...command } as AutomationClientCommand, done);
  const openThread = (entry: AutomationRun) => {
    const thread = automationRunThreadTarget(entry);
    if (thread === undefined) return;
    const row = inboxRowFromDeepLinkTarget({ hostId, ...thread }, rows);
    if (row === undefined) return;
    props.onOpenThread(rows.includes(row) ? row : { ...row, title: automation.displayName });
  };
  const runRow = (entry: AutomationRun, last: boolean) => (
    <RunRow
      busy={busy}
      key={String(entry.id)}
      last={last}
      prominent={entry === failure}
      run={entry}
      {...(entry.threadId === undefined ? {} : { onOpen: () => openThread(entry) })}
      {...(active === undefined && automationRunCanRetry(automation, entry)
        ? {
            onRetry: () =>
              send(
                {
                  kind: "run-now-automation",
                  retryRunId: entry.id,
                  runNowRequestId: mobileId(),
                },
                DONE.retried,
              ),
          }
        : {})}
    />
  );
  const archive = () =>
    askFirst({
      title: AUTOMATIONS_COPY.archiveTitle(name),
      body: AUTOMATIONS_COPY.archiveBody(name),
      cancel: AUTOMATIONS_COPY.cancel,
      confirm: AUTOMATIONS_COPY.archiveConfirm,
      onConfirm: () => {
        void run({ kind: "archive-automation", ...base }, DONE.archived).then((answer) => {
          if (answer?.status === "done") props.onArchived?.();
        });
      },
    });
  const state = archived
    ? undefined
    : automation.blockedReason !== undefined
      ? AUTOMATIONS_COPY.blocked
      : automation.lifecycle === "paused"
        ? AUTOMATIONS_COPY.paused
        : undefined;
  const nextRun =
    automation.lifecycle === "enabled" && automation.nextDueAt !== null
      ? routineNextRunLabel(automation.nextDueAt, now, spokenLabels())
      : undefined;

  return page(
    <>
      <View style={styles.head}>
        <Text accessibilityRole="header" selectable style={styles.name}>
          {name}
        </Text>
        <View style={styles.state}>
          {active === undefined ? null : (
            <>
              <StateMark state={AUTOMATION_RUN_PRESENTATION[active.lifecycle]} />
              <Text
                style={[
                  styles.stateText,
                  {
                    color: statusInk(AUTOMATION_RUN_PRESENTATION[active.lifecycle].tone, colors),
                  },
                ]}
              >
                {tShared(AUTOMATION_RUN_PRESENTATION[active.lifecycle].label)}
              </Text>
            </>
          )}
          <Text style={styles.stateText} testID="mobile-automation-state">
            {[archived ? AUTOMATIONS_COPY.groups.archived : state, nextRun]
              .filter((part) => part !== undefined)
              .join(" · ")}
          </Text>
        </View>
      </View>
      <OutcomeNote outcome={changes.outcome} />
      {problem === undefined ? null : (
        <ListSection>
          <ListNote
            icon="alert-circle-outline"
            last
            text={AUTOMATIONS_COPY.stale(formatScreenshotSafeLabel(hostLabel(hostId)))}
          />
        </ListSection>
      )}
      {automation.blockedReason === undefined ? null : (
        <ListSection testID="mobile-automation-blocked">
          <ListNote
            icon="alert-circle-outline"
            last
            text={tShared(automationBlockedMessage(automation, runs))}
          />
        </ListSection>
      )}
      {failure === undefined ? null : (
        <ListSection testID="mobile-automation-failure">{runRow(failure, true)}</ListSection>
      )}
      {archived ? null : (
        <View style={[styles.head, styles.buttons]}>
          {active?.lifecycle === "awaiting-confirmation" ? (
            <ToolButton
              disabled={busy}
              label={AUTOMATIONS_COPY.sendNow}
              onPress={() =>
                send(
                  {
                    kind: "confirm-automation-run",
                    runId: active.id,
                    expectedRunVersion: active.version,
                  },
                  DONE.runConfirmed,
                )
              }
              primary
              testID="mobile-automation-send-now"
            />
          ) : null}
          {active === undefined ? (
            <ToolButton
              disabled={busy}
              label={AUTOMATIONS_COPY.runNow}
              onPress={() =>
                send({ kind: "run-now-automation", runNowRequestId: mobileId() }, DONE.runRequested)
              }
              testID="mobile-automation-run-now"
            />
          ) : (
            <ToolButton
              disabled={busy}
              label={AUTOMATIONS_COPY.cancelRun}
              onPress={() =>
                send(
                  {
                    kind: "cancel-current-automation-run",
                    runId: active.id,
                    cancelRunRequestId: mobileId(),
                    expectedRunVersion: active.version,
                  },
                  DONE.runCancelled,
                )
              }
              testID="mobile-automation-cancel-run"
            />
          )}
          {automation.lifecycle === "enabled" ? (
            <ToolButton
              disabled={busy}
              label={AUTOMATIONS_COPY.pause}
              onPress={() => send({ kind: "pause-automation" }, DONE.paused)}
              testID="mobile-automation-pause"
            />
          ) : (
            <ToolButton
              disabled={busy}
              label={AUTOMATIONS_COPY.resume}
              onPress={() => send({ kind: "resume-automation" }, DONE.resumed)}
              testID="mobile-automation-resume"
            />
          )}
          <ToolButton
            label={AUTOMATIONS_COPY.edit}
            onPress={props.onEdit}
            testID="mobile-automation-edit"
          />
          <ActionMenu
            icon="ellipsis-horizontal"
            label={t("More")}
            items={[
              {
                id: "archive",
                label: AUTOMATIONS_COPY.archive,
                icon: "archive-outline",
                disabled: busy,
                onPress: archive,
              },
            ]}
            testID="mobile-automation-more"
          />
        </View>
      )}
      {active?.lifecycle === "awaiting-confirmation" ? (
        <ListSection>
          <ListNote icon="alert-circle-outline" last text={AUTOMATIONS_COPY.awaitingConfirmation} />
        </ListSection>
      ) : null}
      {finishWait === undefined ? null : (
        <ListSection testID="mobile-automation-wait">
          <ListNote
            last={finishWait.state !== "missed" && finishWait.state !== "armed"}
            text={automationFinishWaitSummary(finishWait, spokenLabels())}
          />
          {finishWait.state === "missed" ? (
            <ListRow
              accessory="none"
              disabled={busy}
              icon="play-outline"
              label={AUTOMATIONS_COPY.runNow}
              onPress={() =>
                send(
                  {
                    kind: "run-missed-finish-wait",
                    waitId: finishWait.waitId,
                    runNowRequestId: mobileId(),
                  },
                  DONE.runRequested,
                )
              }
            />
          ) : null}
          {finishWait.state === "missed" || finishWait.state === "armed" ? (
            <ListRow
              accessory="none"
              disabled={busy}
              icon="close-circle-outline"
              label={AUTOMATIONS_COPY.cancelWait}
              last
              onPress={() =>
                send({ kind: "cancel-finish-wait", waitId: finishWait.waitId }, DONE.waitCancelled)
              }
            />
          ) : null}
        </ListSection>
      )}
      <AutomationFileInput
        automation={automation}
        changes={changes}
        run={run}
        source={detail.fileSource}
      />
      <AutomationEventInput
        automation={automation}
        changes={changes}
        notRun={detail.eventSourceNotRun}
        run={run}
        source={detail.eventSource}
      />
      <ListSection>
        <Fact
          label={AUTOMATIONS_COPY.schedule}
          testID="mobile-automation-schedule"
          value={scheduleLabel(automation.trigger)}
        />
        <Fact label={AUTOMATIONS_COPY.task} last value={automation.taskPrompt} />
      </ListSection>
      <ListSection title={AUTOMATIONS_COPY.whereItRuns}>
        <Fact
          label={AUTOMATIONS_COPY.computer}
          value={formatScreenshotSafeLabel(hostLabel(hostId))}
        />
        <Fact
          label={AUTOMATIONS_COPY.project}
          value={formatScreenshotSafeLabel(
            projectFor(hostId, String(automation.projectId))?.name ??
              AUTOMATIONS_COPY.projectUnnamed,
          )}
        />
        <Fact label={AUTOMATIONS_COPY.eachRun} last value={eachRunText(automation)} />
      </ListSection>
      <ListSection title={AUTOMATIONS_COPY.settings}>
        {settingsFacts(automation).map(({ label, value }, index, facts) => (
          <Fact key={label} label={label} last={index === facts.length - 1} value={value} />
        ))}
      </ListSection>
      {failure !== undefined && history.length === 0 && more === undefined ? null : (
        <ListSection testID="mobile-automation-history" title={AUTOMATIONS_COPY.runHistory}>
          {latest === undefined ? <ListNote last text={AUTOMATIONS_COPY.noRuns} /> : null}
          {history.map((entry, index) =>
            runRow(entry, index === history.length - 1 && more === undefined),
          )}
          {more?.failed === true ? <ListNote text={AUTOMATIONS_COPY.runsNotRead} /> : null}
          {more === undefined ? null : (
            <ListRow
              accessory="none"
              disabled={more.loading}
              label={AUTOMATIONS_COPY.moreRuns}
              last
              onPress={() => void more.load()}
              testID="mobile-automation-more-runs"
            />
          )}
        </ListSection>
      )}
    </>,
  );
}

function scheduleLabel(trigger: AutomationThreadDefinition["trigger"]): string {
  if (trigger.kind === "weekly-local" && new Set(trigger.weekdays).size === 7) {
    return t`Daily at ${trigger.localTime} (${trigger.timeZone})`;
  }
  return automationTriggerSummary(trigger, spokenLabels());
}

function eachRunText(automation: AutomationThreadDefinition): string {
  return automation.targetPolicy === "same-thread"
    ? [
        AUTOMATIONS_COPY.sameThreadEachRun,
        ...(automation.sessionPolicy === "fresh-each-run" ? [AUTOMATIONS_COPY.freshSession] : []),
      ].join(" · ")
    : AUTOMATIONS_COPY.newThreadEachRun;
}

function settingsFacts(
  automation: AutomationThreadDefinition,
): ReadonlyArray<{ readonly label: string; readonly value: string }> {
  return [
    { label: AUTOMATIONS_COPY.model, value: String(automation.executionProfile.modelId) },
    ...(automation.mode === THREAD_ROUTE.text
      ? []
      : [{ label: AUTOMATIONS_COPY.access, value: automationAccessLabel(automation) }]),
    {
      label: AUTOMATIONS_COPY.authority,
      value: tParts(automationAuthoritySummary(automation.authorityProfile)),
    },
    ...(automation.playbookName === undefined
      ? []
      : [
          {
            label: AUTOMATIONS_COPY.playbook,
            value: AUTOMATIONS_COPY.playbookStarts(automation.playbookName),
          },
        ]),
    ...(automation.quietWhenNothingToDo === true
      ? [{ label: AUTOMATIONS_COPY.quiet, value: AUTOMATIONS_COPY.on }]
      : []),
    ...(automation.agentMerge === "allowed"
      ? [{ label: AUTOMATIONS_COPY.mergesPullRequests, value: AUTOMATIONS_COPY.on }]
      : []),
    ...(routineMissedRunsApply(automation.trigger)
      ? [
          {
            label: AUTOMATIONS_COPY.missedRuns,
            value: tShared(automationMissedRunPolicyLabel(automation.missedRunPolicy)),
          },
        ]
      : []),
    {
      label: AUTOMATIONS_COPY.confirmation,
      value: AUTOMATIONS_COPY.confirmedAt(
        automation.deliveryTarget.summary,
        formatAutomationInstant(automation.deliveryTarget.confirmedAt, spokenLabels()),
      ),
    },
  ];
}

/** One run: how it went, when and why it started, and its thread. */
function RunRow(props: {
  readonly run: AutomationRun;
  readonly busy: boolean;
  readonly last: boolean;
  readonly prominent: boolean;
  readonly onOpen?: () => void;
  readonly onRetry?: () => void;
}) {
  const { colors } = useTheme();
  const { run } = props;
  const state = AUTOMATION_RUN_PRESENTATION[run.lifecycle];
  const words = [
    run.failure?.message,
    run.reportedResult === undefined
      ? undefined
      : AUTOMATIONS_COPY.runResult(
          tShared(automationRunResultLabel(run.reportedResult.outcome)),
          run.reportedResult.summary,
        ),
  ].filter((part): part is string => part !== undefined);
  return (
    <View
      style={[
        styles.run,
        props.last
          ? null
          : { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.hairline },
      ]}
      testID={`mobile-automation-run-${String(run.id)}`}
    >
      <View style={styles.runHead}>
        <StateMark state={state} />
        <Text style={[typography.detail, { color: statusInk(state.tone, colors) }]}>
          {tShared(state.label)}
        </Text>
        <Text style={[typography.meta, styles.when, { color: colors.textTertiary }]}>
          {`${automationRunKindLabel(run)} · ${formatAutomationInstant(run.claimedAt, spokenLabels())}`}
        </Text>
      </View>
      {words.map((text) => (
        <Text key={text} selectable style={[typography.detail, { color: colors.textSecondary }]}>
          {text}
        </Text>
      ))}
      {props.onOpen === undefined && props.onRetry === undefined ? null : (
        <View style={styles.runButtons}>
          {props.onRetry === undefined ? null : (
            <ToolButton
              disabled={props.busy}
              label={AUTOMATIONS_COPY.retryRun}
              onPress={props.onRetry}
              primary={props.prominent}
              testID={`mobile-automation-retry-${String(run.id)}`}
            />
          )}
          {props.onOpen === undefined ? null : (
            <ToolButton
              accessibilityLabel={AUTOMATIONS_COPY.openThreadOf(
                formatAutomationInstant(run.claimedAt, spokenLabels()),
              )}
              label={AUTOMATIONS_COPY.openThread}
              onPress={props.onOpen}
            />
          )}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  run: { marginLeft: space.md, paddingRight: space.md, paddingVertical: 10, gap: 4 },
  runHead: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 },
  when: { marginLeft: "auto" },
  runButtons: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
});
