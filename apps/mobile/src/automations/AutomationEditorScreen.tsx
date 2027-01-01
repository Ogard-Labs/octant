import { THREAD_ROUTES, THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  readMobileAutomation,
  readMobileAutomationCatalog,
  type MobileAutomationCatalog,
} from "@octant/client-runtime/mobile-automations-client";
import {
  decodeAggregateVersion,
  decodeAutomationId,
  decodeAutomationThreadId,
  type AutomationMode,
  type AutomationThreadDefinition,
} from "@octant/contracts";
import { automationAuthoritySummary } from "@octant/domain/automation-center-model";
import { automationThreadOptions } from "@octant/domain/automation-editor-catalog";
import { routineScheduleLabel } from "@octant/domain/routine-presentation";
import {
  draftRoutineFromRequest,
  ROUTINE_REQUEST_SUGGESTIONS,
} from "@octant/domain/routine-request-draft";
import { usePreventRemove, useNavigation } from "@react-navigation/native";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AccessibilityInfo, ActivityIndicator, StyleSheet, View } from "react-native";
import { space, typography, useTheme } from "../../design-system";
import { useMobileThreads } from "../inbox/MobileThreadsContext";
import { STAGE_COLUMN_WIDTH } from "../navigation/columns";
import { PageScroll } from "../navigation/pageScroll";
import { ScreenBody } from "../navigation/ScreenBody";
import { ScreenHeader } from "../navigation/ScreenHeader";
import { mobileId } from "../runtime/mobileId";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { useMobileSession } from "../session/MobileSessionContext";
import { askFirst } from "../ui/askFirst";
import { ChipStrip } from "../ui/ChipStrip";
import { ChoiceRow } from "../ui/ChoiceRow";
import { EmptyPlace } from "../ui/EmptyPlace";
import { hapticFailure } from "../ui/haptics";
import { KeyboardScroll } from "../ui/KeyboardScroll";
import { ModelPickerSheet } from "../ui/ModelPickerSheet";
import { ListNote, ListRow, ListSection } from "../ui/NativeChrome";
import { SegmentedControl } from "../ui/SegmentedControl";
import { SwitchRow } from "../ui/SwitchRow";
import { Text } from "../ui/Text";
import { ToolButton } from "../ui/ToolButton";
import { OutcomeNote, TextField } from "./AutomationFields";
import { AutomationScheduleFields, AutomationWaitField } from "./AutomationScheduleFields";
import { AUTOMATIONS_COPY } from "./automationsCopy";
import {
  automationEditorOffer,
  automationEditorResult,
  automationEditorStateOf,
  newAutomationEditorState,
  withAutomationComputer,
  withAutomationMode,
  withAutomationProject,
  withDescribedAutomation,
  type AutomationEditorState,
} from "./automationEditorState";
import type { AutomationTarget } from "./automationsPresentation";
import { useAutomationChange } from "./useAutomationChange";
import { automationReadProblem, type AutomationReadProblem } from "./automationReads";
import { spokenLabels, tParts, tShared } from "../language/translate";

const MODES: ReadonlyArray<{ readonly id: AutomationMode; readonly label: string }> =
  THREAD_ROUTES.map((id) => ({ id, label: AUTOMATIONS_COPY.projectKinds[id] }));

