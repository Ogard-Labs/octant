import { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { LegendList } from "@legendapp/list/react-native";
import {
  listMobileThreadDirectory,
  loadMobileCodeBoardCard,
  loadMobileCodeEnvironment,
  loadMobileCodeFilePreview,
  loadMobileContextMeter,
  loadMobileGitHistory,
  loadMobileLocalServers,
  loadMobileThreadTurnMetrics,
  loadMobileWorkFilePreview,
  loadMobileWorkingTreeReview,
  type MobileDiffFile,
  type MobileFilePreviewRead,
  type MobileInboxMode,
  type MobileMentionFileCandidate,
  type MobilePaneRead,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import type { CodeThread } from "@octant/contracts";
import type { RemoteThreadSurfaceKind } from "@octant/client-runtime";
import { MOBILE_COPY } from "../copy";
import type { MobileThreadSurfaceOption } from "../surfaces/threadSurfacePresentation";
import {
  bytesFromImageDataUrl,
  imageDataUriFromBytes,
  isPreviewImage,
  writeFilePreviewCache,
} from "../surfaces/filePreviewCache";
import { threadStats, threadStatsInputOf } from "@octant/domain";
import { radii, space, typography, useTheme, withAlpha } from "../../design-system";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { BottomSheet } from "../ui/BottomSheet";
import type { MobileIconName } from "../ui/IconButton";
import { ImagePreviewModal } from "../ui/ImagePreviewModal";
import { ListNote, ListRow, ListSection } from "../ui/NativeChrome";
import { presentNativeFilePreview } from "../ui/octantNativeUi";
import { SegmentedControl } from "../ui/SegmentedControl";
import { diffSides, grammarForPath, type CodeToken } from "../ui/codeHighlight";
import { HighlightedCode } from "../ui/HighlightedCode";
import { useCodeHighlight } from "../ui/useCodeHighlight";
import {
  contextMeterPresentation,
  diffstatText,
  folderName,
  listMobileThreadPanes,
  localServerRow,
  numberedDiffLines,
  type NumberedDiffLine,
  subagentSummary,
  workingTreeTotals,
  type MobileThreadPaneId,
} from "./threadPanesPresentation";

export interface ThreadPanesContentProps {
  /** Whether the panes are currently visible (sheet open or inspector column shown). */
  readonly visible: boolean;
  /** The pane it opens on; the last one shown otherwise. */
  readonly initialPane?: MobileThreadPaneId | undefined;
  /** Optional controlled pane selection, preserved across sheet/inspector transitions. */
  readonly activePane?: MobileThreadPaneId | undefined;
  readonly onSelectPane?: ((pane: MobileThreadPaneId) => void) | undefined;
  readonly transport: MobileRemoteTransport;
  readonly mode: MobileInboxMode;
  readonly threadId: string;
  /** The Project id for Work threads, used to list the bound folder in Files. */
  readonly workProjectId?: string | undefined;
  /** The Code thread once loaded; Environment, Review, and Files need its Project and checkout. */
  readonly codeThread: CodeThread | undefined;
  /** Full-screen views besides the conversation the host would fill (Browser today). */
  readonly views: ReadonlyArray<MobileThreadSurfaceOption>;
  readonly onOpenView: (view: RemoteThreadSurfaceKind) => void;
  /**
   * The device's own tools this thread offers, which the host takes only
   * from a device its own person paired: the Project terminal and Private
   * page in Work and Code, Import HTML in Chat. Empty for any other session.
   */
  readonly tools: ReadonlyArray<ThreadTool>;
  readonly onOpenTool: (tool: ThreadTool) => void;
}

export interface ThreadPanesSheetProps extends ThreadPanesContentProps {
  readonly onClose: () => void;
}

export type ThreadTool = "terminal" | "page" | "import-html";

const VIEW_ICONS: Readonly<Partial<Record<RemoteThreadSurfaceKind, "globe-outline">>> = {
  browser: "globe-outline",
};

const TOOL_ROWS: Readonly<
  Record<ThreadTool, { readonly label: string; readonly icon: MobileIconName }>
> = {
  terminal: { label: MOBILE_COPY.projectTerminalTitle, icon: "terminal-outline" },
  page: { label: MOBILE_COPY.projectPageTitle, icon: "globe-outline" },
  "import-html": { label: MOBILE_COPY.canvasImportHtml, icon: "code-slash-outline" },
};

/**
 * Shared thread panes body rendered either inside `ThreadPanesSheet` (compact
 * width) or directly inside a wide-screen inspector column.
 */
export function ThreadPanesContent(props: ThreadPanesContentProps) {
  const panes = useMemo(() => listMobileThreadPanes(props.mode), [props.mode]);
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
    if (visible && initialPane !== undefined) {
      setUncontrolledPane(initialPane);
      props.onSelectPane?.(initialPane);
    }
  }, [initialPane, visible]);
  const active = panes.some((entry) => entry.id === pane) ? pane : (panes[0]?.id ?? "context");
  const scope =
    props.codeThread === undefined
      ? undefined
      : {
          threadId: props.threadId,
          projectId: String(props.codeThread.projectId),
          checkoutId: String(props.codeThread.checkoutId),
        };

  return (
    <View style={styles.fill}>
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
      {props.tools.length === 0 ? null : (
        <View style={styles.views}>
          <ListSection
            title={props.mode === "chat" ? MOBILE_COPY.canvasSection : MOBILE_COPY.projectTools}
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
        <ReviewPane scope={scope} transport={props.transport} />
      ) : props.visible ? (
        <ScrollView contentContainerStyle={styles.content} style={styles.scroll}>
          {active === "environment" ? (
            scope === undefined ? (
              <Loading />
            ) : (
              <EnvironmentPane
                onOpenAgents={() => setPane("agents")}
                onOpenReview={() => setPane("review")}
                scope={scope}
                transport={props.transport}
              />
            )
          ) : active === "review" ? (
            <Loading />
          ) : active === "files" ? (
            <FilesPane
              codeScope={scope}
              mode={props.mode}
              threadId={props.threadId}
              transport={props.transport}
              workProjectId={props.workProjectId}
            />
          ) : active === "context" ? (
            <ContextPane mode={props.mode} threadId={props.threadId} transport={props.transport} />
          ) : (
            <AgentsPane mode={props.mode} threadId={props.threadId} transport={props.transport} />
          )}
        </ScrollView>
      ) : null}
    </View>
  );
}

