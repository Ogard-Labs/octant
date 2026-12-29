import type {
  AutomationEventSourceChoice,
  AutomationMissedRunPolicy,
  AutomationThreadFinishedTrigger,
} from "@octant/contracts";
import {
  automationTriggerSummary,
  isValidAutomationTimeZone,
} from "@octant/domain/automation-center-model";
import {
  ROUTINE_WEEKDAY_OPTIONS,
  routineEventFieldNote,
  routineEventOwnItem,
  routineEventSourceKey,
  routineMissedRunOptions,
  routineMissedRunsApply,
  ROUTINE_OWN_ITEM_FIELDS,
  routineScheduleKindOptions,
  routineWaitingEventsPlaceholder,
  supportedTimeZones,
  withRoutineEventSource,
  type RoutineScheduleFormState,
} from "@octant/domain/routine-schedule-form";
import { isWebhookConditionField } from "@octant/domain/webhook-condition-form";
import { localInputFromUtcInstant } from "@octant/domain/local-date-time";
import { Fragment, useMemo, useState } from "react";
import { FlatList, Pressable, StyleSheet, View, useWindowDimensions } from "react-native";
import { radii, space, typography, useTheme } from "../../design-system";
import { BottomSheet } from "../ui/BottomSheet";
import { ChoiceRow } from "../ui/ChoiceRow";
import { DateTimeField } from "../ui/DateTimeField";
import { hapticSelect } from "../ui/haptics";
import { ListNote, ListRow, ListSection } from "../ui/NativeChrome";
import { Text, TextInput } from "../ui/Text";
import { AutomationConditionFields } from "./AutomationConditionFields";
import { TextField } from "./AutomationFields";
import {
  COMMON_TIME_ZONES,
  dateOfLocalTime,
  localTimeOfDate,
  matchingTimeZones,
} from "./automationEditorState";
import { AUTOMATIONS_COPY } from "./automationsCopy";
import { spokenLabels, t, tShared } from "../language/translate";

type ChangeSchedule = (
  update: (previous: RoutineScheduleFormState) => RoutineScheduleFormState,
) => void;

/** When an automation runs: the same choices, limits and words as the computer's editor. */
export function AutomationScheduleFields(props: {
  readonly trigger: RoutineScheduleFormState;
  readonly onChange: ChangeSchedule;
  readonly missedRunPolicy: AutomationMissedRunPolicy;
  readonly onMissedRunPolicyChange: (policy: AutomationMissedRunPolicy) => void;
  readonly allowFiles: boolean;
  readonly allowEvents: boolean;
  readonly onServer: boolean;
  readonly eventSources: ReadonlyArray<AutomationEventSourceChoice>;
  readonly phoneTimeZone: string;
}) {
  const { onChange, trigger } = props;
  const set = (patch: Partial<RoutineScheduleFormState>) =>
    onChange((previous) => ({ ...previous, ...patch }));
  const clocked = trigger.kind === "once" || trigger.kind === "interval";
  return (
    <ListSection
      footer={
        clocked
          ? AUTOMATIONS_COPY.phoneTimeNote(props.phoneTimeZone)
          : props.onServer
            ? AUTOMATIONS_COPY.serverFiles
            : undefined
      }
      testID="mobile-automation-when"
      title={AUTOMATIONS_COPY.when}
    >
      <ChoiceRow
        divider
        label={AUTOMATIONS_COPY.schedule}
        onSelect={(kind) => set({ kind })}
        options={routineScheduleKindOptions({
          fileArrivals: props.allowFiles,
          integrationEvents: props.allowEvents,
        })}
        selected={trigger.kind}
        testID="mobile-automation-schedule-kind"
        title={AUTOMATIONS_COPY.schedule}
      />
      {trigger.kind === "once" ? (
        <InstantFields
          label={AUTOMATIONS_COPY.runAt}
          onChange={(onceLocal) => set({ onceLocal })}
          value={trigger.onceLocal}
        />
      ) : trigger.kind === "interval" ? (
        <>
          <InstantFields
            label={AUTOMATIONS_COPY.startsAt}
            onChange={(anchorLocal) => set({ anchorLocal })}
            value={trigger.anchorLocal}
          />
          <TextField
            keyboardType="number-pad"
            label={AUTOMATIONS_COPY.repeatEvery}
            onChangeText={(intervalMinutes) => set({ intervalMinutes })}
            testID="mobile-automation-interval"
            value={trigger.intervalMinutes}
          />
        </>
      ) : trigger.kind === "weekly-local" ? (
        <>
          <Weekdays onChange={(weekdays) => set({ weekdays })} value={trigger.weekdays} />
          <DateTimeField
            label={AUTOMATIONS_COPY.timeOfDay}
            mode="time"
            onChange={(next) => set({ localTime: localTimeOfDate(next) })}
            value={dateOfLocalTime(trigger.localTime)}
          />
          <TimeZoneRow
            onChange={(timeZone) => set({ timeZone })}
            phoneTimeZone={props.phoneTimeZone}
            value={trigger.timeZone}
          />
        </>
      ) : trigger.kind === "file-arrival" ? (
        <FileFields set={set} trigger={trigger} />
      ) : (
        <EventFields onChange={onChange} set={set} sources={props.eventSources} trigger={trigger} />
      )}
      {routineMissedRunsApply(trigger) ? (
        <ChoiceRow
          label={AUTOMATIONS_COPY.missedRuns}
          onSelect={props.onMissedRunPolicyChange}
          options={routineMissedRunOptions(trigger.kind)}
          selected={props.missedRunPolicy}
          testID="mobile-automation-missed"
          title={AUTOMATIONS_COPY.missedRuns}
        />
      ) : null}
    </ListSection>
  );
}

