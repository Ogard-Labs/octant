import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ContinuationLine } from "@octant/contracts/continue-on-desktop";
import type { ThreadPanePaths } from "./threadPanesPresentation";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ActivityIndicator, Alert, ScrollView, StyleSheet, View } from "react-native";
import { Text } from "../ui/Text";
import { pullRequestStateInk } from "../ui/statusPresentation";
import {
  listMobileThreadDirectory,
  loadMobileCodeBoardCard,
  loadMobileCheckoutEnvironment,
  loadMobileCodeFilePreview,
  loadMobileContextMeter,
  loadMobileGitHistory,
  loadMobileLocalServers,
  loadMobileThreadTurnMetrics,
  loadMobileWorkFilePreview,
  loadMobileWorkingTreeFileDiff,
  loadMobileWorkingTreeReview,
  pullMobileCodeBranch,
  readMobileServerProjectResources,
  type HostResourceRead,
  type MobileLiveTask,
  type MobileWorkingTreeFileRead,
  type MobileFilePreviewRead,
  type MobileInboxMode,
  type MobileMentionFileCandidate,
  type MobilePaneRead,
  type MobilePullRequestSwitchTarget,
  type MobileRemoteTransport,
  type MobileSubagent,
} from "@octant/client-runtime";
import type { CodeOperationCommand, ThreadWithCheckout } from "@octant/contracts";
import { CreatePullRequestSheet } from "../pulls/CreatePullRequestSheet";
import { CodeGitActions, type CodeGitStanding } from "../git/CodeGitActions";
import type { RemoteThreadSurfaceKind } from "@octant/client-runtime";
import { subagentsPillLabel } from "../agents/subagentsPresentation";
import type { ThreadSubagents } from "../agents/useThreadSubagents";
import { MOBILE_COPY } from "../copy";
import { GOAL_COPY } from "../goal/goalCopy";
import type { MobileThreadSurfaceOption } from "../surfaces/threadSurfacePresentation";
import { isPreviewImage } from "../surfaces/filePreviewCache";
import {
  handleFilePreviewRead,
  openCachedNativePreview,
  type ImagePreviewModalState,
} from "../surfaces/presentFilePreview";
import { threadStats, threadStatsInputOf } from "@octant/domain";
import { radii, space, typography, useTheme } from "../../design-system";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { BottomSheet } from "../ui/BottomSheet";
import type { MobileDiffFocus } from "../navigation/routes";
import type { MobileIconName } from "../ui/IconButton";
import { ImagePreviewModal } from "../ui/ImagePreviewModal";
import { ListNote, ListRow, ListSection } from "../ui/NativeChrome";
import { SegmentedControl } from "../ui/SegmentedControl";
import { UnifiedDiff } from "../ui/UnifiedDiff";
import { ChangedFilePager } from "../pulls/ChangedFilePager";
import { showsSite, ThreadSite } from "../sites/ThreadSite";
import { ThreadServerRows } from "../sites/ThreadServerRows";
import { useOpenSite, type ThreadSites } from "../sites/useOpenSite";
import { AgentCoordinationSection, STAT_NAMES } from "./AgentCoordinationSection";
import {
  changedFileRow,
  contextMeterPresentation,
  diffstatText,
  diffstatMarks,
  folderName,
  listMobileThreadPanes,
  subagentSummary,
  workingTreeTotals,
  type MobileThreadPaneId,
} from "./threadPanesPresentation";
import { t, tShared } from "../language/translate";

export interface ThreadPanesContentProps {
  readonly hostLabel?: string | undefined;
  /** Whether the panes are currently visible (sheet open or inspector column shown). */
  readonly visible: boolean;
  readonly focusDiff?: MobileDiffFocus | undefined;
  /** The pane it opens on; the last one shown otherwise. */
  readonly initialPane?: MobileThreadPaneId | undefined;
  readonly paths?: ThreadPanePaths | undefined;
  readonly onContinueOnDesktop?:
    | ((location: {
        readonly diff: {
          readonly checkoutId: string;
          readonly path: string;
          readonly line?: ContinuationLine;
        };
      }) => void)
    | undefined;
  /** Optional controlled pane selection, preserved across sheet/inspector transitions. */
  readonly activePane?: MobileThreadPaneId | undefined;
  readonly onSelectPane?: ((pane: MobileThreadPaneId) => void) | undefined;
  readonly transport: MobileRemoteTransport;
  readonly mode: MobileInboxMode;
  readonly threadId: string;
  /** The Project id for folder threads, used to list the bound folder in Files. */
  readonly folderProjectId?: string | undefined;
  /** The checkout thread once loaded; Environment, Review, and Files need its Project and checkout. */
  readonly checkoutThread: ThreadWithCheckout | undefined;
  readonly hasGitCheckout: boolean;
  /** Full-screen views besides the conversation the host would fill (Browser today). */
  readonly views: ReadonlyArray<MobileThreadSurfaceOption>;
  readonly onOpenView: (view: RemoteThreadSurfaceKind) => void;
  /**
   * Only a device paired by the host person can use these tools.
   * A folder or checkout offers the Project terminal and Private page.
   * A thread without a folder offers Import HTML.
   */
  readonly tools: ReadonlyArray<ThreadTool>;
  readonly onOpenTool: (tool: ThreadTool) => void;
  /** The thread's subagents and background tasks, as the screen reads them. */
  readonly agents: {
    readonly subagents: ReadonlyArray<MobileSubagent>;
    readonly liveTasks: ReadonlyArray<MobileLiveTask>;
    /** The computer refused: this device may not read the thread's subagents. */
    readonly refused: boolean;
    /** Set until a read has answered, so an empty list is not taken for none. */
    readonly unanswered?: ThreadSubagents["unanswered"];
  };
  /** Opens the sheet that lists each subagent. */
  readonly onOpenAgents: () => void;
  /** Opens the thread's Canvases and the host's Artifact library. */
  readonly onOpenCanvases?: (() => void) | undefined;
  /** The thread's Goal in one line, opened in a sheet of its own; absent where there is none to show. */
  readonly goal?: { readonly detail: string; readonly onOpen: () => void } | undefined;
  /** Opens a checkout thread's linked pull request on the phone's shared PR page. */
  readonly onOpenPullRequest?: ((target: MobilePullRequestSwitchTarget) => void) | undefined;
  /** True when this thread's Project lives on a registered remote Linux server. */
  readonly onServer?: boolean;
  readonly watchingOnly?: boolean | undefined;
  /** The computer's own person paired this device at Full, so it may move the checkout's branch. */
  readonly actsAsHostPerson?: boolean | undefined;
  /** The panes stand beside the thread, so a site opened from them may too. */
  readonly besideThread?: boolean;
  readonly confirmCodeOperation?:
    | ((command: CodeOperationCommand) => Promise<string | undefined>)
    | undefined;
}

