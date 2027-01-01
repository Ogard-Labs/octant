import type { MobileInboxRow } from "@octant/client-runtime";
import { useIsFocused } from "@react-navigation/native";
import { useCallback, useEffect, useMemo, useState } from "react";
import { RefreshControl, StyleSheet, View } from "react-native";
import { space, typography, useTheme } from "../../design-system";
import { useMobileThreads } from "../inbox/MobileThreadsContext";
import { STAGE_COLUMN_WIDTH } from "../navigation/columns";
import { PageFootContext } from "../navigation/pageFoot";
import { EmptyStage } from "../navigation/pageScenery";
import { PageScroll } from "../navigation/pageScroll";
import { NEW_BUTTON_CLEARANCE } from "../navigation/places";
import { ScreenBody } from "../navigation/ScreenBody";
import { ScreenHeader } from "../navigation/ScreenHeader";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { useMobileSession } from "../session/MobileSessionContext";
import { ChipStrip } from "../ui/ChipStrip";
import { filterLine } from "../ui/filterLine";
import { ChoicePill } from "../ui/ChoicePill";
import { EmptyPlace } from "../ui/EmptyPlace";
import { GroupHeading } from "../ui/GroupHeading";
import { SkeletonRows } from "../ui/SkeletonRows";
import { Text } from "../ui/Text";
import { AutomationDetail } from "./AutomationDetail";
import { AutomationRow } from "./AutomationRow";
import { AUTOMATIONS_COPY } from "./automationsCopy";
import {
  AUTOMATION_GROUPS,
  automationKey,
  EVERY_AUTOMATION,
  groupMobileAutomations,
  RESTING_GROUPS,
  type AutomationFilter,
  type AutomationGroupId,
  type AutomationTarget,
  type MobileAutomation,
} from "./automationsPresentation";
import { useAutomationList } from "./useAutomationList";
import { tShared } from "../language/translate";

/** From this width the list and the open automation stand side by side. */
const COLUMNS_FROM = 720;
const LIST_COLUMN = 360;

const STATUS_OPTIONS = [
  { id: "any" as const, label: AUTOMATIONS_COPY.statusAny },
  ...AUTOMATION_GROUPS.map((id) => ({ id, label: AUTOMATIONS_COPY.groups[id] })),
];

/**
 * Every connected computer's automations, what waits for the person first. A
 * phone opens one on its own page; an iPad or an unfolded phone shows it
 * beside the list.
 */
