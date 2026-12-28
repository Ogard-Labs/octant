import { useTheme } from "../../design-system";
import { useMemo, useState } from "react";
import { SectionList } from "react-native";
import type { MobileInboxRow } from "@octant/client-runtime";
import type { ActivitySection } from "../appearance/AppearanceStore";
import type { MobilePullRequestRouteParams } from "../navigation/routes";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { BottomSheet } from "../ui/BottomSheet";
import { ChoicePill } from "../ui/ChoicePill";
import { GroupHeading } from "../ui/GroupHeading";
import { ListNote, ListRow, ListSection } from "../ui/NativeChrome";
import {
  activityBriefing,
  startReview,
  type ActivityGroups,
  type ActivityPull,
  type BriefingPeriod,
  type DecisionReview,
} from "./computerActivity";
import { threadPullRequestMarks, threadPullRequestStatus } from "./threadRowState";
import type { VisitBriefing } from "./useAwayRecap";
import { t, tShared } from "../language/translate";

const periods = [
  { id: "visit", label: t("Since last visit") },
  { id: "today", label: t("Today") },
  { id: "week", label: t("Last 7 days") },
] as const;

export interface ActivityLinks {
  readonly onOpenThread: (row: MobileInboxRow, review?: DecisionReview) => void;
  readonly onOpenPullRequest: (params: MobilePullRequestRouteParams) => void;
  readonly hostLabel: (hostId: string) => string | undefined;
}

export function ActivityPullRow(
  props: ActivityLinks & {
    readonly entry: ActivityPull;
    readonly last: boolean;
    readonly testID?: string | undefined;
  },
) {
  const { row, pull, target } = props.entry;
  const { colors } = useTheme();
  return (
    <ListRow
      label={formatScreenshotSafeLabel(row.title)}
      detailMarks={threadPullRequestMarks(pull, colors)}
      detail={[threadPullRequestStatus(pull), props.hostLabel(row.hostId)]
        .filter(Boolean)
        .join(" · ")}
      onPress={() =>
        target ? props.onOpenPullRequest({ hostId: row.hostId, target }) : props.onOpenThread(row)
      }
      last={props.last}
      testID={props.testID}
    />
  );
}