export interface ThreadPanesSheetProps extends ThreadPanesContentProps {
  readonly onClose: () => void;
}

export type ThreadTool = "actions" | "terminal" | "page" | "import-html";

const VIEW_ICONS: Readonly<Partial<Record<RemoteThreadSurfaceKind, MobileIconName>>> = {
  browser: "globe-outline",
  simulator: "phone-portrait-outline",
  android: "phone-portrait-outline",
  desktop: "desktop-outline",
};

const TOOL_ROWS: Readonly<
  Record<ThreadTool, { readonly label: string; readonly icon: MobileIconName }>
> = {
  actions: { label: MOBILE_COPY.projectActionsTitle, icon: "play-outline" },
  terminal: { label: MOBILE_COPY.projectTerminalTitle, icon: "terminal-outline" },
  page: { label: MOBILE_COPY.projectPageTitle, icon: "globe-outline" },
  "import-html": { label: MOBILE_COPY.canvasImportHtml, icon: "code-slash-outline" },
};

/**
 * Shared thread panes body rendered either inside `ThreadPanesSheet` (compact
 * width) or directly inside a wide-screen inspector column.
 */
export function ThreadPanesContent(props: ThreadPanesContentProps) {
  const panes = useMemo(
    () => listMobileThreadPanes(props.mode, props.hasGitCheckout),
    [props.mode, props.hasGitCheckout],
  );
  const [uncontrolledPane, setUncontrolledPane] = useState<MobileThreadPaneId>(
    panes[0]?.id ?? "context",
  );
  const pane = props.activePane ?? uncontrolledPane;
  const setPane = (next: MobileThreadPaneId) => {
    setUncontrolledPane(next);
    props.onSelectPane?.(next);
  };
  const { initialPane, visible } = props;
  useEffect(() => {
    if (visible && initialPane !== undefined && props.activePane === undefined) {
      setUncontrolledPane(initialPane);
      props.onSelectPane?.(initialPane);
    }
  }, [initialPane, visible, props.activePane]);
  const active = panes.some((entry) => entry.id === pane) ? pane : (panes[0]?.id ?? "context");
  const scope =
    props.checkoutThread === undefined
      ? undefined
      : {
          threadId: props.threadId,
          projectId: String(props.checkoutThread.projectId),
          checkoutId: String(props.checkoutThread.checkoutId),
        };
  const git: CodeGitStanding = {
    watchingOnly: props.watchingOnly === true,
    actsAsHostPerson: props.actsAsHostPerson === true,
    onServer: props.onServer === true,
    confirmOperation: props.confirmCodeOperation,
  };

  const sites = useOpenSite({
    hostId: props.transport.hostId,
    threadId: props.threadId,
    projectId: scope?.projectId,
  });
  const site = <ThreadSite beside={props.besideThread === true} sites={sites} />;
  if (props.besideThread === true && showsSite(sites)) return site;

  // Carry optional tools with the pane. A focused diff owns its viewport until Back.
  const tools = (
    <>
      {site}
      {props.views.length === 0 ? null : (
        <View style={styles.views}>
          <ListSection title={MOBILE_COPY.threadViews}>
            {props.views.map((view, index) => (
              <ListRow
                accessory="chevron"
                icon={VIEW_ICONS[view.id] ?? "open-outline"}
                key={view.id}
                label={view.label}
                last={index === props.views.length - 1}
                onPress={() => props.onOpenView(view.id)}
                testID={`mobile-thread-view-${view.id}`}
              />
            ))}
          </ListSection>
        </View>
      )}
      {props.goal === undefined ? null : (
        <View style={styles.views}>
          <ListSection>
            <ListRow
              accessory="chevron"
              detail={tShared(props.goal.detail)}
              icon="locate-outline"
              label={GOAL_COPY.title}
              last
              onPress={props.goal.onOpen}
              testID="mobile-thread-open-goal"
            />
          </ListSection>
        </View>
      )}
      {props.onOpenCanvases === undefined ? null : (
        <View style={styles.views}>
          <ListSection title={MOBILE_COPY.canvasSection}>
            <ListRow
              accessory="chevron"
              icon="layers-outline"
              label={MOBILE_COPY.canvasesTitle}
              last
              onPress={props.onOpenCanvases}
              testID="mobile-thread-open-canvases"
            />
          </ListSection>
        </View>
      )}
      {props.tools.length === 0 ? null : (
        <View style={styles.views}>
          <ListSection
            title={
              props.mode === THREAD_ROUTE.text
                ? MOBILE_COPY.canvasSection
                : MOBILE_COPY.projectTools
            }
          >
            {props.tools.map((tool, index) => (
              <ListRow
                accessory="chevron"
                icon={TOOL_ROWS[tool].icon}
                key={tool}
                label={TOOL_ROWS[tool].label}
                last={index === props.tools.length - 1}
                onPress={() => props.onOpenTool(tool)}
                testID={`mobile-thread-tool-${tool}`}
              />
            ))}
          </ListSection>
        </View>
      )}
    </>
  );
  return (
    <View style={styles.fill}>
      <View style={styles.switcher}>
        <SegmentedControl
          onSelect={setPane}
          optionTestID={(id) => `mobile-thread-pane-${id}`}
          options={panes}
          selected={active}
          testID="mobile-thread-pane-switcher"
        />
      </View>
      {props.visible && active === "review" && scope !== undefined ? (
        // The Review pane brings its own scrolling: its open diff is a
        // virtualized list, which a vertical ScrollView around it would defeat.
        <ReviewPane
          tools={tools}
          paths={props.paths}
          key={`${props.transport.hostId}:${scope.threadId}:${scope.checkoutId}:${props.focusDiff?.requestId ?? ""}`}
          hostLabel={props.hostLabel}
          focus={props.focusDiff?.checkoutId === scope.checkoutId ? props.focusDiff : undefined}
          scope={scope}
          checkoutThread={props.checkoutThread}
          git={git}
          transport={props.transport}
          onContinueOnDesktop={props.onContinueOnDesktop}
        />
      ) : props.visible ? (
        <ScrollView contentContainerStyle={styles.content} style={styles.scroll}>
          {tools}
          {active === "environment" ? (
            scope === undefined ? (
              <Loading />
            ) : (
              <EnvironmentPane
                checkoutThread={props.checkoutThread}
                confirmCodeOperation={props.confirmCodeOperation}
                git={git}
                onOpenAgents={() => setPane("agents")}
                onOpenPullRequest={props.onOpenPullRequest}
                onOpenReview={() => setPane("review")}
                onServer={props.onServer === true}
                scope={scope}
                sites={sites}
                transport={props.transport}
                watchingOnly={props.watchingOnly === true}
              />
            )
          ) : active === "review" ? (
            <Loading />
          ) : active === "files" ? (
            <FilesPane
              key={JSON.stringify([
                props.transport.hostId,
                props.mode,
                props.threadId,
                scope?.checkoutId,
                props.folderProjectId,
              ])}
              paths={props.paths}
              checkoutScope={scope}
              mode={props.mode}
              threadId={props.threadId}
              transport={props.transport}
              folderProjectId={props.folderProjectId}
            />
          ) : active === "context" ? (
            <ContextPane mode={props.mode} threadId={props.threadId} transport={props.transport} />
          ) : (
            <AgentsPane
              agents={props.agents}
              mode={props.mode}
              onOpenAgents={props.onOpenAgents}
              threadId={props.threadId}
              transport={props.transport}
              watchingOnly={props.watchingOnly === true}
            />
          )}
        </ScrollView>
      ) : null}
    </View>
  );
}