/** What an automation that waits on another thread waits for; it is fixed when the wait is set up. */
export function AutomationWaitField(props: { readonly wait: AutomationThreadFinishedTrigger }) {
  return (
    <ListSection
      footer={AUTOMATIONS_COPY.waitFixed}
      testID="mobile-automation-when"
      title={AUTOMATIONS_COPY.when}
    >
      <ListRow
        detail={automationTriggerSummary(props.wait, spokenLabels())}
        detailLines={3}
        label={AUTOMATIONS_COPY.schedule}
        last
      />
    </ListSection>
  );
}

/** A date and a time for one instant, held as the form holds it: local and unzoned. */
function InstantFields(props: {
  readonly label: string;
  readonly value: string;
  readonly onChange: (local: string) => void;
}) {
  const parsed = new Date(props.value);
  const value = Number.isFinite(parsed.getTime()) ? parsed : new Date();
  const change = (next: Date) => props.onChange(localInputFromUtcInstant(next.toISOString()));
  return (
    <>
      <DateTimeField
        label={props.label}
        minimum={new Date()}
        mode="date"
        onChange={change}
        value={value}
      />
      <DateTimeField label={AUTOMATIONS_COPY.time} mode="time" onChange={change} value={value} />
    </>
  );
}

function Weekdays(props: {
  readonly value: ReadonlySet<number>;
  readonly onChange: (days: ReadonlySet<number>) => void;
}) {
  const { colors } = useTheme();
  const scale = Math.max(1, useWindowDimensions().fontScale);
  const styles = useMemo(
    () =>
      StyleSheet.create({
        group: { paddingHorizontal: space.md, paddingVertical: 10, gap: space.sm },
        label: { ...typography.caption, color: colors.textSecondary },
        days: { flexDirection: "row", flexWrap: "wrap", rowGap: 6, marginHorizontal: -2 },
        day: {
          minWidth: 44 * scale,
          maxWidth: 96 * scale,
          minHeight: 44,
          flexGrow: 1,
          flexBasis: 0,
          paddingHorizontal: 2,
        },
        // The whole target takes a tap; the gaps between days are drawn inside it.
        face: {
          flex: 1,
          alignItems: "center",
          justifyContent: "center",
          borderRadius: radii.sm,
          backgroundColor: colors.control,
        },
        chosen: { backgroundColor: colors.proceedFill },
        name: { ...typography.detail, color: colors.textPrimary },
        chosenName: { color: colors.proceedLabel, fontWeight: "600" },
      }),
    [colors, scale],
  );
  return (
    <View accessibilityLabel={AUTOMATIONS_COPY.weekdays} style={styles.group}>
      <Text style={styles.label}>{AUTOMATIONS_COPY.weekdays}</Text>
      <View style={styles.days}>
        {ROUTINE_WEEKDAY_OPTIONS.map(({ label, value }) => {
          const chosen = props.value.has(value);
          return (
            <Pressable
              accessibilityLabel={AUTOMATIONS_COPY.weekdayNames[value]}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: chosen }}
              key={value}
              onPress={() => {
                const days = new Set(props.value);
                if (!days.delete(value)) days.add(value);
                hapticSelect();
                props.onChange(days);
              }}
              style={styles.day}
              testID={`mobile-automation-day-${String(value)}`}
            >
              <View style={[styles.face, chosen ? styles.chosen : null]}>
                <Text style={[styles.name, chosen ? styles.chosenName : null]}>{label}</Text>
              </View>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

function TimeZoneRow(props: {
  readonly value: string;
  readonly phoneTimeZone: string;
  readonly onChange: (zone: string) => void;
}) {
  const { colors } = useTheme();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const zones = useMemo(() => {
    const listed = supportedTimeZones();
    return [
      props.phoneTimeZone,
      ...(listed.length === 0 ? COMMON_TIME_ZONES : listed).filter(
        (zone) => zone !== props.phoneTimeZone,
      ),
    ];
  }, [props.phoneTimeZone]);
  const found = useMemo(
    () => matchingTimeZones(query, zones, isValidAutomationTimeZone),
    [query, zones],
  );
  const styles = useMemo(
    () =>
      StyleSheet.create({
        search: {
          minHeight: 44,
          marginHorizontal: space.md,
          marginVertical: space.sm,
          paddingHorizontal: space.md,
          borderRadius: radii.md,
          backgroundColor: colors.control,
          color: colors.textPrimary,
          fontSize: typography.body.fontSize,
        },
        list: { flex: 1 },
      }),
    [colors],
  );
  const close = () => {
    setOpen(false);
    setQuery("");
  };
  return (
    <>
      <ListRow
        accessibilityLabel={`${AUTOMATIONS_COPY.timeZone}, ${props.value}`}
        label={AUTOMATIONS_COPY.timeZone}
        onPress={() => setOpen(true)}
        testID="mobile-automation-timezone"
        value={props.value}
      />
      <BottomSheet
        onClose={close}
        size="full"
        testID="mobile-automation-timezones"
        title={AUTOMATIONS_COPY.timeZone}
        visible={open}
      >
        <TextInput
          accessibilityLabel={AUTOMATIONS_COPY.searchTimeZones}
          autoCapitalize="none"
          autoCorrect={false}
          onChangeText={setQuery}
          placeholder={AUTOMATIONS_COPY.searchTimeZones}
          placeholderTextColor={colors.textTertiary}
          style={styles.search}
          testID="mobile-automation-timezone-search"
          value={query}
        />
        <FlatList
          data={found}
          keyExtractor={(zone) => zone}
          keyboardShouldPersistTaps="handled"
          ListEmptyComponent={<ListNote last text={AUTOMATIONS_COPY.noTimeZones} />}
          renderItem={({ item }) => (
            <ListRow
              accessory={item === props.value ? "check" : "none"}
              label={item.replaceAll("_", " ")}
              onPress={() => {
                hapticSelect();
                props.onChange(item);
                close();
              }}
              {...(item === props.phoneTimeZone ? { detail: AUTOMATIONS_COPY.phoneTimeZone } : {})}
            />
          )}
          style={styles.list}
        />
      </BottomSheet>
    </>
  );
}

function FileFields(props: {
  readonly trigger: RoutineScheduleFormState;
  readonly set: (patch: Partial<RoutineScheduleFormState>) => void;
}) {
  const { set, trigger } = props;
  return (
    <>
      <TextField
        autoCapitalize="none"
        autoCorrect={false}
        label={AUTOMATIONS_COPY.fileDirectory}
        note={AUTOMATIONS_COPY.fileDirectoryNote}
        onChangeText={(fileDirectory) => set({ fileDirectory })}
        placeholder={t("Inbox")}
        testID="mobile-automation-folder"
        value={trigger.fileDirectory}
      />
      <TextField
        autoCapitalize="none"
        autoCorrect={false}
        label={AUTOMATIONS_COPY.fileSuffixes}
        note={AUTOMATIONS_COPY.fileSuffixesNote}
        onChangeText={(fileExtensions) => set({ fileExtensions })}
        placeholder={t("pdf, txt")}
        value={trigger.fileExtensions}
      />
      <TextField
        autoCapitalize="none"
        autoCorrect={false}
        label={AUTOMATIONS_COPY.fileExclusions}
        note={AUTOMATIONS_COPY.fileExclusionsNote}
        onChangeText={(fileExclusions) => set({ fileExclusions })}
        placeholder={t("processed, output")}
        value={trigger.fileExclusions}
      />
      <TextField
        keyboardType="number-pad"
        label={AUTOMATIONS_COPY.settle}
        onChangeText={(settleSeconds) => set({ settleSeconds })}
        value={trigger.settleSeconds}
      />
      <TextField
        keyboardType="number-pad"
        label={AUTOMATIONS_COPY.stopAfter}
        note={AUTOMATIONS_COPY.filePreview}
        onChangeText={(automaticStartLimit) => set({ automaticStartLimit })}
        value={trigger.automaticStartLimit}
      />
    </>
  );
}

function EventFields(props: {
  readonly trigger: RoutineScheduleFormState;
  readonly sources: ReadonlyArray<AutomationEventSourceChoice>;
  readonly onChange: ChangeSchedule;
  readonly set: (patch: Partial<RoutineScheduleFormState>) => void;
}) {
  const { onChange, set, sources, trigger } = props;
  const chosenKey = routineEventSourceKey(trigger);
  const source = sources.find((choice) => routineEventSourceKey(choice) === chosenKey);
  const ownItem = routineEventOwnItem(source, trigger.eventFilters);
  const missedRunsApply = routineMissedRunsApply(trigger);
  const conditionIds = (source?.fields ?? [])
    .map((field) => field.id)
    .filter((id) => isWebhookConditionField(trigger.integrationId, id));
  return (
    <>
      {sources.length === 0 ? (
        <ListNote icon="alert-circle-outline" text={AUTOMATIONS_COPY.noEventSources} />
      ) : (
        <>
          <ChoiceRow
            divider
            label={AUTOMATIONS_COPY.eventSource}
            onSelect={(key) => {
              const next = sources.find((choice) => routineEventSourceKey(choice) === key);
              if (next !== undefined)
                onChange((previous) => withRoutineEventSource(previous, next));
            }}
            options={sources.map((choice) => ({
              id: routineEventSourceKey(choice),
              label: choice.label,
            }))}
            selected={source === undefined ? "" : chosenKey}
            testID="mobile-automation-event-source"
            title={AUTOMATIONS_COPY.chooseEventSource}
          />
          <ListNote text={AUTOMATIONS_COPY.eventTextNote} />
        </>
      )}
      {source?.fields.map((field) => {
        if (conditionIds.includes(field.id))
          return field.id === conditionIds[0] ? (
            <AutomationConditionFields
              key="conditions"
              offeredIds={conditionIds}
              onChange={onChange}
              trigger={trigger}
            />
          ) : null;
        const value = trigger.eventFilters[field.id] ?? "";
        const change = (next: string) =>
          onChange((previous) => ({
            ...previous,
            eventFilters: { ...previous.eventFilters, [field.id]: next },
          }));
        const notes = [
          tShared(routineEventFieldNote(field, trigger.eventFilters)),
          ownItem !== undefined && ROUTINE_OWN_ITEM_FIELDS[ownItem] === field.id
            ? AUTOMATIONS_COPY.ownItemNotes[ownItem]
            : undefined,
        ].filter((note) => note !== undefined);
        return (
          <Fragment key={field.id}>
            <TextField
              autoCapitalize="none"
              autoCorrect={false}
              label={field.required ? AUTOMATIONS_COPY.requiredField(field.label) : field.label}
              maxLength={256}
              note={notes.length === 0 ? undefined : notes.join(" ")}
              onChangeText={change}
              placeholder={field.placeholder}
              value={value}
            />
            {field.options === undefined || field.options.length === 0 ? null : (
              // What a computer's field suggests as one types, offered to be picked.
              <ChoiceRow
                divider
                label={AUTOMATIONS_COPY.suggestionsFor(field.label)}
                onSelect={change}
                options={field.options.map((option) => ({
                  id: option.value,
                  label: option.label,
                }))}
                selected={value}
                testID={`mobile-automation-event-${field.id}`}
                title={AUTOMATIONS_COPY.choose}
              />
            )}
          </Fragment>
        );
      })}
      <TextField
        keyboardType="number-pad"
        label={AUTOMATIONS_COPY.pollMinutes}
        note={missedRunsApply ? AUTOMATIONS_COPY.pollNote : AUTOMATIONS_COPY.pollNoteWebhook}
        onChangeText={(pollMinutes) => set({ pollMinutes })}
        value={trigger.pollMinutes}
      />
      <TextField
        keyboardType="number-pad"
        label={AUTOMATIONS_COPY.stopAfter}
        note={AUTOMATIONS_COPY.stopAfterNote}
        onChangeText={(automaticStartLimit) => set({ automaticStartLimit })}
        placeholder={AUTOMATIONS_COPY.noLimit}
        value={trigger.automaticStartLimit}
      />
      <TextField
        keyboardType="number-pad"
        label={AUTOMATIONS_COPY.pendingLimit}
        last={!missedRunsApply}
        note={AUTOMATIONS_COPY.pendingNote}
        onChangeText={(pendingLimit) => set({ pendingLimit })}
        placeholder={tShared(routineWaitingEventsPlaceholder(source))}
        value={trigger.pendingLimit}
      />
    </>
  );
}