export function ActivityBriefing(
  props: ActivityLinks & {
    readonly viewId: string | undefined;
    readonly briefing: VisitBriefing;
    readonly groups: ActivityGroups;
    readonly pulls: ReadonlyArray<ActivityPull>;
    readonly current: ReadonlySet<string>;
    readonly computerCount: number;
    readonly offline: ReadonlyArray<string>;
    readonly onOpenComputer?: ((hostId: string) => void) | undefined;
    readonly hidden?: ReadonlyArray<ActivitySection> | undefined;
  },
) {
  const [period, selectPeriod] = useState<BriefingPeriod>("visit");
  const [open, setOpen] = useState(false);
  const { briefing, current, offline, groups, hidden } = props;
  const { asking, failed, finished } = useMemo(
    () => activityBriefing(groups, briefing.items, period, new Date()),
    [groups, briefing.items, period],
  );
  const ready = props.pulls.filter(
    ({ pull }) =>
      pull.state === "open" &&
      pull.readyToMerge === true &&
      !pull.merging &&
      pull.checks !== "failing" &&
      pull.checks !== "pending" &&
      pull.mergeability !== "conflicting",
  );
  const sections = [
    { title: t("Decisions"), data: asking },
    { title: t("Failed"), data: hidden?.includes("failed") ? [] : failed },
    { title: t("Finished"), data: hidden?.includes("finished") ? [] : finished },
  ].filter((section) => section.data.length);
  const compared = [...current].filter((id) => briefing.compared.has(id)).length;
  const firstVisit = period === "visit" && !compared && !sections.length;
  const counts = [
    asking.length === 1 ? t("1 decision") : t`${asking.length} decisions`,
    !hidden?.includes("failed") && t`${failed.length} failed`,
    !hidden?.includes("finished") && t`${finished.length} finished`,
  ]
    .filter(Boolean)
    .join(" · ");
  const unknown = props.pulls.some(
    ({ pull }) => pull.state === "open" && pull.readyToMerge === undefined,
  );
  const now = [
    current.size && !hidden?.includes("pullRequests")
      ? unknown && !ready.length
        ? t("PR readiness unconfirmed")
        : ready.length === 1
          ? t`${ready.length} PR ready to merge`
          : t`${ready.length} PRs ready to merge`
      : undefined,
    offline.length === 1
      ? t`${offline.length} computer offline`
      : t`${offline.length} computers offline`,
  ]
    .filter(Boolean)
    .join(" · ");
  const summary = !current.size
    ? t("No current thread lists.")
    : firstVisit
      ? t("No previous visit available to compare.")
      : counts;
  const coverage = [
    current.size < props.computerCount &&
      t`Current lists from ${current.size} of ${props.computerCount} computers.`,
    period === "visit" &&
      compared < current.size &&
      !firstVisit &&
      t("Some earlier activity is unavailable."),
    period !== "visit" &&
      t(
        "Latest active thread updates only. Finished counts unread results and completions in this visit’s recap.",
      ),
  ]
    .filter(Boolean)
    .join(" ");
  const close = () => setOpen(false);
  const openThread = (row: MobileInboxRow, review?: DecisionReview) => {
    close();
    props.onOpenThread(row, review);
  };
  return (
    <>
      <ListSection
        title={t("Briefing")}
        testID="mobile-briefing"
        footer={coverage || undefined}
        action={{
          label: t("Details"),
          testID: "mobile-briefing-details",
          onPress: () => setOpen(true),
        }}
      >
        <ChoicePill<BriefingPeriod>
          title={t("Period")}
          options={periods}
          selected={period}
          onSelect={selectPeriod}
          look="setting"
          testID="mobile-briefing-period"
        />
        <ListNote text={t`${tShared(summary)}\nLatest · ${now}`} last />
      </ListSection>
      <BottomSheet
        visible={open}
        title={periods.find((p) => p.id === period)?.label ?? t("Briefing")}
        size="full"
        onClose={close}
      >
        <SectionList
          sections={sections}
          stickySectionHeadersEnabled={false}
          keyExtractor={(row) => JSON.stringify([row.hostId, row.mode, row.threadId])}
          ListHeaderComponent={
            <>
              {asking.length ? (
                <ListRow
                  label={t("Review decisions")}
                  testID="mobile-briefing-review"
                  onPress={() => {
                    const first = asking[0];
                    if (first) openThread(first, startReview(asking, props.viewId));
                  }}
                />
              ) : null}
              {!sections.length ? (
                <ListNote
                  text={
                    firstVisit || !current.size
                      ? tShared(summary)
                      : t("No matching thread updates.")
                  }
                  last
                />
              ) : null}
            </>
          }
          renderSectionHeader={({ section }) => (
            <GroupHeading count={section.data.length} label={section.title} />
          )}
          renderItem={({ item, index, section }) => (
            <ListRow
              label={formatScreenshotSafeLabel(item.title)}
              detail={props.hostLabel(item.hostId)}
              last={index === section.data.length - 1}
              onPress={() => openThread(item)}
            />
          )}
          ListFooterComponent={
            <>
              {!hidden?.includes("pullRequests") && current.size > 0 ? (
                <>
                  <GroupHeading count={ready.length} label={t("Reported ready to merge")} />
                  {ready.map((entry, index) => (
                    <ActivityPullRow
                      key={entry.key}
                      entry={entry}
                      last={index === ready.length - 1}
                      testID={`mobile-briefing-pull-${index}`}
                      hostLabel={props.hostLabel}
                      onOpenThread={openThread}
                      onOpenPullRequest={(params) => {
                        close();
                        props.onOpenPullRequest(params);
                      }}
                    />
                  ))}
                  <ListNote
                    text={t(
                      "Counts only the first linked pull request on each active thread when the computer reports it ready.",
                    )}
                    last
                  />
                </>
              ) : null}
              {offline.length ? <GroupHeading label={t("Offline now")} /> : null}
              {offline.map((id, index) => (
                <ListRow
                  key={id}
                  label={props.hostLabel(id) ?? t("Computer offline")}
                  testID={`mobile-briefing-offline-${index}`}
                  last={index === offline.length - 1}
                  onPress={
                    props.onOpenComputer
                      ? () => {
                          close();
                          props.onOpenComputer?.(id);
                        }
                      : undefined
                  }
                />
              ))}
            </>
          }
        />
      </BottomSheet>
    </>
  );
}