/**
 * The desktop thread's side panes at phone scale: one sheet, one segmented
 * control to move between them. Every row comes from a read the computer
 * forwards to a paired device, and little is changed from here. The tool rows
 * above them open the device's own tools in sheets of their own.
 */
export function ThreadPanesSheet(props: ThreadPanesSheetProps) {
  const panes = useMemo(
    () => listMobileThreadPanes(props.mode, props.hasGitCheckout),
    [props.mode, props.hasGitCheckout],
  );
  const active =
    props.activePane !== undefined && panes.some((entry) => entry.id === props.activePane)
      ? props.activePane
      : (panes[0]?.id ?? "context");

  return (
    <BottomSheet
      onClose={props.onClose}
      size="full"
      testID="mobile-thread-panes"
      title={
        props.views.length > 0 || props.tools.length > 0 || props.onOpenCanvases !== undefined
          ? MOBILE_COPY.threadViewsAndPanes
          : PANE_TITLES[active]
      }
      visible={props.visible}
    >
      <ThreadPanesContent {...props} />
    </BottomSheet>
  );
}

/** The desktop tool names; the segment says Context for room, the title says it whole. */
const PANE_TITLES: Readonly<Record<MobileThreadPaneId, string>> = {
  environment: t("Environment"),
  review: t("Review"),
  files: MOBILE_COPY.filesPaneTitle,
  context: t("Context & usage"),
  agents: t("Agents"),
};

const styles = StyleSheet.create({
  views: { paddingBottom: space.sm },
  switcher: { paddingHorizontal: space.md, paddingBottom: space.md },
  scroll: { flexGrow: 0 },
  content: { paddingBottom: space.lg },
  fill: { flex: 1 },
});

interface PaneScope {
  readonly threadId: string;
  readonly projectId: string;
  readonly checkoutId: string;
}

/** One read, started when its pane opens and dropped if the pane closes first. */
function usePaneRead<T>(
  load: () => Promise<MobilePaneRead<T>>,
  key: string,
): MobilePaneRead<T> | undefined {
  const [read, setRead] = useState<MobilePaneRead<T> | undefined>();
  useEffect(() => {
    let current = true;
    setRead(undefined);
    void load().then((answer) => {
      if (current) setRead(answer);
    });
    return () => {
      current = false;
    };
    // The key names everything the read depends on; `load` is a new closure each render.
  }, [key]);
  return read;
}

function Loading() {
  const { colors } = useTheme();
  return <ActivityIndicator color={colors.accent} style={{ marginVertical: space.lg }} />;
}

/** A read that did not come back ready, said in the host's or the phone's words. */
function ReadNote(props: { readonly read: MobilePaneRead<unknown> }) {
  const { colors } = useTheme();
  if (props.read.status === "ready") return null;
  return (
    <ListNote
      last
      text={tShared(props.read.message)}
      tone={props.read.status === "refused" ? colors.textSecondary : colors.danger}
    />
  );
}

function formatGigabytes(bytes: number): string {
  const gib = bytes / (1024 * 1024 * 1024);
  return gib >= 10 ? t`${Math.round(gib)} GB` : t`${gib.toFixed(1)} GB`;
}

const FETCH_STOPPED_COPY: Readonly<Record<string, string>> = {
  off: t("Background fetch is off for this repository."),
  "no-remote-branch": t("This branch has no remote tracking branch yet."),
  "auth-failed": t("Background fetch failed authentication on the host."),
  timeout: t("Background fetch timed out on the host."),
  backoff: t("Background fetch paused temporarily after errors."),
};