/**
 * The desktop thread's side panes at phone scale, read-only: one sheet, one
 * segmented control to move between them. Every row comes from a read the
 * host forwards to a paired device; acting on what a pane shows stays on the
 * Mac, so nothing here commits, stops, or steers. The tool rows above them
 * open the device's own tools in sheets of their own.
 */
export function ThreadPanesSheet(props: ThreadPanesSheetProps) {
  const panes = useMemo(() => listMobileThreadPanes(props.mode), [props.mode]);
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
        props.views.length > 0 || props.tools.length > 0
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
  environment: "Environment",
  review: "Review",
  files: MOBILE_COPY.filesPaneTitle,
  context: "Context & usage",
  agents: "Agents",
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
      text={props.read.message}
      tone={props.read.status === "refused" ? colors.textSecondary : colors.danger}
    />
  );
}

function EnvironmentPane(props: {
  readonly transport: MobileRemoteTransport;
  readonly scope: PaneScope;
  readonly onOpenReview: () => void;
  readonly onOpenAgents: () => void;
}) {
  const { colors } = useTheme();
  const key = `${props.transport.hostId}:${props.scope.threadId}`;
  const environment = usePaneRead(
    () => loadMobileCodeEnvironment(props.transport, props.scope),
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
                  : `Detached HEAD ${observation.branch.oid.slice(0, 12)}`
              } · ${folderName(observation.worktreeRoot)}`}
              icon="git-branch-outline"
              label={formatScreenshotSafeLabel(observation.projectName)}
            />
            <ListRow
              accessibilityLabel={
                observation.changes === "clean" ? "No uncommitted changes" : "View changes"
              }
              icon="document-text-outline"
              label={
                observation.changes === "clean" ? "No uncommitted changes" : "Uncommitted changes"
              }
              last
              testID="mobile-pane-environment-changes"
              {...(observation.changes === "clean"
                ? {}
                : {
                    onPress: props.onOpenReview,
                    ...(observation.insertions === undefined || observation.deletions === undefined
                      ? {}
                      : { value: diffstatText(observation.insertions, observation.deletions) }),
                  })}
            />
          </>
        )}
      </ListSection>

      <ListSection title="Running">
        {servers === undefined ? (
          <ListRow icon="server-outline" label="Local servers" value="Reading" />
        ) : servers.status !== "ready" ? (
          <>
            <ListRow icon="server-outline" label="Local servers" />
            <ReadNote read={servers} />
          </>
        ) : servers.value.currentCheckout.length === 0 ? (
          <ListRow
            icon="server-outline"
            label="Local servers"
            value={
              servers.value.other.length === 0 ? "None" : `${servers.value.other.length} other`
            }
          />
        ) : (
          servers.value.currentCheckout.map((listener) => {
            const row = localServerRow(listener);
            return (
              <ListRow
                detail={row.detail}
                icon="server-outline"
                key={String(listener.listenerId)}
                label={row.label}
              />
            );
          })
        )}
        <ListRow
          icon="people-outline"
          label="Subagents"
          last
          onPress={props.onOpenAgents}
          detail={
            agents === undefined
              ? card === undefined
                ? "Reading"
                : "Unknown"
              : subagentSummary(agents)
          }
        />
      </ListSection>

      <ListSection title="Delivery">
        <ListRow
          icon="git-pull-request-outline"
          label="Pull request"
          last
          {...(linked === undefined
            ? { value: card === undefined ? "Reading" : "Unknown" }
            : linked.kind === "none"
              ? { value: "None" }
              : {
                  value: `#${linked.number} · ${linked.state}`,
                  detail: `${linked.headBranch} → ${linked.baseBranch}`,
                })}
        />
      </ListSection>
      {card?.status === "ready" ? null : card === undefined ? null : (
        <ListSection>
          <ReadNote read={card} />
        </ListSection>
      )}
    </View>
  );
}

