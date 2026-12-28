import { THREAD_WORKSPACE, THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from "react-native";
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
  type ArtifactLibraryTag,
} from "@octant/contracts/artifact-library";
import { radii, space, typography, useTheme } from "../../design-system";
import { MOBILE_COPY } from "../copy";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { BottomSheet } from "../ui/BottomSheet";
import { ListNote, ListRow, ListSection } from "../ui/NativeChrome";
import { SegmentedControl } from "../ui/SegmentedControl";
import { Text, TextInput } from "../ui/Text";
import { ToolButton } from "../ui/ToolButton";
import { CanvasDetailView } from "./CanvasDetailView";
import { t, tShared } from "../language/translate";

export interface CanvasLibrarySheetProps {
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

/**
 * Calm mobile Canvas & Artifact sheet. Shows the thread's Canvases and the
 * host's Artifact library in one sheet and swaps cleanly to `CanvasDetailView`
 * when a Canvas is opened (avoiding stacked native modals).
 */
export function CanvasLibrarySheet(props: CanvasLibrarySheetProps) {
  const { visible, onClose, transport, threadScope, actsAsHostPerson, watchingOnly, stale } = props;
  const { colors } = useTheme();
  const [tab, setTab] = useState<ScopeTab>(threadScope === undefined ? "library" : "thread");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>();
  const [threadCards, setThreadCards] = useState<ReadonlyArray<CanvasThreadReferenceCard>>([]);
  const [libraryEntries, setLibraryEntries] = useState<ReadonlyArray<ArtifactLibraryEntry>>([]);
  const [claudeEntries, setClaudeEntries] = useState<ReadonlyArray<ArtifactLibraryClaudeEntry>>([]);
  const [libraryTags, setLibraryTags] = useState<ReadonlyArray<ArtifactLibraryTag>>([]);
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

  const handleCreateCanvas = async () => {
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
      if (result.kind === "accepted") {
        setCreatingOpen(false);
        setCreateTitle("");
        setCreatePrompt("");
        setSelected({ canvasId: String(result.receipt.canvasId), title });
      } else {
        setCreateNotice(result.message);
      }
    } catch {
      setCreateNotice(t("Could not create the artifact on this computer."));
    } finally {
      setCreateBusy(false);
    }
  };

  const handleCopyClaude = async (entry: ArtifactLibraryClaudeEntry) => {
    setCopyingClaudeId(entry.toolCallId);
    setCreateNotice(undefined);
    try {
      const result = await copyMobileClaudeArtifactToCanvas(transport, {
        mode: entry.mode,
        threadId: entry.threadId,
        toolCallId: entry.toolCallId,
        title: entry.title,
      });
      if (result.kind === "imported") {
        setSelected({ canvasId: String(result.receipt.canvasId), title: entry.title });
      } else {
        setCreateNotice(result.message);
      }
    } catch {
      setCreateNotice(t("Could not copy the Claude artifact into Artifacts."));
    } finally {
      setCopyingClaudeId(undefined);
    }
  };

  useEffect(() => {
    if (!visible) return;
    setSelected(props.opening === undefined ? undefined : { ...props.opening });
    setTab(threadScope === undefined ? "library" : "thread");
    setActiveTag(undefined);
  }, [visible, threadScope?.threadId, props.opening]);