function EnvironmentPane(props: {
  readonly transport: MobileRemoteTransport;
  readonly scope: PaneScope;
  readonly sites: ThreadSites;
  readonly checkoutThread: ThreadWithCheckout | undefined;
  readonly onServer: boolean;
  readonly watchingOnly: boolean;
  readonly git: CodeGitStanding;
  readonly confirmCodeOperation?:
    | ((command: CodeOperationCommand) => Promise<string | undefined>)
    | undefined;
  readonly onOpenReview: () => void;
  readonly onOpenAgents: () => void;
  readonly onOpenPullRequest?: ((target: MobilePullRequestSwitchTarget) => void) | undefined;
}) {
  const { colors } = useTheme();
  const [refreshEpoch, setRefreshEpoch] = useState(0);
  const [pullBusy, setPullBusy] = useState(false);
  const [pullNotice, setPullNotice] = useState<
    { readonly tone: "done" | "refused"; readonly text: string } | undefined
  >();
  const [createPrOpen, setCreatePrOpen] = useState(false);
  const key = `${props.transport.hostId}:${props.scope.threadId}:${String(refreshEpoch)}`;
  const environment = usePaneRead(
    () => loadMobileCheckoutEnvironment(props.transport, props.scope),
    `env:${key}`,
  );
  const servers = usePaneRead(
    () => loadMobileLocalServers(props.transport, props.scope),
    `servers:${key}`,
  );
  const card = usePaneRead(
    () => loadMobileCodeBoardCard(props.transport, props.scope.threadId),
    `card:${key}`,
  );
  const [vitals, setVitals] = useState<HostResourceRead | undefined>();
  useEffect(() => {
    if (!props.onServer) {
      setVitals(undefined);
      return;
    }
    const controller = new AbortController();
    void readMobileServerProjectResources(
      props.transport,
      props.scope.projectId,
      controller.signal,
    ).then((read) => {
      if (!controller.signal.aborted) setVitals(read);
    });
    return () => controller.abort();
  }, [props.onServer, props.scope.projectId, props.transport]);
  if (environment === undefined) return <Loading />;
  const observation = environment.status === "ready" ? environment.value : undefined;
  const linked = card?.status === "ready" ? card.value?.linkedPullRequest : undefined;
  const agents = card?.status === "ready" ? card.value?.childAgents : undefined;

  return (
    <View testID="mobile-pane-environment">
      <ListSection>
        {observation === undefined ? (
          <ReadNote read={environment} />
        ) : observation.status !== "ready" ? (
          <>
            <ListRow label={formatScreenshotSafeLabel(observation.projectName)} />
            <ListNote last text={observation.reason} tone={colors.textSecondary} />
          </>
        ) : (
          <>
            <ListRow
              detail={`${
                observation.branch.kind === "named"
                  ? observation.branch.name
                  : t`Detached HEAD ${observation.branch.oid.slice(0, 12)}`
              } · ${folderName(observation.worktreeRoot)}`}
              icon="git-branch-outline"
              label={formatScreenshotSafeLabel(observation.projectName)}
              {...(observation.commitsAhead !== undefined || observation.commitsBehind !== undefined
                ? {
                    value:
                      [
                        observation.commitsAhead !== undefined && observation.commitsAhead > 0
                          ? t`${String(observation.commitsAhead)} ahead`
                          : undefined,
                        observation.commitsBehind !== undefined && observation.commitsBehind > 0
                          ? t`${String(observation.commitsBehind)} behind`
                          : undefined,
                      ]
                        .filter((part): part is string => part !== undefined)
                        .join(" · ") || t("Up to date"),
                  }
                : {})}
            />
            {observation.commitsBehind !== undefined &&
            observation.commitsBehind > 0 &&
            props.git.actsAsHostPerson &&
            !props.onServer &&
            !props.watchingOnly &&
            props.checkoutThread !== undefined &&
            props.checkoutThread.executionPolicy !== "plan" ? (
              <ListRow
                accessory="none"
                icon="arrow-down"
                label={pullBusy ? t("Pulling branch…") : t("Pull branch (fast-forward)")}
                labelTone={colors.accent}
                onPress={
                  pullBusy
                    ? undefined
                    : () => {
                        const targetThread = props.checkoutThread;
                        if (targetThread === undefined) return;
                        Alert.alert(
                          t("Fast-forward branch?"),
                          observation.commitsBehind === 1
                            ? t`Pull ${String(observation.commitsBehind)} remote commit onto this branch? Diverged branches are left untouched.`
                            : t`Pull ${String(observation.commitsBehind)} remote commits onto this branch? Diverged branches are left untouched.`,
                          [
                            { text: t("Cancel"), style: "cancel" },
                            {
                              text: t("Pull"),
                              onPress: () => {
                                setPullBusy(true);
                                setPullNotice(undefined);
                                void pullMobileCodeBranch({
                                  transport: props.transport,
                                  thread: targetThread,
                                  ...(props.confirmCodeOperation === undefined
                                    ? {}
                                    : { confirmOperation: props.confirmCodeOperation }),
                                })
                                  .then((outcome) => {
                                    if (outcome.status === "ok") {
                                      setPullNotice({
                                        tone: "done",
                                        text: t("Branch fast-forwarded."),
                                      });
                                      setRefreshEpoch((n) => n + 1);
                                    } else {
                                      setPullNotice({ tone: "refused", text: outcome.message });
                                    }
                                  })
                                  .finally(() => setPullBusy(false));
                              },
                            },
                          ],
                        );
                      }
                }
                testID="mobile-pane-environment-pull"
              />
            ) : null}
            {observation.backgroundFetchStopped !== undefined ? (
              <ListNote
                text={
                  FETCH_STOPPED_COPY[observation.backgroundFetchStopped] ??
                  t("Background fetch is paused for this repository.")
                }
                tone={colors.textSecondary}
              />
            ) : null}
            {pullNotice === undefined ? null : (
              <ListNote
                text={pullNotice.text}
                tone={pullNotice.tone === "done" ? colors.success : colors.danger}
              />
            )}
            <ListRow
              accessibilityLabel={
                observation.changes === "clean" ? t("No uncommitted changes") : t("View changes")
              }
              icon="document-text-outline"
              label={
                observation.changes === "clean"
                  ? t("No uncommitted changes")
                  : t("Uncommitted changes")
              }
              last
              testID="mobile-pane-environment-changes"
              {...(observation.changes === "clean"
                ? {}
                : {
                    onPress: props.onOpenReview,
                    ...(observation.insertions === undefined || observation.deletions === undefined
                      ? {}
                      : {
                          value: diffstatText(observation.insertions, observation.deletions),
                          valueMarks: diffstatMarks(
                            observation.insertions,
                            observation.deletions,
                            colors,
                          ),
                        }),
                  })}
            />
          </>
        )}
      </ListSection>
      {observation?.status === "ready" && props.checkoutThread !== undefined ? (
        <CodeGitActions
          commitsAhead={observation.commitsAhead}
          onDone={(outcome) => {
            setPullNotice(outcome === undefined ? undefined : { tone: "done", text: outcome });
            setRefreshEpoch((n) => n + 1);
          }}
          place="environment"
          standing={props.git}
          thread={props.checkoutThread}
          transport={props.transport}
        />
      ) : null}

      {!props.onServer ? null : (
        <ListSection title={t("Server vitals")}>
          {vitals === undefined ? (
            <ListRow icon="pulse-outline" label={t("Server load")} last value={t("Reading")} />
          ) : vitals.status === "ready" ? (
            <>
              <ListRow
                icon="speedometer-outline"
                label="CPU"
                value={
                  vitals.snapshot.cores === 1
                    ? t`${String(vitals.snapshot.cpuPercent)}% · ${vitals.snapshot.cores} core`
                    : t`${String(vitals.snapshot.cpuPercent)}% · ${vitals.snapshot.cores} cores`
                }
              />
              <ListRow
                icon="hardware-chip-outline"
                label={t("Memory")}
                last={vitals.snapshot.disk === undefined && vitals.snapshot.gpu === undefined}
                value={`${formatGigabytes(vitals.snapshot.memory.usedBytes)} / ${formatGigabytes(vitals.snapshot.memory.totalBytes)}`}
              />
              {vitals.snapshot.disk === undefined ? null : (
                <ListRow
                  icon="disc-outline"
                  label={t("Disk")}
                  last={vitals.snapshot.gpu === undefined}
                  value={t`${formatGigabytes(vitals.snapshot.disk.usedBytes)} used · ${formatGigabytes(vitals.snapshot.disk.freeBytes)} free`}
                />
              )}
              {vitals.snapshot.gpu === undefined ? null : (
                <ListRow
                  icon="cube-outline"
                  label="GPU"
                  last
                  value={`${String(vitals.snapshot.gpu.percent)}%`}
                />
              )}
            </>
          ) : (
            <ListNote
              last
              text={
                vitals.status === "unsupported"
                  ? t("This server does not report live load figures.")
                  : vitals.status === "refused"
                    ? t("Only the computer's own person can read server vitals.")
                    : t("Server vitals could not be read.")
              }
              tone={colors.textSecondary}
            />
          )}
        </ListSection>
      )}
      <ListSection title={t("Running")}>
        {servers === undefined ? (
          <ListRow icon="radio-outline" label={t("Local servers")} value={t("Reading")} />
        ) : servers.status !== "ready" ? (
          <>
            <ListRow icon="radio-outline" label={t("Local servers")} />
            <ReadNote read={servers} />
          </>
        ) : servers.value.currentCheckout.length === 0 ? (
          <ListRow
            icon="radio-outline"
            label={t("Local servers")}
            value={
              servers.value.other.length === 0 ? t("None") : t`${servers.value.other.length} other`
            }
          />
        ) : (
          <ThreadServerRows listeners={servers.value.currentCheckout} sites={props.sites} />
        )}
        <ListRow
          icon="people-outline"
          label={t("Agents")}
          last
          onPress={props.onOpenAgents}
          detail={
            agents === undefined
              ? card === undefined
                ? t("Reading")
                : t("Unknown")
              : subagentSummary(agents)
          }
        />
      </ListSection>

      <ListSection title={t("Delivery")}>
        {(() => {
          const openLinked = (() => {
            if (props.onOpenPullRequest === undefined) return undefined;
            const summary =
              card?.status === "ready" ? card.value?.pullRequestSummaries.items[0] : undefined;
            if (summary !== undefined) {
              return () =>
                props.onOpenPullRequest?.({
                  projectId: String(summary.identity.projectId),
                  repositoryOwner: summary.identity.repositoryOwner,
                  repositoryName: summary.identity.repositoryName,
                  number: summary.identity.number,
                });
            }
            if (linked?.kind === "linked") {
              const [owner, name, ...rest] = linked.baseRepository.split("/");
              if (owner !== undefined && name !== undefined && rest.length === 0) {
                return () =>
                  props.onOpenPullRequest?.({
                    projectId: props.scope.projectId,
                    repositoryOwner: owner,
                    repositoryName: name,
                    number: linked.number,
                  });
              }
            }
            return undefined;
          })();
          return (
            <ListRow
              icon="git-pull-request-outline"
              iconColor={
                linked?.kind === "linked" ? pullRequestStateInk(linked.state, colors) : undefined
              }
              label={t("Pull request")}
              last={
                !(
                  linked?.kind === "none" &&
                  !props.watchingOnly &&
                  props.checkoutThread !== undefined &&
                  props.checkoutThread.executionPolicy !== "plan"
                )
              }
              onPress={openLinked}
              testID="mobile-pane-environment-pull-request"
              {...(linked === undefined
                ? { value: card === undefined ? t("Reading") : t("Unknown") }
                : linked.kind === "none"
                  ? { value: t("None") }
                  : {
                      value: `#${linked.number} · ${linked.state}`,
                      valueTone: pullRequestStateInk(linked.state, colors),
                      detail: `${linked.headBranch} → ${linked.baseBranch}`,
                    })}
            />
          );
        })()}
        {linked?.kind === "none" &&
        !props.watchingOnly &&
        props.checkoutThread !== undefined &&
        props.checkoutThread.executionPolicy !== "plan" ? (
          <>
            <ListRow
              accessory="none"
              icon="add-circle-outline"
              label={t("Create pull request…")}
              labelTone={colors.accent}
              last
              onPress={() => setCreatePrOpen(true)}
              testID="mobile-pane-environment-create-pr"
            />
            <CreatePullRequestSheet
              confirmOperation={props.confirmCodeOperation}
              onClose={() => setCreatePrOpen(false)}
              onCreated={() => setRefreshEpoch((n) => n + 1)}
              thread={props.checkoutThread}
              transport={props.transport}
              visible={createPrOpen}
            />
          </>
        ) : null}
      </ListSection>
      {card?.status === "ready" ? null : card === undefined ? null : (
        <ListSection>
          <ReadNote read={card} />
        </ListSection>
      )}
    </View>
  );
}

