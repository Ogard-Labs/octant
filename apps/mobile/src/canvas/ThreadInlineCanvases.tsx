import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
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
import type { CanvasThreadReferenceCard } from "@octant/contracts/canvas-cards";
import { isCompactInlineChoice } from "@octant/domain";
import { radii, space, typography, useTheme } from "../../design-system";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { Icon } from "../ui/Icon";
import { Text } from "../ui/Text";
import { formatMobileCanvasChoiceMessage } from "./canvasChoiceState";
import { InlineCanvasBlock, type StoppedVisuals } from "./InlineCanvasBlock";
import { InlineChoiceQuickReply, type InlineChoiceSendResult } from "./InlineChoiceQuickReply";
import { t } from "../language/translate";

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
  chat: t("the Chat thread"),
  work: t("the Work thread"),
  code: t("the Code thread"),
};

interface InlineSettings {
  readonly transport: MobileRemoteTransport;
  readonly origin: string | undefined;
  readonly mode: MobileInboxMode;
  readonly threadId: string;
  readonly canMutate: boolean;
  readonly onOpenCanvases: (canvasId: string) => void;
  readonly focusVisualId?: string | undefined;
  readonly onVisualOffset?: ((offset: number) => void) | undefined;
}
type InlineTurn = { readonly id: string; readonly startedAt: string };
type CardsByTurn = Map<string | undefined, CanvasThreadReferenceCard[]>;

const InlineContext = createContext<
  | {
      readonly settings: InlineSettings;
      readonly cards: CardsByTurn;
      readonly stoppedVisuals: RefObject<StoppedVisuals>;
      readonly sendInlineChoice: (
        item: LoadedInlineCanvas,
        block: CanvasChoiceBlock,
        response: QuestionnaireResponse,
      ) => Promise<InlineChoiceSendResult>;
    }
  | undefined
>(undefined);

/** A recorded turn is authoritative. A rewound or unloaded turn never
 * hands its visual to another turn or to the footer. Older hosts may
 * provide a search target or only a creation time. */
function placeInlineCards(
  turns: readonly InlineTurn[],
  cards: readonly CanvasThreadReferenceCard[],
  focusTurnId?: string,
  focusVisualId?: string,
): CardsByTurn {
  const placed: CardsByTurn = new Map();
  for (const card of [...cards].sort((a, b) =>
    (a.canvasCreatedAt ?? "").localeCompare(b.canvasCreatedAt ?? ""),
  )) {
    if (card.presentation !== "inline") continue;
    const created = Date.parse(card.canvasCreatedAt ?? "");
    if (card.visualTurnId === null) continue;
    const turnId =
      card.visualTurnId ??
      (card.canvasId === focusVisualId && focusTurnId !== undefined
        ? focusTurnId
        : turns.findLast((turn) => Date.parse(turn.startedAt) <= created)?.id);
    // A dated visual preceding the loaded turns belongs on an earlier
    // transcript page. Avoid launching all its WebViews in the footer.
    if (turnId === undefined && Number.isFinite(created) && turns.length > 0) continue;
    const group = placed.get(turnId) ?? [];
    if (turnId === undefined && group.length >= 6) continue;
    group.push(card);
    placed.set(turnId, group);
  }
  return placed;
}

