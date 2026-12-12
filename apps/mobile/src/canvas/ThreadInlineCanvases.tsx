import { useEffect, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import {
  listMobileThreadCanvases,
  loadMobileCanvas,
  loadMobileCanvasChoiceAnswers,
  type MobileInboxMode,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import type {
  CanvasChoiceAnswer,
  CanvasChoiceBlock,
  CanvasDesignBlock,
  CanvasVersion,
} from "@octant/contracts";
import { isCompactInlineChoice } from "@octant/domain";
import { radii, space, typography, useTheme } from "../../design-system";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { Icon } from "../ui/Icon";
import { Text } from "../ui/Text";
import { InlineCanvasBlock } from "./InlineCanvasBlock";
import { InlineChoiceQuickReply } from "./InlineChoiceQuickReply";

export interface LoadedInlineCanvas {
  readonly canvasId: string;
  readonly title: string;
  readonly version: CanvasVersion;
  readonly answers: ReadonlyArray<CanvasChoiceAnswer>;
  readonly sequence: number;
}

export interface IncomingInlineCanvas extends LoadedInlineCanvas {
  /** False when fetching choice answers failed so existing answers/sequence are preserved. */
  readonly answersLoaded: boolean;
}

/**
 * Merges refreshed inline Canvases against previously held state without ever
 * regressing a Canvas's choice answers to an older sequence (or resetting to 0
 * when a choice-answer read fails).
 */
export function reconcileLoadedInlineCanvases(
  previous: ReadonlyArray<LoadedInlineCanvas>,
  incoming: ReadonlyArray<IncomingInlineCanvas>,
): ReadonlyArray<LoadedInlineCanvas> {
  const prevById = new Map(previous.map((item) => [item.canvasId, item]));
  return incoming.map(({ answersLoaded, ...next }) => {
    const prev = prevById.get(next.canvasId);
    if (prev === undefined) return next;
    if (!answersLoaded || prev.sequence > next.sequence) {
      return { ...next, answers: prev.answers, sequence: prev.sequence };
    }
    return next;
  });
}

/**
 * Loads Canvases whose `presentation === "inline"` for the open thread and
 * draws inline HTML visuals (`design` blocks) chromelessly and compact
 * choice blocks as quick-reply rows inside the thread view.
 */
export function ThreadInlineCanvases(props: {
  readonly transport: MobileRemoteTransport;
  readonly origin: string | undefined;
  readonly mode: MobileInboxMode;
  readonly threadId: string;
  readonly projectId: string | null | undefined;
  readonly canMutate: boolean;
  /** Changes when the thread's transcript/version advances so newly created or revised Canvases load. */
  readonly refreshKey?: string | number | undefined;
  readonly onOpenCanvases: () => void;
}) {
  const { colors } = useTheme();
  const [items, setItems] = useState<ReadonlyArray<LoadedInlineCanvas>>([]);
  const { transport, mode, threadId, projectId, refreshKey } = props;

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    const stale = () => !active || controller.signal.aborted;
    void (async () => {
      try {
        const listed = await listMobileThreadCanvases(
          transport,
          { mode, threadId, projectId },
          controller.signal,
        );
        if (stale()) return;
        const inlineCards = listed.cards.filter((card) => card.presentation === "inline");
        if (inlineCards.length === 0) {
          setItems([]);
          return;
        }
        const loaded: IncomingInlineCanvas[] = [];
        for (const card of inlineCards.slice(0, 6)) {
          if (stale()) return;
          const outcome = await loadMobileCanvas(
            transport,
            String(card.canvasId),
            undefined,
            controller.signal,
          );
          if (stale()) return;
          if (outcome.kind !== "ready") continue;
          const hasChoice = outcome.version.definition.blocks.some((b) => b.kind === "choice");
          let answers: ReadonlyArray<CanvasChoiceAnswer> = [];
          let sequence = 0;
          let answersLoaded = !hasChoice;
          if (hasChoice) {
            const ans = await loadMobileCanvasChoiceAnswers(
              transport,
              String(card.canvasId),
              controller.signal,
            ).catch(() => undefined);
            if (stale()) return;
            if (ans?.kind === "ready") {
              answers = ans.answers;
              sequence = ans.sequence;
              answersLoaded = true;
            }
          }
          loaded.push({
            canvasId: String(card.canvasId),
            title: card.title,
            version: outcome.version,
            answers,
            sequence,
            answersLoaded,
          });
        }
        if (!stale()) {
          setItems((previous) => reconcileLoadedInlineCanvases(previous, loaded));
        }
      } catch {
        // Inline canvases stay quiet when unreachable.
      }
    })();
    return () => {
      active = false;
      controller.abort();
    };
  }, [mode, projectId, refreshKey, threadId, transport]);

  if (items.length === 0) return null;

  return (
    <View style={styles.stack} testID="mobile-thread-inline-canvases">
      {items.map((item) => {
        const designBlocks = item.version.definition.blocks.filter(
          (b): b is CanvasDesignBlock => b.kind === "design",
        );
        const compactChoices = item.version.definition.blocks.filter(
          (b): b is CanvasChoiceBlock => b.kind === "choice" && isCompactInlineChoice(b),
        );
        return (
          <View key={item.canvasId} style={styles.item}>
            {designBlocks.map((block) => (
              <InlineCanvasBlock
                autoLoad
                block={block}
                canvasId={item.canvasId}
                chromeless
                key={`${String(block.blockId)}:${String(item.version.versionId)}`}
                origin={props.origin}
                transport={transport}
                versionId={String(item.version.versionId)}
              />
            ))}
            {compactChoices.map((block) => (
              <InlineChoiceQuickReply
                block={block}
                canMutate={props.canMutate}
                canvasId={item.canvasId}
                existingAnswers={item.answers.filter(
                  (entry) => String(entry.blockId) === String(block.blockId),
                )}
                expectedSequence={item.sequence}
                inline
                key={`${String(block.blockId)}:${String(item.version.versionId)}`}
                onAnswersSaved={(savedAnswers, nextSequence) =>
                  setItems((current) =>
                    current.map((candidate) =>
                      candidate.canvasId !== item.canvasId
                        ? candidate
                        : { ...candidate, answers: savedAnswers, sequence: nextSequence },
                    ),
                  )
                }
                transport={transport}
              />
            ))}
            {designBlocks.length === 0 && compactChoices.length === 0 ? (
              <Pressable
                accessibilityRole="button"
                onPress={props.onOpenCanvases}
                style={[
                  styles.openChip,
                  { backgroundColor: colors.surface, borderColor: colors.hairlineStrong },
                ]}
              >
                <Icon color={colors.textSecondary} name="layers-outline" size={14} />
                <Text numberOfLines={1} style={[styles.openLabel, { color: colors.textPrimary }]}>
                  {formatScreenshotSafeLabel(item.title)}
                </Text>
              </Pressable>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  stack: {
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
  },
  item: {
    gap: space.xs,
  },
  openChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.sm,
    alignSelf: "flex-start",
  },
  openLabel: {
    fontSize: typography.caption.fontSize,
    fontWeight: "500",
  },
});
