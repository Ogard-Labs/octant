import { useCallback, useMemo, useState } from "react";
import { FlatList } from "react-native";
import { useTheme } from "../../design-system";
import { useIsFocused } from "@react-navigation/native";
import { readMobileTodos } from "@octant/client-runtime/mobile-todo-client";
import type { MobileInboxRow } from "@octant/client-runtime";
import type { MobileThreadDetail } from "@octant/contracts";
import type { ActivitySection } from "../appearance/AppearanceStore";
import { usePolledResource } from "../runtime/usePolledResource";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { useMobileSession } from "../session/MobileSessionContext";
import { projectTodos } from "../todos/todosPresentation";
import { BottomSheet } from "../ui/BottomSheet";
import { ListNote, ListRow, ListSection } from "../ui/NativeChrome";
import { ActivityPullRow, type ActivityLinks } from "./ActivityBriefing";
import { useMobileThreads, type MobileProjectRecord } from "./MobileThreadsContext";
import type { ActivityGroups, ActivityPull } from "./computerActivity";
import { compactAge, threadRowState } from "./threadRowState";
import { t, tShared } from "../language/translate";

// A Project on one computer may be linked from a list kept on another.
// Read each owner's list directly and drop a replaced transport's answer.
function useProjectTodos(
  enabled: boolean,
  projects: ReadonlyArray<MobileProjectRecord>,
  rows: ReadonlyArray<MobileInboxRow>,
) {
  const { transports, health } = useMobileSession();
  const { lastStanding, currentLists } = useMobileThreads();
  const focused = useIsFocused();
  const owners = transports
    .filter(
      (t) =>
        lastStanding(t.hostId)?.actsAsHostPerson &&
        currentLists.has(t) &&
        health.some((h) => h.hostId === t.hostId && h.kind === "ready"),
    )
    .map((t) => t.hostId)
    .join(",");
  const sources = useMemo(() => {
    const ids = new Set(owners.split(","));
    return transports.filter((t) => ids.has(t.hostId));
  }, [transports, owners]);
  const load = useCallback(
    () =>
      Promise.all(
        sources.map(async (transport) => {
          const result = await readMobileTodos(transport);
          const todos =
            result.status === "loaded" && String(result.view.hostId) === transport.hostId
              ? result.view.todos
              : undefined;
          return { transport, todos };
        }),
      ),
    [sources],
  );
  const { value, error } = usePolledResource(load, {
    enabled: enabled && focused && sources.length > 0,
    intervalMs: 30_000,
  });
  const lists =
    !enabled || !focused || error
      ? []
      : (value ?? []).filter((answer) => sources.includes(answer.transport) && answer.todos);
  const items = lists.flatMap(({ transport, todos }) =>
    projectTodos(todos ?? [], projects, rows).map(({ todo, row }) => ({
      key: JSON.stringify([transport.hostId, todo.id]),
      hostId: transport.hostId,
      title: todo.title,
      row,
    })),
  );
  const detail =
    enabled && sources.length && !value && !error
      ? t("Reading lists…")
      : !lists.length
        ? t("To-do lists unavailable")
        : t`Linked items · ${lists.length} of ${sources.length} lists read`;
  return { items, detail, available: lists.length > 0 };
}

const labels = {
  pulls: t("Linked pull requests"),
  checks: t("PRs with failed checks"),
  changes: t("Recent changes"),
  todos: t("Outstanding to-dos"),
} as const;