/** A page change immediately hides the previous answer, even before the new effect runs. */
function useWorkingTreeFile(
  transport: MobileRemoteTransport,
  { threadId, checkoutId }: PaneScope,
  paths: ReadonlyArray<string> | undefined,
): MobileWorkingTreeFileRead | undefined {
  const [patch, setPatch] = useState<{
    readonly paths: ReadonlyArray<string>;
    readonly read: MobileWorkingTreeFileRead;
  }>();
  // Keep the last answer for a return from the list without retaining an entire large checkout.
  const answer = patch?.paths === paths ? patch?.read : undefined;
  const loaded = answer?.status === "ready";
  useEffect(() => {
    if (!paths || loaded) return;
    let current = true;
    void loadMobileWorkingTreeFileDiff(transport, { threadId, checkoutId }, paths).then((read) => {
      if (current) setPatch({ paths, read });
    });
    return () => {
      current = false;
    };
  }, [transport, threadId, checkoutId, paths, loaded]);
  return answer;
}

function ReviewPane(props: {
  readonly tools: ReactNode;
  readonly paths: ThreadPanePaths | undefined;
  readonly hostLabel: string | undefined;
  readonly focus?: MobileDiffFocus | undefined;
  readonly onContinueOnDesktop?: ThreadPanesContentProps["onContinueOnDesktop"];
  readonly transport: MobileRemoteTransport;
  readonly scope: PaneScope;
  readonly checkoutThread: ThreadWithCheckout | undefined;
  readonly git: CodeGitStanding;
}) {
  const { colors } = useTheme();
  const [refreshEpoch, setRefreshEpoch] = useState(0);
  const key = `${props.transport.hostId}:${props.scope.threadId}:${props.scope.checkoutId}:${String(refreshEpoch)}`;
  const changes = usePaneRead(
    () => loadMobileWorkingTreeReview(props.transport, props.scope),
    `changes:${key}`,
  );
  const history = usePaneRead(
    () => loadMobileGitHistory(props.transport, props.scope),
    `history:${key}`,
  );
  const restored = props.paths?.review(props.focus?.requestId);
  const [open, selectDiff] = useState<string | undefined>(
    restored === undefined ? props.focus?.path : restored.path,
  );
  const [line, setLine] = useState<ContinuationLine | undefined>(
    restored === undefined ? props.focus?.line : undefined,
  );
  const setOpen = (path: string | undefined) => {
    props.paths?.visitReview(props.focus?.requestId, path);
    selectDiff(path);
  };
  const [previewBusy, setPreviewBusy] = useState(false);
  const [previewError, setPreviewError] = useState<string | undefined>();
  const [imageModal, setImageModal] = useState<
    | {
        readonly title: string;
        readonly uri: string;
        readonly mediaType: string;
        readonly bytes: Uint8Array;
      }
    | undefined
  >();
  const files = changes?.status === "ready" ? changes.value.files : [];
  const opened = files.find((file) => file.path === open && !file.binary && !file.withoutDiff);
  const patch = useWorkingTreeFile(props.transport, props.scope, opened?.pendingDiffPaths);
  if (changes === undefined) {
    return (
      <ScrollView contentContainerStyle={styles.content} style={styles.scroll}>
        {props.tools}
        <Loading />
      </ScrollView>
    );
  }
  const previewCodeFile = async (path: string) => {
    if (previewBusy) return;
    setPreviewBusy(true);
    setPreviewError(undefined);
    const read = await loadMobileCodeFilePreview({
      transport: props.transport,
      threadId: props.scope.threadId,
      checkoutId: props.scope.checkoutId,
      path,
    });
    setPreviewBusy(false);
    await handleFilePreviewRead(read, {
      onImage: setImageModal,
      onError: setPreviewError,
    });
  };
  if (opened !== undefined) {
    const resolved = patch?.status === "ready" ? patch.value : undefined;
    const stateToken =
      resolved?.stateToken ?? (changes.status === "ready" ? changes.value.stateToken : undefined);
    const stale = line !== undefined && line.stateToken !== stateToken;
    const showDiff = (path: string | undefined) => {
      setLine(undefined);
      setOpen(path);
      setPreviewError(undefined);
    };
    return (
      <ChangedFilePager
        backLabel={t("All changes")}
        backTestID="mobile-pane-review-back"
        editing={previewBusy}
        files={files.filter((file) => !file.binary && !file.withoutDiff)}
        onBack={() => showDiff(undefined)}
        onOpen={showDiff}
        path={opened.path}
        style={styles.fill}
        testID="mobile-pane-review-file"
      >
        <ListSection>
          {props.onContinueOnDesktop === undefined ? null : (
            <ListRow
              label={
                line && !stale
                  ? line.side === "original"
                    ? t`Continue on desktop · original line ${line.number}`
                    : t`Continue on desktop · modified line ${line.number}`
                  : t("Continue on desktop")
              }
              icon="desktop-outline"
              onPress={() =>
                props.onContinueOnDesktop?.({
                  diff: {
                    checkoutId: props.scope.checkoutId,
                    path: opened.path,
                    ...(line && !stale ? { line } : {}),
                  },
                })
              }
              testID="mobile-pane-review-continue-on-desktop"
              accessory="none"
            />
          )}
          {stale ? (
            <ListNote
              text={t("The checkout changed. The selected line is no longer available.")}
              tone={colors.danger}
            />
          ) : null}
          <ListRow
            accessibilityLabel={MOBILE_COPY.filePreviewOpen}
            icon="open-outline"
            label={previewBusy ? MOBILE_COPY.filePreviewLoading : MOBILE_COPY.filePreviewOpen}
            last={previewError === undefined}
            onPress={previewBusy ? undefined : () => void previewCodeFile(opened.path)}
            testID="mobile-pane-review-preview"
          />
          {previewError === undefined ? null : (
            <ListNote last text={tShared(previewError)} tone={colors.danger} />
          )}
        </ListSection>
        {patch?.status === "update-required" ? (
          <ListNote
            last
            text={t`Update Octant on ${formatScreenshotSafeLabel(props.hostLabel ?? t("your computer"))} to read this file.`}
          />
        ) : patch && patch.status !== "ready" ? (
          <ReadNote read={patch} />
        ) : resolved?.truncated ? (
          <ListNote
            last
            text={t("This file’s diff was cut at 256 KiB. Later lines are missing.")}
            testID="mobile-pane-review-file-cut"
          />
        ) : null}
        {opened.pendingDiffPaths && patch === undefined ? (
          <Loading />
        ) : resolved?.file.binary ? (
          <ListNote last text={t("Binary file")} />
        ) : (
          <UnifiedDiff
            key={opened.path}
            file={resolved?.file ?? opened}
            selectedLine={stale ? undefined : line}
            onSelectChange={
              stateToken && props.onContinueOnDesktop
                ? (side, number) => {
                    setLine((previous) =>
                      previous?.side === side && previous.number === number
                        ? undefined
                        : { side, number, stateToken },
                    );
                  }
                : undefined
            }
            truncated={opened.pendingDiffPaths !== undefined && resolved === undefined}
          />
        )}
        <ImagePreviewModal
          onClose={() => setImageModal(undefined)}
          onOpenNativeViewer={
            imageModal === undefined
              ? undefined
              : () => void openCachedNativePreview(imageModal, setPreviewError)
          }
          title={imageModal?.title ?? ""}
          uri={imageModal?.uri}
          visible={imageModal !== undefined}
        />
      </ChangedFilePager>
    );
  }
  const totals =
    (changes.status === "ready" ? changes.value.totals : undefined) ?? workingTreeTotals(files);
  return (
    <ScrollView contentContainerStyle={styles.content} style={styles.scroll}>
      {props.tools}
      <View testID="mobile-pane-review">
        {open && changes.status === "ready" ? (
          <ListNote
            text={t("This file no longer has a readable diff.")}
            tone={colors.textSecondary}
          />
        ) : null}
        {files.length > 0 && props.checkoutThread !== undefined ? (
          <CodeGitActions
            onDone={() => setRefreshEpoch((n) => n + 1)}
            place="review"
            standing={props.git}
            thread={props.checkoutThread}
            transport={props.transport}
          />
        ) : null}
        <ListSection
          footer={
            changes.status === "ready" && changes.value.truncated
              ? t("The first diff was cut at 256 KiB. Open a file to read its changes.")
              : undefined
          }
          titleMarks={
            files.length === 0
              ? undefined
              : diffstatMarks(totals.additions, totals.deletions, colors)
          }
          title={
            files.length === 0
              ? t("Uncommitted changes")
              : t`Uncommitted changes · ${diffstatText(totals.additions, totals.deletions)}`
          }
        >
          {changes.status !== "ready" ? (
            <ReadNote read={changes} />
          ) : files.length === 0 ? (
            <ListNote last text={t("No uncommitted changes.")} tone={colors.textSecondary} />
          ) : (
            files.map((file, index) => {
              const row = changedFileRow(file, changes.value.truncated);
              return (
                <ListRow
                  detail={tShared(row.detail)}
                  key={file.path}
                  label={file.path}
                  last={index === files.length - 1}
                  onPress={row.opens ? () => setOpen(file.path) : undefined}
                  testID={`mobile-pane-review-file-${index}`}
                  value={row.value}
                  valueMarks={diffstatMarks(file.additions, file.deletions, colors)}
                />
              );
            })
          )}
        </ListSection>
        <ListSection title={t("History")}>
          {history === undefined ? (
            <ListRow label={t("Reading history")} />
          ) : history.status !== "ready" ? (
            <ReadNote read={history} />
          ) : history.value.commits.length === 0 ? (
            <ListNote last text={t("No commits on this branch yet.")} tone={colors.textSecondary} />
          ) : (
            history.value.commits
              .slice(0, 20)
              .map((commit, index, shown) => (
                <ListRow
                  detail={`${commit.oid.slice(0, 7)} · ${formatScreenshotSafeLabel(commit.author, 40)} · ${commit.authoredAt.slice(0, 10)}`}
                  key={commit.oid}
                  label={formatScreenshotSafeLabel(commit.subject)}
                  last={index === shown.length - 1}
                />
              ))
          )}
        </ListSection>
      </View>
    </ScrollView>
  );
}

