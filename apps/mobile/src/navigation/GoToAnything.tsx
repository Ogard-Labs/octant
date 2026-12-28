import { pullRequestNumber } from "../pulls/pullRequestPresentation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useReducer,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
  type ReactNode,
} from "react";
import {
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Text, TextInput } from "../ui/Text";
import { radii, space, typography, useTheme } from "../../design-system";
import { MOBILE_COPY, MOBILE_SCREEN_TITLES } from "../copy";
import { useThreadViews } from "../inbox/useThreadViews";
import { useMobileThreads } from "../inbox/MobileThreadsContext";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { useMobileSession } from "../session/MobileSessionContext";
import { GroupHeading } from "../ui/GroupHeading";
import { Icon } from "../ui/Icon";
import { KeyboardPage } from "../ui/KeyboardRoom";
import { LiquidGlassSurface } from "../ui/LiquidGlassSurface";
import { PointerHover } from "../ui/PointerHover";
import { SearchProgress, useTranscriptSearch } from "../inbox/TranscriptSearch";
import { useReviewResumes } from "../pulls/useReviewResumes";
import { ThreadSearchProvider, useThreadSearchActions } from "../panes/threadSearchActions";
import type { OpenThread, MobilePullRequestRouteParams } from "./routes";
import { readingKey } from "../inbox/thread/readingPositions";
import { activityViews, collectionActivityId, collectionRows } from "../inbox/threadCollections";
import { goToHits, MOST_PER_GROUP, messageId, type GoToAction, type GoToHit } from "./goToHits";
import { livePlaceListState } from "./placeListState";
import { workbenchPlaces, type MobilePlaceId } from "./places";
import { t, tShared } from "../language/translate";

// Keep the query and scope when the phone unfolds. The new layout supplies
// its own destinations, and a Project picker stays limited to Projects.
interface Search {
  readonly query: string;
  readonly scope: "all" | "projects";
}
const GoToQuery = createContext<Search | undefined>(undefined);
const ChangeGoToQuery = createContext<Dispatch<SetStateAction<Search | undefined>> | undefined>(
  undefined,
);

function useChangeGoToQuery() {
  const change = useContext(ChangeGoToQuery);
  if (!change) throw new Error("Go to anything needs its provider.");
  return change;
}

export function GoToAnythingProvider({ children }: { readonly children: ReactNode }) {
  const [query, setQuery] = useState<Search>();
  return (
    <ChangeGoToQuery.Provider value={setQuery}>
      <GoToQuery.Provider value={query}>
        <ThreadSearchProvider>{children}</ThreadSearchProvider>
      </GoToQuery.Provider>
    </ChangeGoToQuery.Provider>
  );
}

export function useOpenGoTo(scope: Search["scope"] = "all") {
  const change = useChangeGoToQuery();
  return useCallback(
    (initial?: string) =>
      change((search) =>
        search?.scope === scope
          ? search
          : { query: typeof initial === "string" ? initial : "", scope },
      ),
    [change, scope],
  );
}

interface GoToAnythingProps {
  readonly onOpenPullRequest: (params: MobilePullRequestRouteParams) => void;
  readonly onOpenThread: OpenThread;
  readonly onSelectPlace: (place: MobilePlaceId) => void;
  readonly onClearRole: () => void;
  readonly onNewThread: (() => void) | undefined;
  readonly onOpenActivity: (viewId?: string) => void;
  readonly onOpenSettings: () => void;
  readonly onOpenTodos: () => void;
  readonly onOpenArtifacts: () => void;
  readonly onOpenAutomations: () => void;
  readonly sidebar?: { readonly open: boolean; readonly toggle: () => void };
}

