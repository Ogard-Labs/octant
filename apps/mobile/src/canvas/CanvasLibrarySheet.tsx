import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from "react-native";
import {
  listMobileArtifactLibrary,
  listMobileThreadCanvases,
  type MobileInboxMode,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import type { CanvasThreadReferenceCard } from "@octant/contracts";
import {
  decodeArtifactLibraryQuery,
  type ArtifactLibraryEntry,
  type ArtifactLibraryTag,
} from "@octant/contracts/artifact-library";
import { radii, space, typography, useTheme } from "../../design-system";
import { MOBILE_COPY } from "../copy";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { BottomSheet } from "../ui/BottomSheet";
import { ListNote, ListRow, ListSection } from "../ui/NativeChrome";
import { SegmentedControl } from "../ui/SegmentedControl";
import { Text } from "../ui/Text";
import { CanvasDetailView } from "./CanvasDetailView";

export interface CanvasLibrarySheetProps {
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly transport: MobileRemoteTransport;
  /** Optional thread scope; when present, opens on "This thread" beside "All artifacts". */
  readonly threadScope?:
    | {
        readonly mode: MobileInboxMode;
        readonly threadId: string;
        readonly projectId: string | null | undefined;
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
  readonly title: string;
  readonly tags?: ReadonlyArray<string>;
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
  const [libraryTags, setLibraryTags] = useState<ReadonlyArray<ArtifactLibraryTag>>([]);
  const [activeTag, setActiveTag] = useState<string>();
  const [selected, setSelected] = useState<SelectedCanvas>();

  useEffect(() => {
    if (!visible) return;
    setSelected(undefined);
    setTab(threadScope === undefined ? "library" : "thread");
    setActiveTag(undefined);
  }, [visible, threadScope?.threadId]);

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
          setLibraryTags(listing.tags ?? []);
        }
      } catch {
        if (active) setError("Could not load Canvases from this computer.");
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
        selected === undefined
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
          initialTags={selected.tags}
          initialTitle={selected.title}
          onBack={() => setSelected(undefined)}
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
                    All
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
                <ListNote last text={error} tone={colors.danger} />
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
});