function ContextPane(props: {
  readonly transport: MobileRemoteTransport;
  readonly mode: MobileInboxMode;
  readonly threadId: string;
}) {
  const { colors } = useTheme();
  const key = `${props.transport.hostId}:${props.mode}:${props.threadId}`;
  const meter = usePaneRead(
    () => loadMobileContextMeter(props.transport, { mode: props.mode, threadId: props.threadId }),
    `meter:${key}`,
  );
  const usage = usePaneRead(
    () => loadMobileThreadTurnMetrics(props.transport, props.threadId),
    `usage:${key}`,
  );
  const meterStyles = useMemo(
    () =>
      StyleSheet.create({
        block: { paddingHorizontal: space.md, paddingVertical: space.md, gap: space.xs },
        label: {
          color: colors.textPrimary,
          fontSize: typography.rowLabel.fontSize,
          fontWeight: typography.rowLabel.fontWeight,
          fontVariant: ["tabular-nums"],
        },
        track: {
          height: 6,
          borderRadius: radii.pill,
          backgroundColor: colors.control,
          overflow: "hidden",
        },
        fill: { height: 6, borderRadius: radii.pill, backgroundColor: colors.accent },
        note: { color: colors.textTertiary, fontSize: typography.meta.fontSize },
      }),
    [colors],
  );
  if (meter === undefined) return <Loading />;
  const shown = meter.status === "ready" ? contextMeterPresentation(meter.value) : undefined;
  const stats =
    usage?.status === "ready" && usage.value !== undefined
      ? threadStats(threadStatsInputOf(usage.value))
      : [];
  return (
    <View testID="mobile-pane-context">
      <ListSection title={t("Context")}>
        {shown === undefined ? (
          <ReadNote read={meter} />
        ) : (
          <View style={meterStyles.block} testID="mobile-pane-context-meter">
            <Text style={meterStyles.label}>{shown.label}</Text>
            {shown.fraction === undefined ? null : (
              <View
                accessibilityLabel={t`Context ${shown.label}`}
                accessibilityRole="progressbar"
                style={meterStyles.track}
              >
                <View style={[meterStyles.fill, { width: `${shown.fraction * 100}%` }]} />
              </View>
            )}
            {shown.note === undefined ? null : (
              <Text style={meterStyles.note}>{tShared(shown.note)}</Text>
            )}
          </View>
        )}
      </ListSection>
      <ListSection title={t("Usage")}>
        {usage === undefined ? (
          <ListRow label={t("Reading usage")} />
        ) : usage.status !== "ready" ? (
          <ReadNote read={usage} />
        ) : stats.length === 0 ? (
          <ListNote
            last
            text={t("The provider reported no usage for this thread.")}
            tone={colors.textSecondary}
          />
        ) : (
          stats.map((stat, index) => (
            <ListRow
              accessibilityLabel={tShared(stat.label)}
              key={stat.key}
              label={STAT_NAMES[stat.key]}
              last={index === stats.length - 1}
              value={tShared(stat.text)}
            />
          ))
        )}
      </ListSection>
    </View>
  );
}