export function ProjectOverview(
  props: ActivityLinks & {
    readonly groups: ActivityGroups;
    readonly pulls: ReadonlyArray<ActivityPull>;
    readonly projects: ReadonlyArray<MobileProjectRecord>;
    readonly details: ReadonlyMap<string, ReadonlyArray<MobileThreadDetail>>;
    readonly hidden: ReadonlyArray<ActivitySection> | undefined;
    readonly urgent: boolean;
  },
) {
  const { colors } = useTheme();
  const [page, select] = useState<keyof typeof labels>();
  const { groups, projects, pulls, hidden } = props;
  const rows = useMemo(
    () => groups.flatMap((g) => g.rows).sort((a, b) => b.freshness.localeCompare(a.freshness)),
    [groups],
  );
  const todos = useProjectTodos(
    !props.urgent && !!(projects.length || rows.length),
    projects,
    rows,
  );
  const checks = pulls.filter(({ pull }) => pull.checks === "failing");
  const unknownChecks = pulls.some(({ pull }) => !pull.checks || pull.checks === "unknown");
  const close = () => select(undefined);
  const openThread = (row: MobileInboxRow) => {
    close();
    props.onOpenThread(row);
  };
  const selectedPulls = page === "checks" ? checks : pulls;
  const now = new Date();
  return (
    <ListSection title={t("Project overview")} testID="mobile-project-overview">
      {!hidden?.includes("pullRequests") ? (
        <>
          <ListRow
            icon="git-pull-request-outline"
            label={labels.pulls}
            value={String(pulls.length)}
            detail={t("First link per thread · Open or draft")}
            onPress={pulls.length ? () => select("pulls") : undefined}
            testID="mobile-project-pulls"
          />
          <ListRow
            icon="alert-circle-outline"
            iconColor={checks.length ? colors.forgeClosed : undefined}
            label={labels.checks}
            valueTone={checks.length ? colors.forgeClosed : undefined}
            value={unknownChecks && !checks.length ? undefined : String(checks.length)}
            detail={unknownChecks ? t("Some results unavailable") : undefined}
            onPress={checks.length ? () => select("checks") : undefined}
            testID="mobile-project-checks"
          />
        </>
      ) : null}
      {!hidden?.includes("recent") ? (
        <ListRow
          icon="time-outline"
          label={labels.changes}
          detail={t("Active threads by latest update")}
          value={String(rows.length)}
          onPress={rows.length ? () => select("changes") : undefined}
          testID="mobile-project-changes"
          last={props.urgent}
        />
      ) : null}
      {!props.urgent ? (
        <ListRow
          icon="checkbox-outline"
          label={labels.todos}
          detail={tShared(todos.detail)}
          value={todos.available ? String(todos.items.length) : undefined}
          onPress={todos.items.length ? () => select("todos") : undefined}
          testID="mobile-project-todos"
          last
        />
      ) : null}
      <BottomSheet
        visible={page !== undefined}
        title={page ? labels[page] : ""}
        size="full"
        onClose={close}
      >
        {page === "todos" ? (
          <FlatList
            data={todos.items}
            ListEmptyComponent={
              <ListNote
                text={todos.available ? t("No open linked to-dos.") : tShared(todos.detail)}
                last
              />
            }
            keyExtractor={(item) => item.key}
            renderItem={({ item: { title, row, hostId }, index }) => (
              <ListRow
                label={formatScreenshotSafeLabel(title)}
                detail={props.hostLabel(hostId)}
                onPress={row ? () => openThread(row) : undefined}
                last={index === todos.items.length - 1}
              />
            )}
          />
        ) : page === "changes" ? (
          <FlatList
            data={rows}
            ListEmptyComponent={<ListNote text={t("No active threads.")} last />}
            keyExtractor={(row) => JSON.stringify([row.hostId, row.mode, row.threadId])}
            renderItem={({ item: row, index }) => (
              <ListRow
                label={formatScreenshotSafeLabel(row.title)}
                detail={formatScreenshotSafeLabel(
                  [
                    threadRowState(row, now, false).word,
                    !props.details.get(row.hostId)?.includes("branch") && row.branch,
                    props.hostLabel(row.hostId),
                  ]
                    .filter(Boolean)
                    .join(" · "),
                )}
                value={
                  props.details.get(row.hostId)?.includes("age")
                    ? undefined
                    : compactAge(row.freshness, now)
                }
                onPress={() => openThread(row)}
                last={index === rows.length - 1}
              />
            )}
          />
        ) : (
          <FlatList
            data={selectedPulls}
            ListEmptyComponent={<ListNote text={t("No matching pull requests.")} last />}
            keyExtractor={(entry) => entry.key}
            renderItem={({ item, index }) => (
              <ActivityPullRow
                entry={item}
                last={index === selectedPulls.length - 1}
                hostLabel={props.hostLabel}
                onOpenThread={openThread}
                onOpenPullRequest={(params) => {
                  close();
                  props.onOpenPullRequest(params);
                }}
              />
            )}
          />
        )}
      </BottomSheet>
    </ListSection>
  );
}