export function AutomationsScreen(props: {
  readonly onOpen: (target: AutomationTarget) => void;
  /** The one beside the list, kept by the page so another layout finds it. */
  readonly selected: AutomationTarget | undefined;
  readonly onSelect: (target: AutomationTarget | undefined) => void;
  readonly onNew: (hostId: string | undefined) => void;
  readonly onEdit: (target: AutomationTarget) => void;
  readonly onOpenThread: (row: MobileInboxRow) => void;
}) {
  const { colors } = useTheme();
  const { hosts: registered } = useMobileSession();
  const { hostLabel, projectFor } = useMobileThreads();
  const list = useAutomationList();
  const { away, automations, hosts, paired } = list;
  const [filter, setFilter] = useState<AutomationFilter>(EVERY_AUTOMATION);
  const [opened, setOpened] = useState<ReadonlySet<AutomationGroupId>>(() => new Set());
  const [width, setWidth] = useState(0);
  const columns = width >= COLUMNS_FROM;
  const focused = useIsFocused();
  const severalComputers = paired.length > 1;

  // Folding a phone leaves the automation that stood beside the list open.
  const { onOpen, onSelect, selected } = props;
  useEffect(() => {
    if (width === 0 || columns || !focused || selected === undefined) return;
    onSelect(undefined);
    onOpen(selected);
  }, [columns, focused, onOpen, onSelect, selected, width]);

  // The rows say "in 20 minutes" and "2h ago", so they are told the time again.
  const [now, setNow] = useState(() => new Date().toISOString());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date().toISOString()), 60_000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => setNow(new Date().toISOString()), [automations]);

  const projectName = useCallback(
    ({ hostId, summary }: MobileAutomation) => projectFor(hostId, String(summary.projectId))?.name,
    [projectFor],
  );
  const groups = useMemo(
    () => groupMobileAutomations(automations, filter, projectName),
    [automations, filter, projectName],
  );
  const open = useCallback(
    ({ hostId, summary }: MobileAutomation) => {
      const target = { hostId, automationId: String(summary.id) };
      if (columns) onSelect(target);
      else onOpen(target);
    },
    [columns, onOpen, onSelect],
  );

  const styles = useMemo(
    () =>
      StyleSheet.create({
        fill: { flex: 1 },
        columns: { flex: 1, flexDirection: "row" },
        list: { width: LIST_COLUMN },
        rule: { width: StyleSheet.hairlineWidth, backgroundColor: colors.hairline },
        content: { flexGrow: 1, paddingBottom: NEW_BUTTON_CLEARANCE + space.lg },
        column: { width: "100%", maxWidth: STAGE_COLUMN_WIDTH, alignSelf: "center" },
        filterStrip: { marginBottom: space.xs },
        pickOne: {
          color: colors.textSecondary,
          fontSize: typography.body.fontSize,
          lineHeight: typography.body.lineHeight,
          textAlign: "center",
        },
        notice: {
          ...typography.meta,
          color: colors.textSecondary,
          paddingHorizontal: space.md,
          paddingBottom: space.sm,
        },
      }),
    [colors],
  );

  const notices = hosts.flatMap((host) => {
    if (filter.hostId !== "all" && filter.hostId !== host.hostId) return [];
    const name = formatScreenshotSafeLabel(hostLabel(host.hostId));
    if (away.includes(host.hostId)) {
      return host.items.length === 0 ? [] : [AUTOMATIONS_COPY.stale(name)];
    }
    return [
      ...(host.problem === undefined
        ? []
        : [
            host.items.length > 0
              ? AUTOMATIONS_COPY.stale(name)
              : AUTOMATIONS_COPY.computerNotice(name, AUTOMATIONS_COPY.notRead[host.problem]),
          ]),
      ...(host.truncated
        ? [AUTOMATIONS_COPY.computerNotice(name, AUTOMATIONS_COPY.truncated)]
        : []),
    ];
  });
  const silent = away.filter(
    (hostId) =>
      (filter.hostId === "all" || filter.hostId === hostId) &&
      !hosts.some((host) => host.hostId === hostId && host.items.length > 0),
  );
  if (silent.length > 0) {
    notices.push(
      AUTOMATIONS_COPY.outOfReach(
        silent.map((hostId) => formatScreenshotSafeLabel(hostLabel(hostId))),
      ),
    );
  }
  const filtered = filter.query.trim() !== "" || filter.group !== "any" || filter.hostId !== "all";

  const page = (
    <PageScroll
      contentContainerStyle={styles.content}
      keyboardDismissMode="on-drag"
      keyboardShouldPersistTaps="handled"
      refreshControl={
        <RefreshControl
          onRefresh={() => void list.refresh()}
          refreshing={list.refreshing}
          tintColor={colors.accent}
        />
      }
    >
      <View style={styles.column}>
        {automations.length === 0 ? null : (
          <ChipStrip contentContainerStyle={filterLine(false)} style={styles.filterStrip}>
            <ChoicePill
              look="filter"
              neutral="any"
              onSelect={(group) => setFilter((current) => ({ ...current, group }))}
              options={STATUS_OPTIONS}
              selected={filter.group}
              testID="mobile-automations-filter-status"
              title={AUTOMATIONS_COPY.statusFilter}
            />
            {severalComputers ? (
              <ChoicePill
                look="filter"
                neutral="all"
                onSelect={(hostId) => setFilter((current) => ({ ...current, hostId }))}
                options={[
                  { id: "all", label: AUTOMATIONS_COPY.allComputers },
                  ...paired.map((hostId) => ({
                    id: hostId,
                    label: formatScreenshotSafeLabel(hostLabel(hostId)),
                  })),
                ]}
                selected={filter.hostId}
                testID="mobile-automations-filter-computer"
                title={AUTOMATIONS_COPY.computerFilter}
              />
            ) : null}
          </ChipStrip>
        )}
        {notices.map((notice) => (
          <Text accessibilityRole="alert" key={notice} style={styles.notice}>
            {tShared(notice)}
          </Text>
        ))}
        {list.loading ? <SkeletonRows plain rows={5} /> : null}
        {groups.map(({ id, items }) => {
          const resting = RESTING_GROUPS.has(id) && filter.group !== id;
          const folded = resting && !opened.has(id);
          return (
            <View key={id} testID={`mobile-automations-${id}`}>
              <GroupHeading
                count={items.length}
                label={AUTOMATIONS_COPY.groups[id]}
                {...(resting
                  ? {
                      folded,
                      onToggle: () =>
                        setOpened((current) => {
                          const next = new Set(current);
                          if (!next.delete(id)) next.add(id);
                          return next;
                        }),
                    }
                  : {})}
              />
              {folded
                ? null
                : items.map((automation, index) => (
                    <AutomationRow
                      automation={automation}
                      key={automationKey(automation)}
                      last={index === items.length - 1}
                      now={now}
                      onOpen={open}
                      place={[
                        projectName(automation),
                        severalComputers ? hostLabel(automation.hostId) : undefined,
                      ]
                        .flatMap((part) =>
                          part === undefined ? [] : [formatScreenshotSafeLabel(part)],
                        )
                        .join(" · ")}
                      selected={
                        columns &&
                        selected?.hostId === automation.hostId &&
                        selected.automationId === String(automation.summary.id)
                      }
                    />
                  ))}
            </View>
          );
        })}
      </View>
      {list.loading || groups.length > 0 ? null : automations.length > 0 && filtered ? (
        <EmptyPlace
          actions={[
            {
              label: AUTOMATIONS_COPY.clearFilters,
              onPress: () =>
                setFilter((current) => ({ ...EVERY_AUTOMATION, query: current.query })),
              testID: "mobile-automations-clear",
            },
          ]}
          text={AUTOMATIONS_COPY.noneMatch}
        />
      ) : hosts.some((host) => host.problem === undefined) ? (
        <EmptyPlace
          actions={[
            {
              label: AUTOMATIONS_COPY.newAutomation,
              onPress: () => props.onNew(undefined),
              testID: "mobile-automations-empty-new",
            },
          ]}
          text={AUTOMATIONS_COPY.empty}
        />
      ) : registered.length === 0 && paired.length === 0 ? (
        <EmptyPlace text={AUTOMATIONS_COPY.noComputer} />
      ) : null}
    </PageScroll>
  );

  return (
    <ScreenBody
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      style={styles.fill}
      testID="mobile-automations"
    >
      <ScreenHeader
        actions={[
          {
            label: AUTOMATIONS_COPY.newAutomation,
            icon: "add",
            onPress: () => props.onNew(filter.hostId === "all" ? undefined : filter.hostId),
            disabled: hosts.every((host) => away.includes(host.hostId)),
            testID: "mobile-automations-new",
            prominent: true,
          },
        ]}
        search={{
          placeholder: AUTOMATIONS_COPY.search,
          onChangeText: (query) => setFilter((current) => ({ ...current, query })),
        }}
        title={AUTOMATIONS_COPY.title}
      />
      {columns ? (
        <View style={styles.columns}>
          <View style={styles.list}>
            {/* A list beside what it opens is a sidebar, which has no picture. */}
            <PageFootContext value={undefined}>{page}</PageFootContext>
          </View>
          <View style={styles.rule} />
          <View style={styles.fill}>
            {selected === undefined ? (
              <EmptyStage>
                <Text style={styles.pickOne}>{AUTOMATIONS_COPY.pickOne}</Text>
              </EmptyStage>
            ) : (
              <AutomationDetail
                beside
                key={`${selected.hostId}:${selected.automationId}`}
                onChanged={() => void list.reload()}
                onEdit={() => props.onEdit(selected)}
                onOpenThread={props.onOpenThread}
                target={selected}
              />
            )}
          </View>
        </View>
      ) : (
        page
      )}
    </ScreenBody>
  );
}