  useEffect(() => {
    if (!visible || selected !== undefined) return;
    let active = true;
    setLoading(true);
    setError(undefined);
    void (async () => {
      try {
        if (tab === "thread" && threadScope !== undefined) {
          const outcome = await listMobileThreadCanvases(transport, threadScope);
          if (!active) return;
          setThreadCards(outcome.cards);
        } else {
          const listing = await listMobileArtifactLibrary(
            transport,
            decodeArtifactLibraryQuery(
              activeTag === undefined ? { tab: "all" } : { tab: "by-tag", tag: activeTag },
            ),
          );
          if (!active) return;
          setLibraryEntries(listing.entries);
          setClaudeEntries(listing.claude ?? []);
          setLibraryTags(listing.tags ?? []);
        }
      } catch {
        if (active) setError(t("Could not load artifacts from this computer."));
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [activeTag, selected, tab, threadScope, transport, visible]);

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
      {selected !== undefined ? (
        <CanvasDetailView
          actsAsHostPerson={actsAsHostPerson}
          canvasId={selected.canvasId}
          copyText={props.copyText}
          {...(selected.blockId === undefined ? {} : { focusBlockId: selected.blockId })}
          initialTags={selected.tags}
          initialTitle={selected.title}
          onBack={() => setSelected(undefined)}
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
          <ScrollView contentContainerStyle={styles.body}>
            {canMutate && creatableWorkspace !== undefined ? (
              <View style={styles.createArea}>
                {creatingOpen ? (
                  <View
                    style={[
                      styles.createCard,
                      { backgroundColor: colors.surface, borderColor: colors.hairlineStrong },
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
                        { color: colors.textPrimary, borderColor: colors.hairlineStrong },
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
                        { color: colors.textPrimary, borderColor: colors.hairlineStrong },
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
            {tab === "library" && libraryTags.length > 0 ? (
              <View style={styles.tagFilterRow}>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setActiveTag(undefined)}
                  style={[
                    styles.tagChip,
                    {
                      borderColor: activeTag === undefined ? colors.accent : colors.hairlineStrong,
                      backgroundColor: activeTag === undefined ? colors.selection : "transparent",
                    },
                  ]}
                  testID="mobile-canvas-filter-tag-all"
                >
                  <Text
                    style={[
                      styles.tagChipLabel,
                      { color: activeTag === undefined ? colors.accent : colors.textSecondary },
                    ]}
                  >
                    {t("All")}
                  </Text>
                </Pressable>
                {libraryTags.map((tag) => {
                  const chosen = activeTag === String(tag.name);
                  return (
                    <Pressable
                      accessibilityRole="button"
                      key={String(tag.name)}
                      onPress={() => setActiveTag(chosen ? undefined : String(tag.name))}
                      style={[
                        styles.tagChip,
                        {
                          borderColor: chosen ? colors.accent : colors.hairlineStrong,
                          backgroundColor: chosen ? colors.selection : "transparent",
                        },
                      ]}
                      testID={`mobile-canvas-filter-tag-${String(tag.name)}`}
                    >
                      <Text
                        style={[
                          styles.tagChipLabel,
                          { color: chosen ? colors.accent : colors.textSecondary },
                        ]}
                      >
                        {String(tag.name)} ({tag.artifactCount})
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            ) : null}

            {loading ? (
              <ActivityIndicator color={colors.accent} style={styles.spinner} />
            ) : error !== undefined ? (
              <ListSection>
                <ListNote last text={tShared(error)} tone={colors.danger} />
              </ListSection>
            ) : tab === "thread" ? (
              <ListSection>
                {threadCards.length === 0 ? (
                  <ListNote
                    last
                    text={MOBILE_COPY.canvasesEmptyThread}
                    tone={colors.textSecondary}
                  />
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
              <ListSection>
                {libraryEntries.length === 0 ? (
                  <ListNote
                    last
                    text={MOBILE_COPY.canvasesEmptyLibrary}
                    tone={colors.textSecondary}
                  />
                ) : (
                  libraryEntries.map((entry, index) => {
                    const detail = [
                      entry.kind,
                      entry.tags !== undefined && entry.tags.length > 0
                        ? entry.tags.join(", ")
                        : undefined,
                    ]
                      .filter((part) => part !== undefined)
                      .join(" · ");
                    return (
                      <ListRow
                        accessory="chevron"
                        detail={formatScreenshotSafeLabel(detail)}
                        icon="layers-outline"
                        key={String(entry.canvasId)}
                        label={formatScreenshotSafeLabel(entry.title)}
                        last={index === libraryEntries.length - 1}
                        onPress={() =>
                          setSelected({
                            canvasId: String(entry.canvasId),
                            title: entry.title,
                            ...(entry.tags === undefined ? {} : { tags: entry.tags }),
                          })
                        }
                        testID={`mobile-canvas-row-${String(entry.canvasId)}`}
                      />
                    );
                  })
                )}
              </ListSection>
            )}
            {tab === "library" && claudeEntries.length > 0 ? (
              <ListSection title={t("Claude pages")}>
                {claudeEntries.map((entry, index) => (
                  <ListRow
                    accessory="none"
                    detail={
                      copyingClaudeId === entry.toolCallId
                        ? t("Copying into Artifacts…")
                        : `${entry.artifactType} · ${formatScreenshotSafeLabel(entry.projectName)}`
                    }
                    icon="copy-outline"
                    key={`${entry.threadId}:${entry.toolCallId}`}
                    label={formatScreenshotSafeLabel(entry.title)}
                    last={index === claudeEntries.length - 1}
                    onPress={
                      canMutate && copyingClaudeId === undefined
                        ? () => void handleCopyClaude(entry)
                        : undefined
                    }
                    testID={`mobile-canvas-claude-${entry.toolCallId}`}
                    {...(canMutate ? { value: t("Copy into Artifacts") } : {})}
                  />
                ))}
              </ListSection>
            ) : null}
          </ScrollView>
        </View>
      )}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  switcher: { paddingHorizontal: space.md, paddingBottom: space.md },
  body: { paddingBottom: space.lg },
  spinner: { marginVertical: space.lg },
  tagFilterRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.xs,
    paddingHorizontal: space.md,
    paddingBottom: space.sm,
  },
  tagChip: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.pill,
    paddingHorizontal: space.sm,
    paddingVertical: 4,
  },
  tagChipLabel: { fontSize: typography.caption.fontSize, fontWeight: "500" },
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
    minHeight: 38,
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