const SUBAGENTS = t("Agents");

/**
 * How the thread's own session is doing, then its subagents: one row that opens
 * the sheet listing each of them, in every mode.
 */
function AgentsPane(props: {
  readonly transport: MobileRemoteTransport;
  readonly mode: MobileInboxMode;
  readonly threadId: string;
  readonly agents: ThreadPanesContentProps["agents"];
  readonly onOpenAgents: () => void;
  readonly watchingOnly: boolean;
}) {
  const { colors } = useTheme();
  const { subagents, liveTasks, refused, unanswered } = props.agents;
  const counts = [
    subagentsPillLabel(subagents),
    liveTasks.length === 0 ? undefined : MOBILE_COPY.subagentsLiveTasks(liveTasks.length),
  ]
    .filter((part): part is string => part !== undefined)
    .join(" · ");
  return (
    <View testID="mobile-pane-agents">
      <AgentCoordinationSection
        threadId={props.threadId}
        transport={props.transport}
        watchingOnly={props.watchingOnly}
      />
      {counts.length > 0 ? (
        <ListSection title={SUBAGENTS}>
          <ListRow
            accessibilityLabel={`${MOBILE_COPY.subagentsTitle}: ${counts}`}
            accessory="chevron"
            icon="people-outline"
            label={counts}
            last
            onPress={props.onOpenAgents}
            testID="mobile-pane-agents-open"
          />
        </ListSection>
      ) : refused && props.mode === THREAD_ROUTE.checkout ? (
        <CodeAgentCounts threadId={props.threadId} transport={props.transport} />
      ) : unanswered === "reading" ? (
        <Loading />
      ) : (
        <ListSection title={SUBAGENTS}>
          {unanswered === "failed" ? (
            <ReadNote read={{ status: "unavailable", message: MOBILE_COPY.subagentsUnread }} />
          ) : (
            <ListNote
              last
              text={refused ? MOBILE_COPY.subagentsOnComputer : MOBILE_COPY.subagentsEmpty}
              tone={colors.textSecondary}
            />
          )}
        </ListSection>
      )}
    </View>
  );
}