/** List once per thread. The virtualized rows load only their own visuals. */
export function ThreadInlineCanvases(
  props: Omit<InlineSettings, "transport"> & {
    readonly transport: MobileRemoteTransport | undefined;
    readonly turns?: readonly InlineTurn[];
    readonly focusTurnId?: string | undefined;
    readonly children?: ReactNode;
    readonly projectId: string | null | undefined;
    readonly refreshKey?: string | number | undefined;
    readonly onChoiceSent?: (() => void) | undefined;
  },
) {
  const [listed, setListed] = useState<readonly CanvasThreadReferenceCard[]>([]);
  const cards = useMemo(
    () => placeInlineCards(props.turns ?? [], listed, props.focusTurnId, props.focusVisualId),
    [props.turns, listed, props.focusTurnId, props.focusVisualId],
  );
  const unconfirmedChoiceSendsRef = useRef(new Map<string, UnconfirmedInlineChoiceSend>());
  // Virtualized rows can unmount while this thread stays open. Keep only the
  // stop or failure, never the page or its single-use ticket.
  const stoppedVisuals = useRef<StoppedVisuals>(new Map());
  const { transport, mode, threadId, projectId, refreshKey } = props;

  useEffect(() => {
    unconfirmedChoiceSendsRef.current.clear();
    setListed([]);
  }, [mode, threadId, transport]);

  useEffect(() => {
    if (transport === undefined) return;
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
        setListed(listed.cards);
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
    if (transport === undefined)
      return { status: "refused", message: t("Reconnect to send your answer.") };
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
      message: t("This computer did not confirm your answer. Try again."),
    };
  };

  return (
    <InlineContext.Provider
      value={
        transport === undefined
          ? undefined
          : { settings: { ...props, transport }, cards, stoppedVisuals, sendInlineChoice }
      }
    >
      {props.children ?? <ThreadCanvasSlot />}
    </InlineContext.Provider>
  );
}

/** Undated cards from older hosts remain available at the foot of the thread. */
export function ThreadCanvasSlot({ turnId }: { readonly turnId?: string }) {
  const current = useContext(InlineContext);
  const [top, setTop] = useState<number>();
  const [offset, setOffset] = useState<number>();
  const cards = current?.cards.get(turnId);
  const focused = cards?.some((card) => card.canvasId === current?.settings.focusVisualId) === true;
  const onVisualOffset = current?.settings.onVisualOffset;
  useEffect(() => {
    if (focused && top !== undefined && offset !== undefined) onVisualOffset?.(top + offset);
  }, [focused, offset, top, onVisualOffset]);
  if (!current || !cards) return null;
  return (
    <View
      onLayout={focused ? (event) => setTop(event.nativeEvent.layout.y) : undefined}
      style={styles.stack}
      testID="mobile-thread-inline-canvases"
    >
      {cards.map((card) => (
        <ThreadCanvasItem
          key={String(card.canvasId)}
          card={card}
          current={current}
          onOffset={card.canvasId === current.settings.focusVisualId ? setOffset : undefined}
        />
      ))}
    </View>
  );
}

function ThreadCanvasItem({
  card,
  current,
  onOffset,
}: {
  readonly card: CanvasThreadReferenceCard;
  readonly current: NonNullable<React.ContextType<typeof InlineContext>>;
  readonly onOffset: ((offset: number) => void) | undefined;
}) {
  const { colors } = useTheme();
  const { settings: props, sendInlineChoice } = current;
  const { mode, threadId, transport } = props;
  const [version, setVersion] = useState<CanvasVersion>();
  const canvasId = String(card.canvasId);
  useEffect(() => {
    const controller = new AbortController();
    void loadMobileCanvas(transport, canvasId, undefined, controller.signal)
      .then((outcome) => {
        if (!controller.signal.aborted)
          setVersion(outcome.kind === "ready" ? outcome.version : undefined);
      })
      .catch(() => {
        if (!controller.signal.aborted) setVersion(undefined);
      });
    return () => controller.abort();
  }, [transport, canvasId, card]);
  if (!version) return null;
  const item = { canvasId, version, title: card.title };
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
    <View
      onLayout={onOffset ? (event) => onOffset(event.nativeEvent.layout.y) : undefined}
      testID={onOffset ? "mobile-focused-visual" : undefined}
      style={[
        styles.item,
        onOffset && { borderColor: colors.accent, borderWidth: 2, borderRadius: radii.md },
      ]}
    >
      {designBlocks.map((block) => (
        <InlineCanvasBlock
          autoLoad
          block={block}
          canvasId={item.canvasId}
          chromeless
          key={`${String(block.blockId)}:${String(item.version.versionId)}`}
          origin={props.origin}
          stoppedVisuals={current.stoppedVisuals}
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
              ? t("Open this artifact in its owning thread to answer.")
              : !props.canMutate
                ? t("This session cannot send answers to this thread.")
                : undefined
          }
          threadLabel={MODE_THREAD_LABELS[mode]}
          transport={transport}
        />
      ))}
      {designBlocks.length === 0 && compactChoices.length === 0 ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => props.onOpenCanvases(String(item.canvasId))}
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