function phoneTimeZone(): string {
  return new Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/**
 * The form an automation is made and changed in. What it offers is the
 * computer's own list of Projects, profiles, models and event sources, and the
 * definition is built by the code the computer's editor uses. The computer
 * checks it again and has the last word.
 */
export function AutomationEditorScreen(props: {
  /** The computer a new one goes to, or the one an existing one lives on. */
  readonly hostId: string | undefined;
  /** Absent for a new automation. */
  readonly automationId?: string | undefined;
  readonly onSaved: (target: AutomationTarget) => void;
}) {
  const { transports, transportForHost } = useMobileSession();
  const { hostLabel } = useMobileThreads();
  const [hostId, setHostId] = useState(() => props.hostId ?? transports[0]?.hostId);
  const [read, setRead] = useState<
    | {
        readonly kind: "ready";
        readonly hostId: string;
        readonly catalog: MobileAutomationCatalog;
        readonly initial: AutomationThreadDefinition | undefined;
      }
    | { readonly kind: "failed"; readonly problem: AutomationReadProblem }
  >();
  const [attempt, setAttempt] = useState(0);
  // What was entered before the person picked another computer for it.
  const [carried, setCarried] = useState<AutomationEditorState>();
  // Which phone confirmed the settings, for the computer's record of it.
  const [actorId] = useState(mobileId);
  const readers = useRef({ transportForHost, hostLabel });
  readers.current = { transportForHost, hostLabel };
  // The first connected computer stands in until the person picks one.
  const firstHost = transports[0]?.hostId;
  useEffect(() => {
    if (hostId === undefined && firstHost !== undefined) setHostId(firstHost);
  }, [firstHost, hostId]);

  useEffect(() => {
    if (hostId === undefined) return;
    let gone = false;
    setRead(undefined);
    const load = async () => {
      const transport = readers.current.transportForHost(hostId);
      if (transport === undefined) return { kind: "failed", problem: "unreachable" } as const;
      const [catalog, detail] = await Promise.all([
        readMobileAutomationCatalog(transport, {
          hostLabel: readers.current.hostLabel(hostId),
          actorId,
        }),
        props.automationId === undefined
          ? undefined
          : readMobileAutomation(transport, props.automationId),
      ]);
      if (catalog.status !== "loaded") {
        return { kind: "failed", problem: automationReadProblem(catalog) } as const;
      }
      if (detail !== undefined && detail.status !== "loaded") {
        return { kind: "failed", problem: automationReadProblem(detail) } as const;
      }
      return {
        kind: "ready",
        hostId,
        catalog: catalog.value,
        initial: detail?.value.automation,
      } as const;
    };
    void load().then((next) => {
      if (!gone) setRead(next);
    });
    return () => {
      gone = true;
    };
  }, [actorId, attempt, hostId, props.automationId]);

  const editing = props.automationId !== undefined;
  return (
    <ScreenBody style={styles.fill} testID="mobile-automation-editor">
      <ScreenHeader
        title={editing ? AUTOMATIONS_COPY.editAutomation : AUTOMATIONS_COPY.newAutomation}
        {...(hostId === undefined
          ? {}
          : { subtitle: formatScreenshotSafeLabel(hostLabel(hostId)) })}
      />
      {hostId === undefined ? (
        <PageScroll contentContainerStyle={styles.empty}>
          <EmptyPlace text={AUTOMATIONS_COPY.noComputer} />
        </PageScroll>
      ) : read?.kind === "failed" ? (
        <PageScroll contentContainerStyle={styles.empty}>
          <EmptyPlace
            actions={[
              { label: AUTOMATIONS_COPY.retry, onPress: () => setAttempt((count) => count + 1) },
            ]}
            text={`${AUTOMATIONS_COPY.choicesUnavailable} ${AUTOMATIONS_COPY.notRead[read.problem]}`}
          />
        </PageScroll>
      ) : read === undefined || read.hostId !== hostId ? (
        <View style={styles.waiting}>
          <ActivityIndicator accessibilityLabel={AUTOMATIONS_COPY.loadingChoices} />
        </View>
      ) : (
        <AutomationForm
          catalog={read.catalog}
          hostId={hostId}
          initial={read.initial}
          key={hostId}
          carried={carried}
          onPickHost={(next, state) => {
            setCarried(withAutomationComputer(state));
            setHostId(next);
          }}
          onSaved={props.onSaved}
        />
      )}
    </ScreenBody>
  );
}

function AutomationForm(props: {
  readonly hostId: string;
  readonly catalog: MobileAutomationCatalog;
  readonly initial: AutomationThreadDefinition | undefined;
  readonly carried: AutomationEditorState | undefined;
  readonly onPickHost: (hostId: string, state: AutomationEditorState) => void;
  readonly onSaved: (target: AutomationTarget) => void;
}) {
  const { carried, catalog, hostId, initial } = props;
  const { colors } = useTheme();
  const navigation = useNavigation();
  const { transports } = useMobileSession();
  const { hostLabel, modelPreferences, rows } = useMobileThreads();
  const changes = useAutomationChange(hostId);
  const [zone] = useState(phoneTimeZone);
  const [state, setState] = useState<AutomationEditorState>(() =>
    initial === undefined
      ? (carried ?? newAutomationEditorState({ now: new Date(), timeZone: zone }))
      : automationEditorStateOf(initial, { now: new Date(), timeZone: zone }),
  );
  const [touched, setTouched] = useState(carried !== undefined);
  // One id for the whole form, so saving again after no answer cannot make a second one.
  const [newId] = useState(mobileId);
  const [saved, setSaved] = useState<AutomationTarget>();
  const [issues, setIssues] = useState<ReadonlyArray<string>>([]);
  const [request, setRequest] = useState("");
  const [readAs, setReadAs] = useState<string>();
  const [modelsOpen, setModelsOpen] = useState(false);
  const edit = useCallback((update: (previous: AutomationEditorState) => AutomationEditorState) => {
    setTouched(true);
    setState(update);
  }, []);
  const set = (patch: Partial<AutomationEditorState>) =>
    edit((previous) => ({ ...previous, ...patch }));

  const threads = useMemo(() => {
    const open = (mode: AutomationMode) =>
      rows
        .filter((row) => row.hostId === hostId && row.mode === mode)
        .map((row) => ({
          threadId: row.threadId,
          title: row.title,
          ...(row.projectId === undefined ? {} : { projectId: String(row.projectId) }),
          ...(row.completedAt === undefined ? {} : { completedAt: row.completedAt }),
          ...(row.legacyDone === true ? { markedDone: true } : {}),
        }));
    return automationThreadOptions({
      [THREAD_ROUTE.text]: open(THREAD_ROUTE.text),
      [THREAD_ROUTE.folder]: open(THREAD_ROUTE.folder),
      [THREAD_ROUTE.checkout]: open(THREAD_ROUTE.checkout),
    });
  }, [hostId, rows]);
  const offer = useMemo(
    () => automationEditorOffer(state, catalog, threads, initial),
    [catalog, initial, state, threads],
  );

  // Leaves once the guard below has seen that there is nothing left to lose.
  usePreventRemove(touched && saved === undefined, ({ data }) => {
    askFirst({
      title:
        initial === undefined
          ? AUTOMATIONS_COPY.discardTitle
          : AUTOMATIONS_COPY.discardChangesTitle,
      cancel: AUTOMATIONS_COPY.keepEditing,
      confirm: AUTOMATIONS_COPY.discard,
      onConfirm: () => navigation.dispatch(data.action),
    });
  });
  const { onSaved } = props;
  useEffect(() => {
    if (saved !== undefined) onSaved(saved);
  }, [onSaved, saved]);

  const describe = (words: string) => {
    if (words.trim() === "") return;
    const now = new Date();
    const draft = draftRoutineFromRequest(words, { now: now.toISOString(), timeZone: zone });
    edit((previous) => withDescribedAutomation(previous, draft, { now, timeZone: zone }));
    const heard =
      draft.trigger === undefined
        ? AUTOMATIONS_COPY.describeNoSchedule
        : AUTOMATIONS_COPY.describeRead(routineScheduleLabel(draft.trigger, spokenLabels()));
    setReadAs(heard);
    AccessibilityInfo.announceForAccessibility(heard);
  };

  const save = async () => {
    changes.clear();
    const result = automationEditorResult(state, offer, catalog, initial, {
      now: new Date().toISOString(),
      generateId: mobileId,
    });
    if (result.kind === "invalid") {
      setIssues(result.issues);
      hapticFailure();
      AccessibilityInfo.announceForAccessibility(
        `${AUTOMATIONS_COPY.fixFirst}. ${result.issues.join(" ")}`,
      );
      return;
    }
    setIssues([]);
    const placement =
      result.targetThreadId === undefined
        ? {}
        : { targetThreadId: decodeAutomationThreadId(result.targetThreadId) };
    const automationId = initial?.id ?? decodeAutomationId(newId);
    const answer = await changes.change(
      {
        ...(initial === undefined
          ? { kind: "create-automation" as const, expectedVersion: decodeAggregateVersion(0) }
          : { kind: "update-automation" as const, expectedVersion: initial.version }),
        automationId,
        definition: result.draft,
        ...placement,
      },
      initial === undefined ? AUTOMATIONS_COPY.done.created : AUTOMATIONS_COPY.done.updated,
    );
    if (answer?.status === "done") setSaved({ hostId, automationId: String(automationId) });
  };

  const { mode, trigger } = state;
  const inThread = state.targetPolicy === "same-thread";
  const chosenModel = offer.model;
  const listedModel = catalog.models.find(
    (model) =>
      model.mode === mode &&
      model.modelId === chosenModel?.modelId &&
      model.providerInstanceId === chosenModel.providerInstanceId,
  );
  const modelKey = (model: { readonly providerInstanceId: string; readonly modelId: string }) =>
    `${model.providerInstanceId}\n${model.modelId}`;

  return (
    <KeyboardScroll contentContainerStyle={styles.content} keyboardDismissMode="interactive">
      {initial === undefined ? (
        <>
          <ListSection
            footer={readAs ?? AUTOMATIONS_COPY.describeNote}
            testID="mobile-automation-describe"
            title={AUTOMATIONS_COPY.describe}
          >
            <TextField
              label={AUTOMATIONS_COPY.describeLabel}
              last
              multiline
              onChangeText={setRequest}
              placeholder={AUTOMATIONS_COPY.describePlaceholder}
              testID="mobile-automation-request"
              value={request}
            />
            <View style={styles.buttons}>
              <ToolButton
                disabled={request.trim() === ""}
                label={AUTOMATIONS_COPY.describeUse}
                onPress={() => describe(request)}
                testID="mobile-automation-describe-use"
              />
            </View>
            <ChipStrip contentContainerStyle={styles.suggestions}>
              {ROUTINE_REQUEST_SUGGESTIONS.map((suggestion) => (
                <ToolButton
                  accessibilityLabel={`${tShared(suggestion.label)}: ${suggestion.request}`}
                  key={suggestion.label}
                  label={tShared(suggestion.label)}
                  onPress={() => {
                    setRequest(suggestion.request);
                    describe(suggestion.request);
                  }}
                />
              ))}
            </ChipStrip>
          </ListSection>
        </>
      ) : null}
      <ListSection>
        <TextField
          label={AUTOMATIONS_COPY.name}
          onChangeText={(displayName) => set({ displayName })}
          placeholder={AUTOMATIONS_COPY.namePlaceholder}
          testID="mobile-automation-name"
          value={state.displayName}
        />
        <TextField
          label={AUTOMATIONS_COPY.task}
          last
          multiline
          onChangeText={(taskPrompt) => set({ taskPrompt })}
          placeholder={AUTOMATIONS_COPY.taskPlaceholder}
          testID="mobile-automation-task"
          value={state.taskPrompt}
        />
      </ListSection>

      <ListSection
        footer={
          offer.projects.length === 0
            ? [
                AUTOMATIONS_COPY.noProjects,
                ...(mode === THREAD_ROUTE.checkout ? [AUTOMATIONS_COPY.noProjectsCode] : []),
              ].join(" ")
            : mode === THREAD_ROUTE.checkout && initial === undefined
              ? AUTOMATIONS_COPY.noProjectsCode
              : undefined
        }
        title={AUTOMATIONS_COPY.whereItRuns}
      >
        {initial === undefined && transports.length > 1 ? (
          <ChoiceRow
            divider
            label={AUTOMATIONS_COPY.computer}
            onSelect={(next) => props.onPickHost(next, state)}
            options={transports.map((transport) => ({
              id: transport.hostId,
              label: formatScreenshotSafeLabel(hostLabel(transport.hostId)),
            }))}
            selected={hostId}
            testID="mobile-automation-computer"
            title={AUTOMATIONS_COPY.computer}
          />
        ) : null}
        <View accessibilityLabel={AUTOMATIONS_COPY.projectKind} style={styles.segment}>
          <SegmentedControl
            onSelect={(next) => edit((previous) => withAutomationMode(previous, next, initial))}
            optionTestID={(id) => `mobile-automation-mode-${id}`}
            options={MODES}
            selected={mode}
            testID="mobile-automation-mode"
          />
        </View>
        <ChoiceRow
          label={AUTOMATIONS_COPY.project}
          onSelect={(id) => {
            const project = offer.projects.find((option) => String(option.projectId) === id);
            if (project !== undefined) {
              edit((previous) => withAutomationProject(previous, project));
            }
          }}
          options={offer.projects.map((project) => ({
            id: String(project.projectId),
            label: formatScreenshotSafeLabel(
              project.serverLocation === undefined
                ? project.name
                : `${project.name} — ${project.serverLocation}`,
            ),
          }))}
          selected={state.projectId}
          testID="mobile-automation-project"
          title={AUTOMATIONS_COPY.chooseProject}
        />
      </ListSection>

      {initial?.trigger.kind === "thread-finished" ? (
        <AutomationWaitField wait={initial.trigger} />
      ) : (
        <AutomationScheduleFields
          allowEvents={mode !== THREAD_ROUTE.text}
          allowFiles={mode !== THREAD_ROUTE.text && !offer.onServer}
          eventSources={catalog.editor.eventSources ?? []}
          missedRunPolicy={state.missedRunPolicy}
          onChange={(update) =>
            edit((previous) => ({ ...previous, trigger: update(previous.trigger) }))
          }
          onMissedRunPolicyChange={(missedRunPolicy) => set({ missedRunPolicy })}
          onServer={offer.onServer}
          phoneTimeZone={zone}
          trigger={trigger}
        />
      )}

      {offer.project === undefined ? null : (
        <ListSection
          footer={
            offer.profiles.length === 0
              ? AUTOMATIONS_COPY.noProfiles
              : offer.authority === undefined
                ? AUTOMATIONS_COPY.noAuthority
                : tParts(automationAuthoritySummary(offer.authority.receipt))
          }
          testID="mobile-automation-agent"
          title={AUTOMATIONS_COPY.runsWith}
        >
          {offer.profiles.length > 1 ? (
            <ChoiceRow
              divider
              label={AUTOMATIONS_COPY.profile}
              onSelect={(executionProfileId) => set({ executionProfileId, model: undefined })}
              options={offer.profiles.map((option) => ({
                id: String(option.receipt.profileId),
                label: option.label,
              }))}
              selected={String(offer.profile?.receipt.profileId ?? "")}
              testID="mobile-automation-profile"
              title={AUTOMATIONS_COPY.chooseProfile}
            />
          ) : null}
          <ListRow
            disabled={offer.models.length === 0}
            label={AUTOMATIONS_COPY.model}
            onPress={() => setModelsOpen(true)}
            testID="mobile-automation-model"
            {...(listedModel === undefined
              ? {
                  detail:
                    chosenModel === undefined
                      ? AUTOMATIONS_COPY.chooseModel
                      : AUTOMATIONS_COPY.modelNotListed(chosenModel.modelId),
                }
              : { detail: AUTOMATIONS_COPY.modelNamed(listedModel.label, listedModel.provider) })}
          />
          {offer.authorities.length > 1 ? (
            <ChoiceRow
              label={AUTOMATIONS_COPY.authorityProfile}
              onSelect={(authorityProfileId) => set({ authorityProfileId })}
              options={offer.authorities.map((option) => ({
                id: String(option.receipt.profileId),
                label: option.label,
              }))}
              selected={String(offer.authority?.receipt.profileId ?? "")}
              testID="mobile-automation-authority"
              title={AUTOMATIONS_COPY.chooseAuthority}
            />
          ) : null}
        </ListSection>
      )}
      <ModelPickerSheet
        modelPreferences={modelPreferences?.(hostId)}
        onClose={() => setModelsOpen(false)}
        onSelect={(id) => {
          const model = offer.models.find((option) => modelKey(option) === id);
          setModelsOpen(false);
          if (model !== undefined) {
            set({
              executionProfileId: String(offer.profile?.receipt.profileId ?? ""),
              model: { providerInstanceId: model.providerInstanceId, modelId: model.modelId },
            });
          }
        }}
        options={offer.models.map((model) => ({
          id: modelKey(model),
          label: model.label,
          driverKind: model.driverKind,
          providerInstanceId: model.providerInstanceId,
          providerLabel: model.provider,
        }))}
        selectedId={chosenModel === undefined ? undefined : modelKey(chosenModel)}
        visible={modelsOpen}
      />

      <ListSection
        footer={
          inThread && trigger.kind !== "once"
            ? AUTOMATIONS_COPY.freshNote
            : inThread && offer.threads.length === 0 && offer.currentThreadId === ""
              ? AUTOMATIONS_COPY.noThreads
              : undefined
        }
      >
        <ChoiceRow
          divider={inThread}
          label={AUTOMATIONS_COPY.eachRun}
          onSelect={(targetPolicy) => set({ targetPolicy })}
          options={[
            { id: "new-thread" as const, label: AUTOMATIONS_COPY.newThreadEachRun },
            { id: "same-thread" as const, label: AUTOMATIONS_COPY.sameThreadEachRun },
          ]}
          selected={state.targetPolicy}
          testID="mobile-automation-target"
          title={AUTOMATIONS_COPY.eachRun}
        />
        {inThread ? (
          <ChoiceRow
            divider={trigger.kind !== "once"}
            label={AUTOMATIONS_COPY.thread}
            onSelect={(targetThreadId) => set({ targetThreadId })}
            options={[
              ...(offer.currentThreadId !== "" &&
              !offer.threads.some((thread) => thread.threadId === offer.currentThreadId)
                ? [{ id: offer.currentThreadId, label: AUTOMATIONS_COPY.currentThread }]
                : []),
              ...offer.threads.map((thread) => ({
                id: thread.threadId,
                label: formatScreenshotSafeLabel(thread.title),
              })),
            ]}
            selected={state.targetThreadId}
            testID="mobile-automation-thread"
            title={AUTOMATIONS_COPY.chooseThread}
          />
        ) : null}
        {inThread && trigger.kind !== "once" ? (
          <SwitchRow
            label={AUTOMATIONS_COPY.freshEachRun}
            onValueChange={(freshSessionEachRun) => set({ freshSessionEachRun })}
            testID="mobile-automation-fresh"
            value={state.freshSessionEachRun}
          />
        ) : null}
      </ListSection>

      {mode === THREAD_ROUTE.text ? (
        <ListSection>
          <ListNote last text={AUTOMATIONS_COPY.memoryProjectAccess} />
        </ListSection>
      ) : (
        <>
          <ListSection
            footer={`${inThread ? AUTOMATIONS_COPY.accessInThread : AUTOMATIONS_COPY.accessNewThread} ${AUTOMATIONS_COPY.accessFull}`}
          >
            <ChoiceRow
              label={AUTOMATIONS_COPY.runAccess}
              onSelect={(runLevel) => set({ runLevel })}
              options={offer.runLevels.options}
              selected={offer.runLevels.shown}
              testID="mobile-automation-access"
              title={AUTOMATIONS_COPY.runAccess}
            />
          </ListSection>
          <ListSection footer={AUTOMATIONS_COPY.quietNote}>
            <SwitchRow
              label={AUTOMATIONS_COPY.quietSetting}
              onValueChange={(quietWhenNothingToDo) => set({ quietWhenNothingToDo })}
              testID="mobile-automation-quiet"
              value={state.quietWhenNothingToDo}
            />
          </ListSection>
        </>
      )}
      {mode === THREAD_ROUTE.checkout ? (
        <ListSection footer={AUTOMATIONS_COPY.mergeNote}>
          <SwitchRow
            label={AUTOMATIONS_COPY.mergeSetting}
            onValueChange={(mergesItsPullRequests) => set({ mergesItsPullRequests })}
            testID="mobile-automation-merge"
            value={state.mergesItsPullRequests}
          />
        </ListSection>
      ) : null}

      <ListSection>
        <SwitchRow
          label={AUTOMATIONS_COPY.confirmSetting}
          onValueChange={(runConfirmed) => set({ runConfirmed })}
          testID="mobile-automation-confirm"
          value={state.runConfirmed}
        />
      </ListSection>
      {issues.length === 0 ? null : (
        <View accessibilityRole="alert" style={styles.issues} testID="mobile-automation-issues">
          <Text style={[typography.detail, { color: colors.textStrong, fontWeight: "600" }]}>
            {AUTOMATIONS_COPY.fixFirst}
          </Text>
          {issues.map((issue) => (
            <Text key={issue} style={[typography.detail, { color: colors.danger }]}>
              {issue}
            </Text>
          ))}
        </View>
      )}
      <OutcomeNote outcome={changes.outcome} />
      <View style={styles.buttons}>
        <ToolButton
          busy={changes.busy}
          label={
            changes.busy
              ? AUTOMATIONS_COPY.saving
              : initial === undefined
                ? AUTOMATIONS_COPY.save
                : AUTOMATIONS_COPY.saveChanges
          }
          onPress={() => void save()}
          primary
          testID="mobile-automation-save"
        />
      </View>
    </KeyboardScroll>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  waiting: { flex: 1, alignItems: "center", justifyContent: "center" },
  empty: { flexGrow: 1 },
  content: { paddingTop: space.md, paddingBottom: space.xl * 2 },
  segment: { paddingHorizontal: space.md, paddingVertical: space.sm },
  suggestions: { gap: space.sm, paddingHorizontal: space.md, paddingBottom: space.sm },
  buttons: {
    width: "100%",
    maxWidth: STAGE_COLUMN_WIDTH,
    alignSelf: "center",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingBottom: space.sm,
  },
  issues: {
    width: "100%",
    maxWidth: STAGE_COLUMN_WIDTH,
    alignSelf: "center",
    gap: 4,
    paddingHorizontal: space.md,
    marginBottom: space.md,
  },
});