/** A device that may not read the subagents still gets the board's counts. */
function CodeAgentCounts(props: {
  readonly transport: MobileRemoteTransport;
  readonly threadId: string;
}) {
  const { colors } = useTheme();
  const card = usePaneRead(
    () => loadMobileCodeBoardCard(props.transport, props.threadId),
    `agents:${props.transport.hostId}:${props.threadId}`,
  );
  if (card === undefined) return <Loading />;
  const agents = card.status === "ready" ? card.value?.childAgents : undefined;
  if (agents === undefined) {
    return (
      <ListSection title={SUBAGENTS}>
        <ListNote last text={MOBILE_COPY.subagentsOnComputer} tone={colors.textSecondary} />
      </ListSection>
    );
  }
  return (
    <ListSection footer={MOBILE_COPY.subagentsOnComputer} title={SUBAGENTS}>
      <ListRow label={t("Working")} value={String(agents.active)} />
      <ListRow label={t("To review")} value={String(agents.unacknowledgedResults)} />
      <ListRow label={t("Finished")} value={String(agents.completed)} />
      <ListRow
        label={t("Failed")}
        last={agents.latestSummary === undefined}
        value={String(agents.failed)}
        {...(agents.failed > 0 ? { valueTone: colors.danger } : {})}
      />
      {agents.latestSummary === undefined ? null : (
        <ListNote last text={formatScreenshotSafeLabel(agents.latestSummary, 400)} />
      )}
    </ListSection>
  );
}

function parentDirectoryOf(directory: string): string | undefined {
  const parts = directory.split("/").filter((part) => part.length > 0);
  if (parts.length <= 1) return undefined;
  return parts.slice(0, -1).join("/");
}

function FilesPane(props: {
  readonly paths: ThreadPanePaths | undefined;
  readonly transport: MobileRemoteTransport;
  readonly mode: MobileInboxMode;
  readonly threadId: string;
  readonly folderProjectId: string | undefined;
  readonly checkoutScope: PaneScope | undefined;
}) {
  const { colors } = useTheme();
  const [directory, visit] = useState<string | undefined>(() => props.paths?.directory());
  const setDirectory = (path: string | undefined) => {
    props.paths?.visitDirectory(path);
    visit(path);
  };
  const [openingPath, setOpeningPath] = useState<string | undefined>();
  const [previewError, setPreviewError] = useState<string | undefined>();
  const [imageModal, setImageModal] = useState<ImagePreviewModalState | undefined>();

  const scope =
    props.mode === THREAD_ROUTE.checkout
      ? props.checkoutScope === undefined
        ? undefined
        : ({
            mode: THREAD_ROUTE.checkout,
            threadId: props.checkoutScope.threadId,
            checkoutId: props.checkoutScope.checkoutId,
          } as const)
      : props.mode === THREAD_ROUTE.folder && props.folderProjectId !== undefined
        ? ({
            mode: THREAD_ROUTE.folder,
            threadId: props.threadId,
            projectId: props.folderProjectId,
          } as const)
        : undefined;

  const key =
    scope === undefined
      ? "none"
      : `${props.transport.hostId}:${scope.mode}:${scope.threadId}:${directory ?? ""}`;
  const listing = usePaneRead(
    async (): Promise<
      MobilePaneRead<{
        readonly files: ReadonlyArray<MobileMentionFileCandidate>;
        readonly truncated: boolean;
      }>
    > => {
      if (scope === undefined) {
        return { status: "unavailable", message: t("Files are not ready yet.") };
      }
      const read = await listMobileThreadDirectory({
        transport: props.transport,
        scope,
        directory,
      });
      if (read.status !== "ready") return read;
      return { status: "ready", value: { files: read.files, truncated: read.truncated } };
    },
    key,
  );

  if (scope === undefined || listing === undefined) return <Loading />;

  const openFile = async (entry: MobileMentionFileCandidate) => {
    if (entry.kind === "directory") {
      setPreviewError(undefined);
      setDirectory(entry.path);
      return;
    }
    if (openingPath !== undefined) return;
    setOpeningPath(entry.path);
    setPreviewError(undefined);
    let read: MobileFilePreviewRead;
    if (scope.mode === THREAD_ROUTE.checkout) {
      read = await loadMobileCodeFilePreview({
        transport: props.transport,
        threadId: scope.threadId,
        checkoutId: scope.checkoutId,
        path: entry.path,
      });
    } else if (entry.preview !== undefined) {
      read = await loadMobileWorkFilePreview({
        transport: props.transport,
        projectId: scope.projectId,
        path: entry.path,
        preview: entry.preview,
      });
    } else {
      read = { status: "unavailable", message: MOBILE_COPY.filePreviewUnavailable };
    }
    setOpeningPath(undefined);
    await handleFilePreviewRead(read, {
      onImage: setImageModal,
      onError: setPreviewError,
    });
  };

  return (
    <View testID="mobile-pane-files">
      <ListSection
        footer={
          listing.status === "ready" && listing.value.truncated
            ? MOBILE_COPY.filesPaneTruncated
            : undefined
        }
        title={
          directory === undefined
            ? MOBILE_COPY.filesPaneTitle
            : formatScreenshotSafeLabel(directory)
        }
      >
        {directory === undefined ? null : (
          <ListRow
            accessory="none"
            icon="chevron-back"
            label={MOBILE_COPY.filesPaneParent}
            last={listing.status === "ready" && listing.value.files.length === 0}
            onPress={() => {
              setPreviewError(undefined);
              setDirectory(parentDirectoryOf(directory));
            }}
            testID="mobile-pane-files-up"
          />
        )}
        {previewError === undefined ? null : (
          <ListNote text={tShared(previewError)} tone={colors.danger} />
        )}
        {listing.status !== "ready" ? (
          <ReadNote read={listing} />
        ) : listing.value.files.length === 0 ? (
          <ListNote last text={MOBILE_COPY.filesPaneEmpty} tone={colors.textSecondary} />
        ) : (
          listing.value.files.map((entry, index) => {
            const label = formatScreenshotSafeLabel(
              entry.path
                .split("/")
                .filter((part) => part.length > 0)
                .at(-1) ?? entry.path,
            );
            const busy = openingPath === entry.path;
            return (
              <ListRow
                detail={busy ? MOBILE_COPY.filePreviewLoading : undefined}
                icon={
                  entry.kind === "directory"
                    ? "folder-outline"
                    : isPreviewImage(entry.path)
                      ? "image-outline"
                      : "document-text-outline"
                }
                key={entry.path}
                label={label}
                last={index === listing.value.files.length - 1}
                onPress={busy ? undefined : () => void openFile(entry)}
                testID={`mobile-pane-files-entry-${index}`}
              />
            );
          })
        )}
      </ListSection>
      <ImagePreviewModal
        onClose={() => setImageModal(undefined)}
        onOpenNativeViewer={
          imageModal === undefined
            ? undefined
            : () => void openCachedNativePreview(imageModal, setPreviewError)
        }
        title={imageModal?.title ?? ""}
        uri={imageModal?.uri}
        visible={imageModal !== undefined}
      />
    </View>
  );
}
