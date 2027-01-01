import { THREAD_WORKSPACE, THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { useEffect, useRef, useState, type ComponentRef, type ReactNode } from "react";
import { ActivityIndicator, Platform, ScrollView, StyleSheet, View } from "react-native";
import {
  copyMobileClaudeArtifactToCanvas,
  createMobileCanvas,
  listMobileArtifactLibrary,
  listMobileThreadCanvases,
  type MobileInboxMode,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import {
  decodeCanvasCreateRequestId,
  decodeCanvasOriginThreadId,
  decodeProjectId,
  LOCAL_HOST_ID,
  type CanvasThreadReferenceCard,
  type CanvasWorkspaceScope,
} from "@octant/contracts";
import {
  decodeArtifactLibraryQuery,
  type ArtifactLibraryClaudeEntry,
  type ArtifactLibraryEntry,
  type ArtifactLibraryListing,
  type ArtifactLibrarySource,
} from "@octant/contracts/artifact-library";
import { radii, space, typography, useTheme } from "../../design-system";
import { MOBILE_COPY } from "../copy";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { BottomSheet } from "../ui/BottomSheet";
import { MIN_TAP_TARGET } from "../ui/touchTarget";
import { ListNote, ListRow, ListSection } from "../ui/NativeChrome";
import { SegmentedControl } from "../ui/SegmentedControl";
import { Text, TextInput } from "../ui/Text";
import { ToolButton } from "../ui/ToolButton";
import { ArtifactRows } from "./ArtifactRows";
import { artifactCount, type LibraryMedia } from "./artifactResults";
import { ArtifactScroll, OnArtifactPage } from "./ArtifactScroll";
import { LibraryMediaView } from "./LibraryMediaView";
import { filterLine } from "../ui/filterLine";
import { ChoicePill } from "../ui/ChoicePill";
import { rememberImportReport } from "./canvasImportReport";
import { CanvasDetailView } from "./CanvasDetailView";
import { spokenLocale, t, tShared } from "../language/translate";

export interface ArtifactHeaderState {
  readonly query: string;
  readonly setQuery: (text: string) => void;
  readonly onBack: (() => void) | undefined;
}

export interface CanvasLibrarySheetProps {
  readonly renderHeader?: (state: ArtifactHeaderState) => ReactNode;
  readonly offlineDemo?: boolean | undefined;
  readonly computerLabel?: string | undefined;
  readonly embedded?: boolean;
  readonly computerPicker?: ReactNode;
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly transport: MobileRemoteTransport;
  /** A Canvas to open on, at one of its blocks, such as a design sent from the computer. */
  readonly opening?: { readonly canvasId: string; readonly blockId?: string } | undefined;
  /** Paired computer origin for interactive design previews inside CanvasDetailView. */
  readonly origin?: string | undefined;
  /** Optional thread scope; when present, opens on "This thread" beside "All artifacts". */
  readonly threadScope?:
    | {
        readonly mode: MobileInboxMode;
        readonly threadId: string;
        readonly projectId: string | null | undefined;
        readonly workspace?: CanvasWorkspaceScope | undefined;
      }
    | undefined;
  readonly actsAsHostPerson: boolean;
  readonly watchingOnly: boolean;
  readonly stale: boolean;
  readonly copyText?: ((text: string) => Promise<void>) | undefined;
}

type ScopeTab = "thread" | "library";

interface SelectedCanvas {
  readonly canvasId: string;
  readonly title?: string;
  readonly tags?: ReadonlyArray<string>;
  /** The block the Canvas opens at. */
  readonly blockId?: string;
}

function mediaDate(value: string) {
  return new Date(value).toLocaleString(spokenLocale(), {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

/**
 * Calm mobile Canvas & Artifact sheet. Shows the thread's Canvases and the
 * host's Artifact library in one sheet and swaps cleanly to `CanvasDetailView`
 * when a Canvas is opened (avoiding stacked native modals).
 */
export function CanvasLibrarySheet(props: CanvasLibrarySheetProps) {
  const { visible, onClose, transport, threadScope, actsAsHostPerson, watchingOnly, stale } = props;
  const { colors } = useTheme(props.embedded === true ? "page" : "sheet");
  const [tab, setTab] = useState<ScopeTab>(threadScope === undefined ? "library" : "thread");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>();
  const [threadCards, setThreadCards] = useState<ReadonlyArray<CanvasThreadReferenceCard>>([]);
  const [libraryEntries, setLibraryEntries] = useState<ReadonlyArray<ArtifactLibraryEntry>>([]);
  const [listing, setListing] = useState<ArtifactLibraryListing>();
  const [query, setQuery] = useState("");
  const [source, setSource] = useState<ArtifactLibrarySource | "all">("all");
  const [media, setMedia] = useState<LibraryMedia>();
  const [attempt, setAttempt] = useState(0);
  const libraryTags = listing?.tags ?? [];
  const claudeEntries = listing?.claude ?? [];
  const images = listing?.images ?? [];
  const videos = listing?.videos ?? [];
  const count = listing && artifactCount(listing);
  const search = query.trim();
  const thread = threadScope?.threadId;
  const mode = threadScope?.mode;
  const projectId = threadScope?.projectId;
  const position = useRef<number | undefined>(undefined);
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const restore = useRef(false);
  const [activeTag, setActiveTag] = useState<string>();
  const [selected, setSelected] = useState<SelectedCanvas>();
  const [creatingOpen, setCreatingOpen] = useState(false);
  const [createTitle, setCreateTitle] = useState("");
  const [createPrompt, setCreatePrompt] = useState("");
  const [createBusy, setCreateBusy] = useState(false);
  const [createNotice, setCreateNotice] = useState<string>();
  const [copyingClaudeId, setCopyingClaudeId] = useState<string>();
  const canMutate = actsAsHostPerson && !watchingOnly && !stale;
  const creatableWorkspace: CanvasWorkspaceScope | undefined =
    threadScope === undefined
      ? undefined
      : (threadScope.workspace ??
        (threadScope.mode === THREAD_ROUTE.text
          ? {
              kind: THREAD_WORKSPACE.text,
              projectId:
                threadScope.projectId === null || threadScope.projectId === undefined
                  ? null
                  : decodeProjectId(threadScope.projectId),
            }
          : undefined));

  const session = useRef(0);
  useEffect(() => {
    session.current += 1;
    setCopyingClaudeId(undefined);
    setCreateBusy(false);
    setCreateNotice(undefined);
    return () => {
      session.current += 1;
    };
  }, [thread, mode, transport, visible, canMutate]);

  const handleCreateCanvas = async () => {
    if (!visible || !canMutate) return;
    const current = session.current;
    if (threadScope === undefined || creatableWorkspace === undefined || createBusy) return;
    const title = createTitle.trim() || t("Untitled artifact");
    const prompt = createPrompt.trim();
    setCreateBusy(true);
    setCreateNotice(undefined);
    try {
      const result = await createMobileCanvas(transport, {
        schemaVersion: 1,
        kind: "canvas-create",
        requestId: decodeCanvasCreateRequestId(globalThis.crypto.randomUUID()),
        intent: prompt.length > 0 ? "prompt" : "blank",
        hostId: LOCAL_HOST_ID,
        mode: threadScope.mode,
        workspace: creatableWorkspace,
        originThreadId: decodeCanvasOriginThreadId(threadScope.threadId),
        title,
        ...(prompt.length > 0 ? { prompt } : {}),
        sourceManifest: [],
        requestedAuthority: {
          filesystem: false,
          shell: false,
          git: false,
          network: false,
          tools: true,
          subagents: false,
          executionPolicy: "plan",
          permissionPersistence: "current-session",
        },
      });
      if (current !== session.current) return;
      if (result.kind === "accepted") {
        setCreatingOpen(false);
        setCreateTitle("");
        setCreatePrompt("");
        setSelected({ canvasId: String(result.receipt.canvasId), title });
      } else {
        setCreateNotice(result.message);
      }
    } catch {
      if (current === session.current)
        setCreateNotice(t("Could not create the artifact on this computer."));
    } finally {
      if (current === session.current) setCreateBusy(false);
    }
  };

  const handleCopyClaude = async (entry: ArtifactLibraryClaudeEntry) => {
    if (!visible || !canMutate || copyingClaudeId !== undefined) return;
    const current = session.current;
    setCopyingClaudeId(entry.toolCallId);
    setCreateNotice(undefined);
    try {
      const result = await copyMobileClaudeArtifactToCanvas(transport, {
        mode: entry.mode,
        threadId: entry.threadId,
        toolCallId: entry.toolCallId,
        title: entry.title,
      });
      if (current !== session.current) return;
      if (result.kind === "imported") {
        rememberImportReport(transport, result);
        setSelected({ canvasId: String(result.receipt.canvasId), title: entry.title });
      } else {
        setCreateNotice(result.message);
      }
    } catch {
      if (current === session.current)
        setCreateNotice(t("Could not copy the Claude artifact into Artifacts."));
    } finally {
      if (current === session.current) setCopyingClaudeId(undefined);
    }
  };

  useEffect(() => {
    if (!visible || props.embedded) return;
    position.current = undefined;
    setQuery("");
    setSource("all");
    setMedia(undefined);
    setSelected(props.opening);
    setTab(thread === undefined ? "library" : "thread");
    setActiveTag(undefined);
  }, [visible, thread, props.opening, props.embedded]);

  useEffect(() => {
    if (!visible || selected !== undefined || media !== undefined) return;
    const controller = new AbortController();
    const { signal } = controller;
    setLoading(true);
    setError(undefined);
    const read = async () => {
      try {
        if (tab === "thread" && thread !== undefined && mode !== undefined) {
          const outcome = await listMobileThreadCanvases(
            transport,
            { mode, threadId: thread, projectId },
            signal,
          );
          if (!signal.aborted) setThreadCards(outcome.cards);
        } else {
          const result = await listMobileArtifactLibrary(
            transport,
            decodeArtifactLibraryQuery({
              ...(activeTag === undefined ? { tab: "all" } : { tab: "by-tag", tag: activeTag }),
              ...(search === "" ? {} : { query: search }),
              ...(source === "all" ? {} : { source }),
            }),
            signal,
          );
          if (signal.aborted) return;
          setLibraryEntries(result.entries);
          setListing(result);
        }
      } catch {
        if (!signal.aborted) setError(t("Could not load artifacts from this computer."));
      } finally {
        if (!signal.aborted) setLoading(false);
      }
    };
    const timer = search && tab === "library" ? setTimeout(() => void read(), 220) : undefined;
    if (timer === undefined) void read();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [
    activeTag,
    attempt,
    selected,
    media,
    tab,
    thread,
    mode,
    projectId,
    transport,
    visible,
    search,
    source,
  ]);

  const headerSearch = props.embedded && props.renderHeader !== undefined && Platform.OS !== "web";
  const backToList = () => {
    // Restore only after the refreshed rows have been measured, not the spinner.
    setLoading(true);
    restore.current = true;
    setSelected(undefined);
    setMedia(undefined);
  };
  const content =
    media !== undefined ? (
      <LibraryMediaView
        visible={visible}
        canExport={canMutate && visible}
        computerLabel={props.computerLabel}
        media={media}
        transport={transport}
        onBack={props.embedded ? undefined : backToList}
      />
    ) : selected !== undefined ? (
      visible ? (
        <CanvasDetailView
          offlineDemo={props.offlineDemo === true}
          actsAsHostPerson={actsAsHostPerson}
          canvasId={selected.canvasId}
          copyText={props.copyText}
          {...(selected.blockId === undefined ? {} : { focusBlockId: selected.blockId })}
          initialTags={selected.tags}
          initialTitle={selected.title}
          onBack={props.embedded ? undefined : backToList}
          // A Canvas opened by id alone takes its own title once it is read.
          onTitle={(id, title) => {
            setSelected((current) =>
              current !== undefined && current.canvasId === id && current.title === undefined
                ? { ...current, title }
                : current,
            );
          }}
          origin={props.origin}
          onTagsChanged={(id, nextTags) => {
            setSelected((current) =>
              current !== undefined && current.canvasId === id
                ? { ...current, tags: nextTags }
                : current,
            );
            setLibraryEntries((current) =>
              current.map((entry) =>
                String(entry.canvasId) === id
                  ? { ...entry, tags: nextTags as typeof entry.tags }
                  : entry,
              ),
            );
          }}
          stale={stale}
          transport={transport}
          watchingOnly={watchingOnly}
        />
      ) : null
    ) : (
      <View style={styles.fill}>
        {threadScope === undefined ? null : (
          <View style={styles.switcher}>
            <SegmentedControl
              onSelect={setTab}
              optionTestID={(id) => `mobile-canvas-tab-${id}`}
              options={[
                { id: "thread", label: MOBILE_COPY.canvasesThisThread },
                { id: "library", label: MOBILE_COPY.canvasesLibrary },
              ]}
              selected={tab}
              testID="mobile-canvas-tabs"
            />
          </View>
        )}
        <ArtifactScroll
          library
          testID="mobile-artifact-library-list"
          contentInsetAdjustmentBehavior={headerSearch ? "automatic" : "never"}
          keyboardDismissMode="on-drag"
          contentContainerStyle={styles.body}
          keyboardShouldPersistTaps="handled"
          ref={scroll}
          scrollEventThrottle={64}
          onScroll={(event) => {
            if (restore.current || loading) return;
            const { contentOffset, contentInset } = event.nativeEvent;
            // At rest the native search header owns the top inset. Let it settle again on return.
            position.current =
              contentOffset.y + (contentInset?.top ?? 0) > 1 ? contentOffset.y : undefined;
          }}
          onContentSizeChange={() => {
            if (loading || !restore.current) return;
            if (position.current !== undefined)
              scroll.current?.scrollTo({ y: position.current, animated: false });
            restore.current = false;
          }}
        >
          {tab === "library" ? (
            <>
              {!headerSearch && (
                <View style={styles.search}>
                  <TextInput
                    accessibilityLabel={t("Search artifacts")}
                    placeholder={t("Search artifacts")}
                    placeholderTextColor={colors.textTertiary}
                    autoCapitalize="none"
                    autoCorrect={false}
                    clearButtonMode="while-editing"
                    maxLength={256}
                    onChangeText={setQuery}
                    returnKeyType="search"
                    style={[
                      styles.input,
                      {
                        flex: 1,
                        minWidth: 0,
                        backgroundColor: colors.field,
                        color: colors.textPrimary,
                        borderColor: colors.edge,
                      },
                    ]}
                    testID="mobile-artifact-search"
                    value={query}
                  />
                </View>
              )}
              <ScrollView
                horizontal
                keyboardShouldPersistTaps="handled"
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={filterLine(false)}
              >
                {props.computerPicker}
                <ChoicePill<ArtifactLibrarySource | "all">
                  look="filter"
                  selected={source}
                  neutral="all"
                  title={t("Artifact type")}
                  onSelect={setSource}
                  options={[
                    { id: "all", label: t("All types") },
                    { id: "canvas", label: t("Artifacts") },
                    { id: "image", label: t("Images") },
                    { id: "video", label: t("Videos") },
                    { id: "claude", label: t("Claude pages") },
                  ]}
                  testID="mobile-artifact-source"
                />
                {(libraryTags.length > 0 || activeTag !== undefined) && (
                  <ChoicePill
                    look="filter"
                    selected={activeTag === undefined ? "all" : `name-${activeTag}`}
                    neutral="all"
                    title={t("Tags")}
                    onSelect={(id) =>
                      setActiveTag(id === "all" ? undefined : id.slice("name-".length))
                    }
                    options={[
                      { id: "all", label: t("All tags") },
                      ...(activeTag && !libraryTags.some((tag) => tag.name === activeTag)
                        ? [{ id: `name-${activeTag}`, label: formatScreenshotSafeLabel(activeTag) }]
                        : []),
                      ...libraryTags.map((tag) => ({
                        id: `name-${tag.name}`,
                        label: `${formatScreenshotSafeLabel(tag.name)} (${tag.artifactCount})`,
                      })),
                    ]}
                    testID="mobile-canvas-filter-tag"
                  />
                )}
              </ScrollView>
            </>
          ) : null}
          {canMutate && creatableWorkspace !== undefined ? (
            <View style={styles.createArea}>
              {creatingOpen ? (
                <View
                  style={[
                    styles.createCard,
                    { backgroundColor: colors.surface, borderColor: colors.edge },
                  ]}
                  testID="mobile-canvas-create-form"
                >
                  <TextInput
                    accessibilityLabel={t("Artifact title")}
                    editable={!createBusy}
                    onChangeText={setCreateTitle}
                    placeholder={t("Artifact title")}
                    placeholderTextColor={colors.textTertiary}
                    style={[
                      styles.input,
                      {
                        color: colors.textPrimary,
                        backgroundColor: colors.field,
                        borderColor: colors.edge,
                      },
                    ]}
                    testID="mobile-canvas-create-title"
                    value={createTitle}
                  />
                  <TextInput
                    accessibilityLabel={t("Optional prompt")}
                    editable={!createBusy}
                    multiline
                    onChangeText={setCreatePrompt}
                    placeholder={t("Optional prompt (leave empty for a blank artifact)")}
                    placeholderTextColor={colors.textTertiary}
                    style={[
                      styles.input,
                      {
                        color: colors.textPrimary,
                        backgroundColor: colors.field,
                        borderColor: colors.edge,
                      },
                    ]}
                    testID="mobile-canvas-create-prompt"
                    value={createPrompt}
                  />
                  <View style={styles.createActions}>
                    <ToolButton
                      disabled={createBusy}
                      label={createBusy ? t("Creating…") : t("Create artifact")}
                      onPress={() => void handleCreateCanvas()}
                      primary
                      testID="mobile-canvas-create-submit"
                    />
                    <ToolButton
                      disabled={createBusy}
                      label={t("Cancel")}
                      onPress={() => setCreatingOpen(false)}
                      testID="mobile-canvas-create-cancel"
                    />
                  </View>
                </View>
              ) : (
                <View style={styles.createActions}>
                  <ToolButton
                    label={t("New artifact")}
                    onPress={() => {
                      setCreateNotice(undefined);
                      setCreatingOpen(true);
                    }}
                    testID="mobile-canvas-create-open"
                  />
                </View>
              )}
            </View>
          ) : null}
          {createNotice === undefined ? null : (
            <View style={styles.createArea}>
              <Text
                style={[styles.notice, { color: colors.textSecondary }]}
                testID="mobile-canvas-create-notice"
              >
                {tShared(createNotice)}
              </Text>
            </View>
          )}
          {tab === "library" && !loading && error === undefined && count?.limited ? (
            <ListSection>
              <ListNote
                last
                text={t`Showing ${count.shown} of ${count.total}. Search or choose a type to narrow the results.`}
                tone={colors.textSecondary}
              />
            </ListSection>
          ) : null}
          {loading ? (
            <ActivityIndicator color={colors.accent} style={styles.spinner} />
          ) : error !== undefined ? (
            <ListSection>
              <ListNote text={tShared(error)} tone={colors.danger} />
              <ListRow
                icon="refresh-outline"
                label={t("Try again")}
                last
                onPress={() => setAttempt((value) => value + 1)}
              />
            </ListSection>
          ) : tab === "thread" ? (
            <ListSection flat>
              {threadCards.length === 0 ? (
                <ListNote last text={MOBILE_COPY.canvasesEmptyThread} tone={colors.textSecondary} />
              ) : (
                threadCards.map((card, index) => (
                  <ListRow
                    accessory="chevron"
                    {...(card.summary === undefined
                      ? {}
                      : { detail: formatScreenshotSafeLabel(card.summary) })}
                    icon="layers-outline"
                    key={String(card.canvasId)}
                    label={formatScreenshotSafeLabel(card.title)}
                    last={index === threadCards.length - 1}
                    onPress={() =>
                      setSelected({ canvasId: String(card.canvasId), title: card.title })
                    }
                    testID={`mobile-canvas-row-${String(card.canvasId)}`}
                  />
                ))
              )}
            </ListSection>
          ) : (
            <>
              {libraryEntries.length > 0 || count?.shown === 0 ? (
                <ListSection flat>
                  {libraryEntries.length === 0 ? (
                    <ListNote
                      last
                      text={
                        search || activeTag || source !== "all"
                          ? t("No artifacts match these filters.")
                          : MOBILE_COPY.canvasesEmptyLibrary
                      }
                      tone={colors.textSecondary}
                    />
                  ) : (
                    <ArtifactRows
                      entries={libraryEntries}
                      onOpen={(entry) =>
                        setSelected({
                          canvasId: String(entry.canvasId),
                          title: entry.title,
                          ...(entry.tags === undefined ? {} : { tags: entry.tags }),
                        })
                      }
                    />
                  )}
                </ListSection>
              ) : null}
              {images.length > 0 ? (
                <ListSection flat title={t("Images")}>
                  {images.map((item, index) => (
                    <ListRow
                      key={item.attachmentId}
                      label={formatScreenshotSafeLabel(item.prompt ?? t("Generated image"))}
                      detail={formatScreenshotSafeLabel(
                        [
                          item.threadKind === "image-library" && t("Open on computer"),
                          item.projectName,
                          mediaDate(item.createdAt),
                          item.mime,
                        ]
                          .filter(Boolean)
                          .join(" · "),
                      )}
                      icon={
                        item.threadKind === "image-library" ? "desktop-outline" : "image-outline"
                      }
                      last={index === images.length - 1}
                      onPress={() => setMedia({ kind: "image", item })}
                      testID={`mobile-library-image-${item.attachmentId}`}
                    />
                  ))}
                </ListSection>
              ) : null}
              {videos.length > 0 ? (
                <ListSection title={t("Videos")}>
                  {videos.map((item, index) => (
                    <ListRow
                      key={item.jobId}
                      label={formatScreenshotSafeLabel(item.prompt ?? t("Video"))}
                      detail={formatScreenshotSafeLabel(
                        [
                          item.projectName,
                          mediaDate(item.createdAt),
                          `${item.durationSeconds}s`,
                          item.resolution,
                        ]
                          .filter(Boolean)
                          .join(" · "),
                      )}
                      icon="videocam-outline"
                      last={index === videos.length - 1}
                      onPress={() => setMedia({ kind: "video", item })}
                      testID={`mobile-library-video-${item.jobId}`}
                    />
                  ))}
                </ListSection>
              ) : null}
            </>
          )}
          {tab === "library" && !loading && !error && claudeEntries.length > 0 ? (
            <ListSection title={t("Claude pages")}>
              {claudeEntries.map((entry, index) => (
                <ListRow
                  accessory="none"
                  detail={
                    copyingClaudeId === entry.toolCallId
                      ? t("Copying into Artifacts…")
                      : `${entry.artifactType} · ${formatScreenshotSafeLabel(entry.projectName)}`
                  }
                  icon={canMutate ? "copy-outline" : "desktop-outline"}
                  key={`${entry.threadId}:${entry.toolCallId}`}
                  label={formatScreenshotSafeLabel(entry.title)}
                  last={index === claudeEntries.length - 1}
                  onPress={
                    canMutate && copyingClaudeId === undefined
                      ? () => void handleCopyClaude(entry)
                      : undefined
                  }
                  testID={`mobile-canvas-claude-${entry.toolCallId}`}
                  value={canMutate ? t("Copy into Artifacts") : t("Open on computer")}
                />
              ))}
            </ListSection>
          ) : null}
        </ArtifactScroll>
      </View>
    );
  if (props.embedded) {
    const itemOpen = selected !== undefined || media !== undefined;
    return (
      <OnArtifactPage value>
        {props.renderHeader?.({
          query,
          setQuery: (text) => setQuery(text.slice(0, 256)),
          onBack: itemOpen ? backToList : undefined,
        })}
        {itemOpen ? (
          <View style={styles.libraryBar}>
            {props.computerPicker}
            <ToolButton
              label={MOBILE_COPY.canvasesLibrary}
              accessibilityLabel={t("Back to artifacts")}
              onPress={backToList}
              testID="mobile-canvas-back"
            />
          </View>
        ) : null}
        {content}
      </OnArtifactPage>
    );
  }
  return (
    <BottomSheet
      onClose={onClose}
      size="full"
      testID="mobile-canvas-sheet"
      title={
        selected?.title === undefined
          ? MOBILE_COPY.canvasesTitle
          : formatScreenshotSafeLabel(selected.title)
      }
      visible={visible}
    >
      {content}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  libraryBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    flexWrap: "wrap",
    columnGap: space.sm,
    paddingHorizontal: space.md,
    minHeight: MIN_TAP_TARGET,
  },
  search: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingBottom: space.sm,
  },
  switcher: { paddingHorizontal: space.md, paddingBottom: space.md },
  body: { paddingBottom: space.lg },
  spinner: { marginVertical: space.lg },
  createArea: {
    paddingHorizontal: space.md,
    paddingBottom: space.sm,
  },
  createCard: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.md,
    padding: space.md,
    gap: space.sm,
  },
  createActions: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.sm,
  },
  input: {
    minHeight: MIN_TAP_TARGET,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.sm,
    fontSize: typography.body.fontSize,
  },
  notice: {
    fontSize: typography.caption.fontSize,
  },
});