function ReviewPane(props: {
  readonly transport: MobileRemoteTransport;
  readonly scope: PaneScope;
}) {
  const { colors } = useTheme();
  const key = `${props.transport.hostId}:${props.scope.threadId}:${props.scope.checkoutId}`;
  const changes = usePaneRead(
    () => loadMobileWorkingTreeReview(props.transport, props.scope),
    `changes:${key}`,
  );
  const history = usePaneRead(
    () => loadMobileGitHistory(props.transport, props.scope),
    `history:${key}`,
  );
  const [open, setOpen] = useState<string | undefined>();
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
  if (changes === undefined) {
    return (
      <ScrollView contentContainerStyle={styles.content} style={styles.scroll}>
        <Loading />
      </ScrollView>
    );
  }
  const files = changes.status === "ready" ? changes.value.files : [];
  const opened = files.find((file) => file.path === open);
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
    return (
      <View style={styles.fill} testID="mobile-pane-review-file">
        <ListSection>
          <ListRow
            accessibilityLabel="Back to all changes"
            icon="chevron-back"
            label="All changes"
            onPress={() => {
              setOpen(undefined);
              setPreviewError(undefined);
            }}
            testID="mobile-pane-review-back"
            accessory="none"
          />
          <ListRow
            accessibilityLabel={MOBILE_COPY.filePreviewOpen}
            icon="open-outline"
            label={previewBusy ? MOBILE_COPY.filePreviewLoading : MOBILE_COPY.filePreviewOpen}
            last={previewError === undefined}
            onPress={previewBusy ? undefined : () => void previewCodeFile(opened.path)}
            testID="mobile-pane-review-preview"
          />
          {previewError === undefined ? null : (
            <ListNote last text={previewError} tone={colors.danger} />
          )}
        </ListSection>
        <UnifiedDiff
          file={opened}
          truncated={changes.status === "ready" && changes.value.truncated}
        />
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
  const totals = workingTreeTotals(files);
  return (
    <ScrollView contentContainerStyle={styles.content} style={styles.scroll}>
      <View testID="mobile-pane-review">
        <ListSection
          footer={
            changes.status === "ready" && changes.value.truncated
              ? "The diff was cut at the phone's limit; later files may be missing."
              : undefined
          }
          title={
            files.length === 0
              ? "Uncommitted changes"
              : `Uncommitted changes · ${diffstatText(totals.additions, totals.deletions)}`
          }
        >
          {changes.status !== "ready" ? (
            <ReadNote read={changes} />
          ) : files.length === 0 ? (
            <ListNote last text="No uncommitted changes." tone={colors.textSecondary} />
          ) : (
            files.map((file, index) => (
              <ListRow
                detail={
                  file.binary
                    ? "Binary file"
                    : file.withoutDiff === true
                      ? "New file"
                      : file.lines.length === 0
                        ? changes.value.truncated
                          ? "Cut at phone's limit"
                          : "No patch lines"
                        : undefined
                }
                key={file.path}
                label={file.path}
                last={index === files.length - 1}
                onPress={
                  file.binary || file.withoutDiff === true ? undefined : () => setOpen(file.path)
                }
                testID={`mobile-pane-review-file-${index}`}
                value={
                  file.binary || file.withoutDiff === true
                    ? undefined
                    : diffstatText(file.additions, file.deletions)
                }
              />
            ))
          )}
        </ListSection>
        <ListSection title="History">
          {history === undefined ? (
            <ListRow label="Reading history" />
          ) : history.status !== "ready" ? (
            <ReadNote read={history} />
          ) : history.value.commits.length === 0 ? (
            <ListNote last text="No commits on this branch yet." tone={colors.textSecondary} />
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

/**
 * One file's unified diff in mono, added and removed lines in the diff inks.
 * A virtualized list so a large change stays smooth; long lines wrap rather
 * than scroll sideways, and each row carries its old and new line numbers.
 */
function UnifiedDiff(props: { readonly file: MobileDiffFile; readonly truncated?: boolean }) {
  const { colors } = useTheme();
  // Line heights and the gutter follow the system text size, as the digits do,
  // so a number never wraps and a line never clips at the largest size.
  const { fontScale } = useWindowDimensions();
  const lines = useMemo(() => numberedDiffLines(props.file.lines), [props.file.lines]);
  const sides = useMemo(() => diffSides(lines), [lines]);
  const grammar = grammarForPath(props.file.path);
  const oldColours = useCodeHighlight(sides.oldCode, grammar);
  const newColours = useCodeHighlight(sides.newCode, grammar);
  const digits = String(
    lines.reduce((most, line) => Math.max(most, line.oldNumber ?? 0, line.newNumber ?? 0), 0),
  ).length;
  const diffStyles = useMemo(
    () =>
      StyleSheet.create({
        frame: {
          flex: 1,
          marginHorizontal: space.md,
          borderRadius: radii.md,
          overflow: "hidden",
          backgroundColor: colors.surfaceElevatedSolid,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.hairline,
        },
        path: {
          color: colors.textSecondary,
          fontSize: typography.meta.fontSize,
          fontFamily: typography.mono.fontFamily,
          paddingHorizontal: space.sm,
          paddingVertical: space.xs,
        },
        row: { flexDirection: "row" },
        gutter: {
          // Two columns of mono digits about 0.62 of the font size wide, with their padding.
          width: Math.ceil(2 * (digits * 11 * 0.62 * fontScale + space.xs) + space.xs),
          flexDirection: "row",
          paddingLeft: space.xs,
        },
        number: {
          flex: 1,
          textAlign: "right",
          fontFamily: typography.mono.fontFamily,
          fontSize: 11,
          lineHeight: Math.ceil(18 * fontScale),
          paddingRight: space.xs,
          color: colors.textTertiary,
        },
        line: {
          flex: 1,
          fontFamily: typography.mono.fontFamily,
          fontSize: 12,
          lineHeight: Math.ceil(18 * fontScale),
          paddingRight: space.sm,
          color: colors.textPrimary,
        },
        added: { backgroundColor: withAlpha(colors.success, 0.14) },
        addedText: { color: colors.success },
        removed: { backgroundColor: withAlpha(colors.danger, 0.14) },
        removedText: { color: colors.danger },
        hunk: { backgroundColor: colors.control },
        hunkText: { color: colors.textTertiary },
      }),
    [colors, digits, fontScale],
  );
  return (
    <View style={diffStyles.frame} testID="mobile-pane-review-diff">
      <LegendList
        // Rows hold no state, so recycling them while scrolling is safe.
        recycleItems
        // Web hands this style to the DOM as written, so no shorthand padding.
        contentContainerStyle={{ paddingBottom: space.sm }}
        data={lines}
        estimatedItemSize={Math.ceil(18 * fontScale)}
        // The colours arrive after the first draw; rows on screen draw again then.
        extraData={[oldColours, newColours]}
        keyExtractor={(_line, index) => String(index)}
        ListHeaderComponent={
          <Text style={diffStyles.path}>
            {props.file.path} {diffstatText(props.file.additions, props.file.deletions)}
          </Text>
        }
        ListEmptyComponent={
          <Text style={diffStyles.path} testID="mobile-pane-review-diff-empty">
            {props.truncated === true
              ? "The diff was cut at the phone's limit; this file's patch is not available."
              : "No patch lines available for this file."}
          </Text>
        }
        ListFooterComponent={
          props.truncated === true && lines.length > 0 ? (
            <Text style={diffStyles.path} testID="mobile-pane-review-diff-truncated">
              The diff was cut at the phone's limit; later lines or files may be missing.
            </Text>
          ) : undefined
        }
        renderItem={({ item, index }) => {
          const at = sides.rowLines[index];
          const runs =
            at === null || at === undefined
              ? undefined
              : (at.side === "old" ? oldColours : newColours)?.[at.line];
          return <DiffRow line={item} runs={runs} styles={diffStyles} />;
        }}
      />
    </View>
  );
}

interface DiffRowStyles {
  readonly row: object;
  readonly gutter: object;
  readonly number: object;
  readonly line: object;
  readonly added: object;
  readonly addedText: object;
  readonly removed: object;
  readonly removedText: object;
  readonly hunk: object;
  readonly hunkText: object;
}

const DIFF_KIND_WORDS = {
  added: "Added line",
  removed: "Removed line",
  context: "Line",
  hunk: "Section",
  meta: "Note",
} as const;

/**
 * What a screen reader says for a line: its kind in words, then its number and
 * text, without the diff's own + or - mark, which the kind already says.
 */
function diffRowLabel(line: NumberedDiffLine): string {
  const number = line.newNumber ?? line.oldNumber;
  const head = DIFF_KIND_WORDS[line.kind];
  const text = line.kind === "hunk" || line.kind === "meta" ? line.text : line.text.slice(1);
  return number === undefined ? `${head}: ${text}` : `${head} ${number}: ${text}`;
}

function DiffRow(props: {
  readonly line: NumberedDiffLine;
  /** The line's syntax colours, without its mark; absent while plain. */
  readonly runs: ReadonlyArray<CodeToken> | undefined;
  readonly styles: DiffRowStyles;
}) {
  const { line, runs, styles: diff } = props;
  const fill =
    line.kind === "added"
      ? diff.added
      : line.kind === "removed"
        ? diff.removed
        : line.kind === "hunk"
          ? diff.hunk
          : null;
  const ink =
    line.kind === "added"
      ? diff.addedText
      : line.kind === "removed"
        ? diff.removedText
        : line.kind === "hunk" || line.kind === "meta"
          ? diff.hunkText
          : null;
  return (
    <View accessibilityLabel={diffRowLabel(line)} accessible style={[diff.row, fill]}>
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={diff.gutter}
      >
        <Text numberOfLines={1} style={diff.number}>
          {line.oldNumber ?? ""}
        </Text>
        <Text numberOfLines={1} style={diff.number}>
          {line.newNumber ?? ""}
        </Text>
      </View>
      {runs === undefined || line.kind === "hunk" || line.kind === "meta" ? (
        <Text style={[diff.line, ink]}>{line.text}</Text>
      ) : (
        // The mark keeps the diff ink; the code takes its syntax colours, and
        // the row's fill still says added or removed.
        <Text style={diff.line}>
          <Text style={ink}>{line.text.slice(0, 1)}</Text>
          <HighlightedCode code={line.text.slice(1)} lines={[runs]} style={null} />
        </Text>
      )}
    </View>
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
      <ListSection title="Context">
        {shown === undefined ? (
          <ReadNote read={meter} />
        ) : (
          <View style={meterStyles.block} testID="mobile-pane-context-meter">
            <Text style={meterStyles.label}>{shown.label}</Text>
            {shown.fraction === undefined ? null : (
              <View
                accessibilityLabel={`Context ${shown.label}`}
                accessibilityRole="progressbar"
                style={meterStyles.track}
              >
                <View style={[meterStyles.fill, { width: `${shown.fraction * 100}%` }]} />
              </View>
            )}
            <Text style={meterStyles.note}>{shown.note}</Text>
          </View>
        )}
      </ListSection>
      <ListSection title="Usage">
        {usage === undefined ? (
          <ListRow label="Reading usage" />
        ) : usage.status !== "ready" ? (
          <ReadNote read={usage} />
        ) : stats.length === 0 ? (
          <ListNote
            last
            text="The provider reported no usage for this thread."
            tone={colors.textSecondary}
          />
        ) : (
          stats.map((stat, index) => (
            <ListRow
              accessibilityLabel={stat.label}
              key={stat.key}
              label={STAT_NAMES[stat.key]}
              last={index === stats.length - 1}
              value={stat.text}
            />
          ))
        )}
      </ListSection>
    </View>
  );
}

const STAT_NAMES: Readonly<Record<ReturnType<typeof threadStats>[number]["key"], string>> = {
  turns: "Turns",
  input: "Input",
  output: "Output",
  reasoning: "Thinking",
  cache: "Cache hit",
  speed: "Speed",
  "first-token": "First token",
  cost: "Cost",
};

function AgentsPane(props: {
  readonly transport: MobileRemoteTransport;
  readonly mode: MobileInboxMode;
  readonly threadId: string;
}) {
  const { colors } = useTheme();
  if (props.mode !== "code") {
    return (
      <View testID="mobile-pane-agents">
        <ListSection footer="Reading and steering a subagent stays on the Mac.">
          <ListNote
            last
            text="This host lists a thread's subagents only at a window on the Mac."
            tone={colors.textSecondary}
          />
        </ListSection>
      </View>
    );
  }
  return <CodeAgentsPane threadId={props.threadId} transport={props.transport} />;
}

function CodeAgentsPane(props: {
  readonly transport: MobileRemoteTransport;
  readonly threadId: string;
}) {
  const { colors } = useTheme();
  const card = usePaneRead(
    () => loadMobileCodeBoardCard(props.transport, props.threadId),
    `agents:${props.transport.hostId}:${props.threadId}`,
  );
  if (card === undefined) return <Loading />;
  if (card.status !== "ready") {
    return (
      <ListSection>
        <ReadNote read={card} />
      </ListSection>
    );
  }
  const agents = card.value?.childAgents;
  return (
    <View testID="mobile-pane-agents">
      <ListSection footer="Reading and steering a subagent stays on the Mac." title="Subagents">
        {agents === undefined ? (
          <ListNote
            last
            text="This thread is not on the host's board."
            tone={colors.textSecondary}
          />
        ) : (
          <>
            <ListRow label="Working" value={String(agents.active)} />
            <ListRow label="To review" value={String(agents.unacknowledgedResults)} />
            <ListRow label="Done" value={String(agents.completed)} />
            <ListRow
              label="Failed"
              last={agents.latestSummary === undefined}
              value={String(agents.failed)}
              {...(agents.failed > 0 ? { valueTone: colors.danger } : {})}
            />
            {agents.latestSummary === undefined ? null : (
              <ListNote last text={formatScreenshotSafeLabel(agents.latestSummary, 400)} />
            )}
          </>
        )}
      </ListSection>
    </View>
  );
}

interface ImagePreviewModalState {
  readonly title: string;
  readonly uri: string;
  readonly mediaType: string;
  readonly bytes: Uint8Array;
}

async function openCachedNativePreview(
  input: {
    readonly title: string;
    readonly mediaType: string;
    readonly bytes: Uint8Array;
  },
  onError: (message: string) => void,
): Promise<void> {
  const cached = writeFilePreviewCache({ fileName: input.title, bytes: input.bytes });
  const outcome = await presentNativeFilePreview({
    fileUri: cached.uri,
    title: input.title,
    mimeType: input.mediaType,
  });
  if (Platform.OS === "ios") cached.cleanup();
  if (outcome === "unsupported") onError(MOBILE_COPY.filePreviewUnsupported);
  else if (outcome !== "presented") onError(MOBILE_COPY.filePreviewUnavailable);
}

async function handleFilePreviewRead(
  read: MobileFilePreviewRead,
  callbacks: {
    readonly onImage: (image: ImagePreviewModalState) => void;
    readonly onError: (message: string) => void;
  },
): Promise<void> {
  if (read.status === "refused" || read.status === "unavailable") {
    callbacks.onError(read.message);
    return;
  }
  if (read.status === "ready-image-data-url") {
    const bytes = bytesFromImageDataUrl(read.dataUrl);
    callbacks.onImage({
      title: read.fileName,
      uri: read.dataUrl,
      mediaType: read.mediaType,
      bytes: bytes ?? new Uint8Array(),
    });
    return;
  }
  if (isPreviewImage(read.fileName, read.mediaType)) {
    callbacks.onImage({
      title: read.fileName,
      uri: imageDataUriFromBytes(read.bytes, read.mediaType),
      mediaType: read.mediaType,
      bytes: read.bytes,
    });
    return;
  }
  await openCachedNativePreview(
    { title: read.fileName, mediaType: read.mediaType, bytes: read.bytes },
    callbacks.onError,
  );
}

function parentDirectoryOf(directory: string): string | undefined {
  const parts = directory.split("/").filter((part) => part.length > 0);
  if (parts.length <= 1) return undefined;
  return parts.slice(0, -1).join("/");
}

function FilesPane(props: {
  readonly transport: MobileRemoteTransport;
  readonly mode: MobileInboxMode;
  readonly threadId: string;
  readonly workProjectId: string | undefined;
  readonly codeScope: PaneScope | undefined;
}) {
  const { colors } = useTheme();
  const [directory, setDirectory] = useState<string | undefined>();
  const [openingPath, setOpeningPath] = useState<string | undefined>();
  const [previewError, setPreviewError] = useState<string | undefined>();
  const [imageModal, setImageModal] = useState<ImagePreviewModalState | undefined>();

  const scope =
    props.mode === "code"
      ? props.codeScope === undefined
        ? undefined
        : ({
            mode: "code",
            threadId: props.codeScope.threadId,
            checkoutId: props.codeScope.checkoutId,
          } as const)
      : props.mode === "work" && props.workProjectId !== undefined
        ? ({
            mode: "work",
            threadId: props.threadId,
            projectId: props.workProjectId,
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
        return { status: "unavailable", message: "Files are not ready yet." };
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
    if (scope.mode === "code") {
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
        {previewError === undefined ? null : <ListNote text={previewError} tone={colors.danger} />}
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