function goToActions(props: GoToAnythingProps): ReadonlyArray<GoToAction> {
  const actions: GoToAction[] = [];
  if (props.onNewThread) {
    actions.push({
      id: "new-thread",
      label: MOBILE_COPY.newThread,
      icon: "create-outline",
      onPress: props.onNewThread,
    });
  }
  actions.push({
    id: "activity",
    label: MOBILE_SCREEN_TITLES.activity,
    icon: "pulse-outline",
    onPress: () => props.onOpenActivity(),
  });
  if (props.sidebar) {
    actions.push({
      id: "overview",
      label: MOBILE_COPY.overviewTitle,
      icon: "home-outline",
      onPress: () => props.onSelectPlace("home"),
    });
  }
  for (const place of workbenchPlaces()) {
    actions.push({
      id: place.id,
      label: place.label,
      icon: place.icon,
      onPress: () => props.onSelectPlace(place.id),
    });
  }
  actions.push(
    {
      id: "settings",
      label: MOBILE_SCREEN_TITLES.settings,
      icon: "settings-outline",
      onPress: props.onOpenSettings,
    },
    {
      id: "artifacts",
      label: MOBILE_SCREEN_TITLES.artifacts,
      icon: "layers-outline",
      onPress: props.onOpenArtifacts,
    },
    {
      id: "todos",
      label: MOBILE_SCREEN_TITLES.todos,
      icon: "checkbox-outline",
      onPress: props.onOpenTodos,
    },
    {
      id: "automations",
      label: MOBILE_SCREEN_TITLES.automations,
      icon: "calendar-outline",
      onPress: props.onOpenAutomations,
    },
  );
  if (props.sidebar) {
    actions.push({
      id: "sidebar",
      label: props.sidebar.open ? MOBILE_COPY.toggleSidebarHide : MOBILE_COPY.toggleSidebarShow,
      icon: "browsers-outline",
      onPress: props.sidebar.toggle,
    });
  }
  return actions;
}

function presentHit(hit: GoToHit, hostLabel: (id: string) => string) {
  switch (hit.kind) {
    case "action":
      return {
        key: `action-${hit.action.id}`,
        heading: MOBILE_COPY.goToAnythingActions,
        label: hit.action.label,
        detail: undefined,
        icon: hit.action.icon,
      };
    case "review": {
      const {
        pullRequest: { hostId, target },
        drafts,
        reviewed,
        total,
      } = hit.review;
      return {
        key: "review-" + hit.review.id,
        heading: t("Resume"),
        label: formatScreenshotSafeLabel(
          `${target.repositoryOwner}/${target.repositoryName} ${pullRequestNumber(target)}`,
        ),
        detail: [
          drafts ? (drafts === 1 ? t`${drafts} draft` : t`${drafts} drafts`) : undefined,
          total ? t`${reviewed}/${total} reviewed` : undefined,
          formatScreenshotSafeLabel(hostLabel(hostId)),
        ]
          .filter(Boolean)
          .join(" · "),
        icon: "git-pull-request-outline" as const,
      };
    }
    case "resume":
      return {
        key: `resume-${hit.row.hostId}:${hit.row.mode}:${hit.row.threadId}`,
        heading: t("Resume"),
        label: formatScreenshotSafeLabel(hit.row.title),
        detail: [
          hit.draft ? t("Unsent draft") : t("Recently opened"),
          formatScreenshotSafeLabel(hostLabel(hit.row.hostId)),
        ]
          .filter(Boolean)
          .join(" · "),
        icon: hit.draft ? ("create-outline" as const) : ("time-outline" as const),
      };
    case "view":
      return {
        key: "view-" + hit.view.id,
        heading: t("Saved views"),
        label: formatScreenshotSafeLabel(hit.view.name),
        detail: hit.view.detail,
        icon: "layers-outline" as const,
      };
    case "message":
      return {
        key: "message-" + messageId(hit.hit),
        heading: MOBILE_COPY.searchMessages,
        label: formatScreenshotSafeLabel(hit.hit.title),
        detail: [
          hit.hit.field === "canvas"
            ? MOBILE_COPY.searchCanvas
            : hit.hit.field === "tool"
              ? MOBILE_COPY.searchToolOutput
              : t("Message"),
          formatScreenshotSafeLabel(hostLabel(hit.hit.hostId)),
          formatScreenshotSafeLabel(hit.hit.snippet),
        ]
          .filter(Boolean)
          .join(" · "),
        icon:
          hit.hit.field === "canvas"
            ? ("layers-outline" as const)
            : ("chatbubble-outline" as const),
      };
    case "project":
      return {
        key: `project-${hit.project.hostId}:${hit.project.projectId}`,
        heading: MOBILE_COPY.projects,
        label: formatScreenshotSafeLabel(hit.project.name),
        detail: formatScreenshotSafeLabel(hostLabel(hit.project.hostId)),
        icon: "folder-outline" as const,
      };
    case "thread":
      return {
        key: `thread-${hit.row.hostId}:${hit.row.mode}:${hit.row.threadId}`,
        heading: MOBILE_COPY.goToAnythingThreads,
        label: formatScreenshotSafeLabel(hit.row.title),
        detail: formatScreenshotSafeLabel(hostLabel(hit.row.hostId)) || undefined,
        icon: "chatbubbles-outline" as const,
      };
  }
}

