import { useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import {
  listMobileThreadCanvases,
  loadMobileCanvas,
  queueMobileMessage,
  type MobileInboxMode,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import {
  decodeCanvasContextSelectionId,
  type CanvasChoiceBlock,
  type CanvasContextSelection,
  type CanvasDesignBlock,
  type CanvasVersion,
  type QuestionnaireResponse,
} from "@octant/contracts";
import { isCompactInlineChoice } from "@octant/domain";
import { radii, space, typography, useTheme } from "../../design-system";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { Icon } from "../ui/Icon";
import { Text } from "../ui/Text";
import { formatMobileCanvasChoiceMessage } from "./canvasChoiceState";
import { InlineCanvasBlock } from "./InlineCanvasBlock";
import { InlineChoiceQuickReply, type InlineChoiceSendResult } from "./InlineChoiceQuickReply";

export interface LoadedInlineCanvas {
  readonly canvasId: string;
  readonly title: string;
  readonly version: CanvasVersion;
}

interface UnconfirmedInlineChoiceSend {
  readonly messageId: string;
  readonly prompt: string;
  readonly canvasSelections: ReadonlyArray<CanvasContextSelection>;
}

const MODE_THREAD_LABELS: Readonly<Record<MobileInboxMode, string>> = {
  chat: "the Chat thread",
  work: "the Work thread",
  code: "the Code thread",
};

/**
 * Loads Canvases whose `presentation === "inline"` for the open thread and
 * draws inline HTML visuals (`design` blocks) chromelessly and compact
 * choice blocks inline inside the thread view.
 *
 * Inline choice blocks verify Canvas provenance (`provenance.mode` and
 * `provenance.threadId`) before enabling Send, enqueue the person's explicit
 * Send onto the owning thread's message queue, and never write to
 * `canvas-choice-answers` inline.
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
  readonly onChoiceSent?: (() => void) | undefined;
}) {
  const { colors } = useTheme();
  const [items, setItems] = useState<ReadonlyArray<LoadedInlineCanvas>>([]);
  const unconfirmedChoiceSendsRef = useRef(new Map<string, UnconfirmedInlineChoiceSend>());
  const { transport, mode, threadId, projectId, refreshKey } = props;

  useEffect(() => {
    unconfirmedChoiceSendsRef.current.clear();
  }, [mode, threadId, transport]);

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
        const loaded: LoadedInlineCanvas[] = [];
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
          loaded.push({
            canvasId: String(card.canvasId),
            title: card.title,
            version: outcome.version,
          });
        }
        if (!stale()) {
          setItems(loaded);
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

  const sendInlineChoice = async (
    item: LoadedInlineCanvas,
    block: CanvasChoiceBlock,
    response: QuestionnaireResponse,
  ): Promise<InlineChoiceSendResult> => {
    const key = `${item.canvasId}:${String(block.blockId)}:${JSON.stringify(response)}`;
    let attempt = unconfirmedChoiceSendsRef.current.get(key);
    if (attempt === undefined) {
      attempt = {
        messageId: globalThis.crypto.randomUUID(),
        prompt: formatMobileCanvasChoiceMessage({
          canvasTitle: item.version.definition.title,
          canvasId: item.canvasId,
          block,
          response,
        }),
        canvasSelections: [
          {
            id: decodeCanvasContextSelectionId(globalThis.crypto.randomUUID()),
            canvasId: item.version.canvasId,
            versionId: item.version.versionId,
            sequence: item.version.sequence,
            displayName: item.version.definition.title,
            scope: "whole-canvas",
          },
        ],
      };
      unconfirmedChoiceSendsRef.current.set(key, attempt);
    }
    const sent = await queueMobileMessage({
      transport,
      scope: { mode, threadId },
      messageId: attempt.messageId,
      prompt: attempt.prompt,
      canvasSelections: attempt.canvasSelections,
    });
    if (sent.status === "queued") {
      unconfirmedChoiceSendsRef.current.delete(key);
      props.onChoiceSent?.();
      return { status: "sent" };
    }
    if (sent.status === "refused") {
      return { status: "refused", message: sent.message };
    }
    return {
      status: "refused",
      message: "This computer did not confirm your answer. Try again.",
    };
  };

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
        const provenanceMatches =
          item.version.definition.provenance.mode === mode &&
          String(item.version.definition.provenance.threadId) === String(threadId);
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
                canMutate={props.canMutate && provenanceMatches}
                canvasId={item.canvasId}
                expectedSequence={0}
                inline
                key={`${String(block.blockId)}:${String(item.version.versionId)}`}
                onSendInlineChoice={
                  props.canMutate && provenanceMatches
                    ? (targetBlock, response) => sendInlineChoice(item, targetBlock, response)
                    : undefined
                }
                readOnlyReason={
                  !provenanceMatches
                    ? "Open this Canvas in its owning thread to answer."
                    : !props.canMutate
                      ? "This session cannot send answers to this thread."
                      : undefined
                }
                threadLabel={MODE_THREAD_LABELS[mode]}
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