/** Local matches stay first as results from each computer arrive. */
export function GoToAnything(props: GoToAnythingProps) {
  const { colors } = useTheme();
  const { height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const {
    projects: allProjects,
    hostLabel: computerLabel,
    drafts,
    readingPositions,
  } = useMobileThreads();
  const {
    focus: { rows, restricted, ready },
    byHost,
    collections,
  } = useThreadViews();
  const reviews = useReviewResumes();
  const threadActions = useThreadSearchActions(rows, restricted);
  const hostLabel = useCallback(
    (id: string) => (byHost.get(id)?.hidden.activity.includes("computer") ? "" : computerLabel(id)),
    [byHost, computerLabel],
  );
  const projects = useMemo(() => {
    if (!restricted) return allProjects;
    const allowed = new Set(rows.map((row) => JSON.stringify([row.hostId, row.projectId])));
    return allProjects.filter((p) => allowed.has(JSON.stringify([p.hostId, p.projectId])));
  }, [restricted, rows, allProjects]);
  const { setInboxHostFilter, hosts } = useMobileSession();
  const palette = useContext(GoToQuery);
  const query = palette?.query;
  const projectsOnly = palette?.scope === "projects";
  const setQuery = useChangeGoToQuery();
  const search = useTranscriptSearch(
    ready && !projectsOnly ? (query ?? "") : "",
    restricted ? new Set(rows.map((row) => row.hostId)) : undefined,
  );
  const isOpen = query !== undefined && !projectsOnly;
  const views = useMemo(
    () =>
      !isOpen
        ? []
        : [
            ...collections.map((c) => ({ ...c, id: collectionActivityId(c.id) })),
            ...activityViews(byHost, []),
          ].flatMap((view) => {
            if (restricted && !collectionRows(rows, view, byHost).length) return [];
            const first = view.members[0];
            return [
              {
                id: view.id,
                name: view.name,
                detail:
                  first && view.members.length === 1
                    ? formatScreenshotSafeLabel(hostLabel(first.hostId))
                    : t`${new Set(view.members.map((m) => m.hostId)).size} computers`,
              },
            ];
          }),
    [isOpen, byHost, collections, restricted, rows, hostLabel],
  );
  const showResume = ready && !projectsOnly && query?.trim() === "";
  const [revision, refresh] = useReducer((value: number) => value + 1, 0);
  useEffect(() => {
    if (!showResume) return;
    const unsubscribe = readingPositions.subscribe(refresh);
    const stop = drafts.onChange(refresh);
    refresh();
    return () => {
      unsubscribe();
      stop();
    };
  }, [showResume, readingPositions, drafts]);
  const resume = useMemo(() => {
    if (!showResume) return [];
    const registered = new Map(hosts.map((host) => [host.hostId, host]));
    const recent = new Map(readingPositions.recent().map((key, i) => [key, i]));
    const edits = new Map(
      drafts
        .entries()
        .filter((entry) => entry.text.trim())
        .map((entry) => [entry.thread, entry.at]),
    );
    return rows
      .flatMap((row) => {
        const host = registered.get(row.hostId);
        if (!host) return [];
        const key = readingKey(host, row);
        const rank = recent.get(key);
        const at = edits.get(
          `${host.hostKeyFingerprint ?? ""}:${row.hostId}:${row.mode}:${row.threadId}`,
        );
        if (rank === undefined && (at === undefined || !readingPositions.maySuggest(key)))
          return [];
        return [{ row, draft: at !== undefined, at: at ?? 0, rank: rank ?? 0 }];
      })
      .sort((a, b) => b.at - a.at || a.rank - b.rank);
  }, [showResume, rows, hosts, drafts, readingPositions, revision]);
  const messages = restricted
    ? search.hits.filter((hit) =>
        rows.some(
          (row) =>
            row.hostId === hit.hostId && row.threadId === hit.threadId && row.mode === hit.mode,
        ),
      )
    : search.hits;
  const matches =
    query === undefined
      ? []
      : goToHits({
          query,
          actions: projectsOnly ? [] : [...threadActions, ...goToActions(props)],
          rows: projectsOnly ? [] : rows,
          projects,
          hostLabel,
          resume,
          restricted,
          reviews: showResume
            ? reviews.filter(
                ({ pullRequest: { hostId } }) =>
                  hosts.some((h) => h.hostId === hostId) &&
                  !byHost.get(hostId)?.hidden.activity.includes("pullRequest"),
              )
            : [],
          views,
          messages,
        });
  const overflow = matches.filter((hit) => hit.kind === "message").length > MOST_PER_GROUP;
  const hits = overflow ? matches.slice(0, -1) : matches;
  const close = () => setQuery(undefined);
  // What was chosen runs once this window has gone: iOS drops a sheet asked
  // for while another window is still leaving.
  const pending = useRef<GoToHit | undefined>(undefined);
  const runPending = () => {
    // A pairing or permission can disappear during dismissal.
    const hit = pending.current;
    pending.current = undefined;
    if (!hit) return;
    if (hit.kind === "action") {
      // Thread actions belong to this exact selection and pairing. Never map
      // a stale choice to a same-named action in a newly opened thread.
      if (threadActions.includes(hit.action)) {
        hit.action.onPress();
        return;
      }
      goToActions(props)
        .find((action) => action.id === hit.action.id)
        ?.onPress();
      return;
    }
    if (hit.kind === "review") {
      const current = reviews.find((review) => review.id === hit.review.id);
      if (current) props.onOpenPullRequest(current.pullRequest);
      return;
    }
    if (hit.kind === "resume") {
      const host = hosts.find((h) => h.hostId === hit.row.hostId);
      if (!host || !readingPositions.maySuggest(readingKey(host, hit.row))) return;
    }
    if (hit.kind === "view") {
      if (views.some((view) => view.id === hit.view.id)) props.onOpenActivity(hit.view.id);
      return;
    }
    if (hit.kind === "message") {
      const found = messages.find((item) => messageId(item) === messageId(hit.hit));
      if (!found) return;
      const row = rows.find(
        (item) =>
          item.hostId === found.hostId &&
          item.threadId === found.threadId &&
          item.mode === found.mode,
      );
      props.onOpenThread(
        row ?? {
          hostId: found.hostId,
          threadId: found.threadId,
          mode: found.mode,
          title: found.title,
          status: "active",
          freshness: "",
        },
        found.turnId,
        found.canvasId,
      );
      return;
    }
    if (hit.kind === "thread" || hit.kind === "resume") {
      const current = rows.find(
        (row) =>
          row.hostId === hit.row.hostId &&
          row.mode === hit.row.mode &&
          row.threadId === hit.row.threadId,
      );
      if (current) props.onOpenThread(current);
      return;
    }
    // A saved view, collection or previous search can hide every thread
    // of a Project on another computer. Only an explicit choice replaces it.
    const { hostId, projectId } = hit.project;
    if (!projects.some((item) => item.hostId === hostId && item.projectId === projectId)) return;
    setInboxHostFilter(hostId);
    props.onClearRole();
    livePlaceListState.threads.keep({
      project: { hostId, projectId },
      collectionId: undefined,
      saved: undefined,
      search: "",
      scroll: { offset: 0 },
    });
    props.onSelectPlace("threads");
  };
  const choose = (hit: GoToHit) => {
    pending.current = hit;
    close();
    // The re-mounted iOS modal can lose its dismissal event after a fold.
    // Only opening another sheet needs to wait for it.
    if (Platform.OS !== "ios" || hit.kind !== "action" || hit.action.id !== "new-thread")
      runPending();
  };
  const styles = useMemo(
    () =>
      StyleSheet.create({
        backdrop: {
          flex: 1,
          alignItems: "center",
          paddingTop: Math.max(insets.top + space.md, Math.min(96, Math.round(height * 0.12))),
          paddingBottom: Math.max(insets.bottom + space.md, space.md),
          paddingLeft: Math.max(space.lg, insets.left + space.md),
          paddingRight: Math.max(space.lg, insets.right + space.md),
        },
        dismiss: {
          position: "absolute",
          top: 0,
          right: 0,
          bottom: 0,
          left: 0,
          backgroundColor: colors.backdrop,
        },
        card: { width: "100%", maxWidth: 560, maxHeight: "100%" },
        content: { flexShrink: 1 },
        field: {
          minHeight: 56,
          paddingLeft: space.md,
          paddingRight: space.sm,
          flexDirection: "row",
          alignItems: "center",
          gap: space.sm,
        },
        cancel: {
          minHeight: 48,
          minWidth: 48,
          justifyContent: "center",
          alignItems: "center",
          paddingHorizontal: space.xs,
        },
        cancelText: { ...typography.body, color: colors.accent, fontWeight: "500" },
        fieldRuled: {
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: colors.hairline,
        },
        input: {
          flex: 1,
          color: colors.textPrimary,
          fontSize: typography.title.fontSize,
          padding: 0,
        },
        list: {
          maxHeight: Math.min(420, Math.max(160, height - insets.top - insets.bottom - 180)),
        },
        hit: {
          minHeight: 48,
          marginHorizontal: 6,
          paddingHorizontal: 12,
          borderRadius: radii.sm,
          flexDirection: "row",
          alignItems: "center",
          gap: space.sm,
        },
        first: { backgroundColor: colors.selection },
        pressed: { backgroundColor: colors.controlHover },
        hitText: { flex: 1, minWidth: 0 },
        hitLabel: {
          color: colors.textPrimary,
          fontSize: typography.body.fontSize,
          fontWeight: "500",
        },
        hitDetail: { color: colors.textTertiary, fontSize: typography.detail.fontSize },
        // The first hit stands on the selection fill, where the meta ink read 4.32:1.
        firstDetail: { color: colors.textSecondary },
        none: { color: colors.textSecondary, padding: 18, fontSize: typography.body.fontSize },
        foot: { height: 6 },
      }),
    [colors, height, insets.bottom, insets.left, insets.right, insets.top],
  );
  return (
    <Modal
      animationType="fade"
      onDismiss={runPending}
      onRequestClose={close}
      transparent
      visible={query !== undefined}
    >
      <KeyboardPage leaves={insets.bottom} style={styles.backdrop}>
        <Pressable
          accessibilityLabel={MOBILE_COPY.goToAnythingClose}
          accessibilityRole="button"
          onPress={close}
          style={styles.dismiss}
          testID="mobile-go-to-dismiss"
        />
        <LiquidGlassSurface
          contentStyle={styles.content}
          radius={radii.lg}
          style={styles.card}
          testID="mobile-go-to"
        >
          <View
            style={[
              styles.field,
              hits.length > 0 || (query !== undefined && query.trim().length > 0)
                ? styles.fieldRuled
                : null,
            ]}
          >
            <Icon color={colors.textSecondary} name="search" size={20} />
            <TextInput
              accessibilityLabel={projectsOnly ? MOBILE_COPY.projects : MOBILE_COPY.goToAnything}
              autoCapitalize="none"
              autoCorrect={false}
              autoFocus
              onChangeText={(text) => setQuery((current) => current && { ...current, query: text })}
              onSubmitEditing={() => {
                const first = hits[0];
                if (first !== undefined) choose(first);
              }}
              placeholder={
                projectsOnly ? MOBILE_COPY.projects : MOBILE_COPY.goToAnythingPlaceholder
              }
              placeholderTextColor={colors.textTertiary}
              returnKeyType="go"
              style={styles.input}
              testID="mobile-go-to-input"
              value={query ?? ""}
            />
            {query ? (
              <Pressable
                accessibilityLabel={MOBILE_COPY.clearSearch}
                accessibilityRole="button"
                style={{
                  minWidth: 44,
                  minHeight: 48,
                  justifyContent: "center",
                  alignItems: "center",
                }}
                onPress={() => setQuery((current) => current && { ...current, query: "" })}
              >
                <Icon name="close-circle" size={18} color={colors.textSecondary} />
              </Pressable>
            ) : null}
            <Pressable
              accessibilityRole="button"
              onPress={close}
              testID="mobile-go-to-cancel"
              style={styles.cancel}
            >
              <Text style={styles.cancelText}>{t("Cancel")}</Text>
            </Pressable>
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" style={styles.list}>
            <SearchProgress
              search={overflow ? { ...search, truncated: true } : search}
              label={(id) =>
                (hosts.some((host) => host.hostId === id) &&
                  formatScreenshotSafeLabel(hostLabel(id))) ||
                t("Computer")
              }
            />
            {query !== undefined &&
            hits.length === 0 &&
            !search.pending &&
            !search.unavailable.length ? (
              <Text style={styles.none}>{MOBILE_COPY.goToAnythingNone}</Text>
            ) : null}
            {hits.map((hit, index) => {
              const { label, detail, key, heading, icon } = presentHit(hit, hostLabel);
              return (
                <View key={key}>
                  {hits[index - 1]?.kind !== hit.kind &&
                  !(hit.kind === "resume" && hits[index - 1]?.kind === "review") ? (
                    <GroupHeading inset label={heading} />
                  ) : null}
                  <PointerHover effect="hover" radius={radii.sm}>
                    <Pressable
                      accessibilityLabel={
                        detail === undefined ? label : `${label}, ${tShared(detail)}`
                      }
                      accessibilityRole="button"
                      onPress={() => choose(hit)}
                      style={({ pressed }) => [
                        styles.hit,
                        // Return opens it.
                        index === 0 && !!query?.trim() ? styles.first : null,
                        pressed ? styles.pressed : null,
                      ]}
                      testID={`mobile-go-to-${key}`}
                    >
                      <Icon color={colors.textSecondary} name={icon} size={18} />
                      <View style={styles.hitText}>
                        <Text numberOfLines={1} style={styles.hitLabel}>
                          {label}
                        </Text>
                        {detail === undefined ? null : (
                          <Text
                            numberOfLines={hit.kind === "message" ? 2 : 1}
                            style={[styles.hitDetail, index === 0 ? styles.firstDetail : null]}
                          >
                            {tShared(detail)}
                          </Text>
                        )}
                      </View>
                    </Pressable>
                  </PointerHover>
                </View>
              );
            })}
            {!projectsOnly && query?.trim() ? (
              <Pressable
                accessibilityRole="button"
                style={({ pressed }) => [styles.hit, pressed ? styles.pressed : null]}
                testID="mobile-go-to-filter"
                onPress={() => {
                  livePlaceListState.threads.keep({ search: query, scroll: { offset: 0 } });
                  close();
                  props.onSelectPlace("threads");
                }}
              >
                <Icon name="options-outline" size={18} color={colors.textSecondary} />
                <Text style={styles.hitLabel}>{t("Filter current threads")}</Text>
              </Pressable>
            ) : null}
            <View style={styles.foot} />
          </ScrollView>
        </LiquidGlassSurface>
      </KeyboardPage>
    </Modal>
  );
}
