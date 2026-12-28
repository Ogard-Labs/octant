import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ActivityIndicator, Image, Pressable, StyleSheet, View } from "react-native";
import { loadMobileCanvasHtmlFile, type MobileRemoteTransport } from "@octant/client-runtime";
import {
  decodeCanvasId,
  decodeCanvasVersionId,
  type CanvasBlock,
  type CanvasDeckBlock,
} from "@octant/contracts";
import { canvasDeckSlideBlocks, canvasDeckSlideTitle } from "@octant/domain";
import { radii, space, typography, useTheme } from "../../design-system";
import { MOBILE_COPY } from "../copy";
import { ToolButton } from "../ui/ToolButton";
import { ZoomImage } from "./CanvasFullScreen";
import { useCanvasSelection } from "./canvasReadingPlace";
import { Text } from "../ui/Text";
import { t, tShared } from "../language/translate";

/** A slide's picture as the host drew it, or why the phone shows its text instead. */
type SlidePicture =
  | { readonly kind: "loading" }
  | { readonly kind: "drawn"; readonly uri: string }
  | { readonly kind: "unavailable"; readonly reason: string };

/**
 * A deck as its slides, one at a time, stepped with Previous and Next. Each
 * slide is the picture the computer draws of it, as its PNG export and
 * Present draw it, finished and in the Canvas's look; the phone asks for a
 * slide when it is shown and keeps it while the deck is open. Where the
 * computer cannot draw (it has no browser, or the session is not allowed to
 * read the Canvas), the slide is its title and takeaway with its block as the
 * phone draws blocks. The deck it reads holds the presenter's notes, which
 * it does not show.
 */
export function CanvasDeckView(props: {
  readonly deck: CanvasDeckBlock;
  readonly blocks: ReadonlyArray<CanvasBlock>;
  readonly canvasId: string;
  readonly versionId: string;
  readonly transport: MobileRemoteTransport;
  /** Draws a slide's block as the phone draws it in the Canvas. */
  readonly renderBlock: (block: CanvasBlock) => ReactNode;
}) {
  const { colors, scheme } = useTheme();
  const { deck, blocks, canvasId, versionId, transport } = props;
  const entries = useMemo(() => canvasDeckSlideBlocks(deck, blocks), [deck, blocks]);
  const [slide, select] = useCanvasSelection(
    `slide:${deck.blockId}`,
    entries[0]?.slide.slideId ?? "",
  );
  const [expanded, setExpanded] = useState(false);
  const goTo = (index: number) => {
    const item = entries[index];
    if (item !== undefined) select(item.slide.slideId);
  };
  const [pictures, setPictures] = useState<ReadonlyMap<string, SlidePicture>>(new Map());
  // The slides already asked for, by version and the scheme they were drawn in.
  const asked = useRef(new Set<string>());
  const count = entries.length;
  const position = Math.max(
    0,
    entries.findIndex((item) => item.slide.slideId === slide),
  );
  const entry = entries[position];
  const slideNodeId = entry?.slide.slideId;
  const deckId = String(deck.blockId);
  const pictureKey =
    slideNodeId === undefined ? undefined : `${versionId}:${scheme}:${String(slideNodeId)}`;

  useEffect(() => {
    if (slideNodeId === undefined || pictureKey === undefined) return;
    if (asked.current.has(pictureKey)) return;
    asked.current.add(pictureKey);
    const controller = new AbortController();
    let settled = false;
    setPictures((current) => new Map(current).set(pictureKey, { kind: "loading" }));
    const settle = (picture: SlidePicture) => {
      if (controller.signal.aborted) return;
      settled = true;
      setPictures((current) => new Map(current).set(pictureKey, picture));
    };
    void loadMobileCanvasHtmlFile(
      transport,
      {
        schemaVersion: 1,
        kind: "canvas-html-file",
        canvasId: decodeCanvasId(canvasId),
        versionId: decodeCanvasVersionId(versionId),
        form: "slide-png",
        slide: { deckBlockId: deck.blockId, slideId: slideNodeId },
        frameTheme: {
          scheme,
          tokens: [
            ["--oct-bg", colors.surface],
            ["--oct-fg", colors.textPrimary],
            ["--oct-muted", colors.textSecondary],
            ["--oct-accent", colors.accent],
            ["--oct-border", colors.hairlineStrong],
          ],
        },
      },
      controller.signal,
    )
      .then((result) => {
        settle(
          result.kind === "ready-binary" && result.mimeType === "image/png"
            ? { kind: "drawn", uri: `data:image/png;base64,${result.base64}` }
            : {
                kind: "unavailable",
                reason:
                  result.kind === "refused"
                    ? result.message
                    : t("The computer answered with something other than a slide."),
              },
        );
      })
      .catch(() => {
        settle({ kind: "unavailable", reason: t("Could not load this slide from the computer.") });
      });
    return () => {
      controller.abort();
      if (settled) return;
      // A slide left before its picture arrived is asked for again on return.
      asked.current.delete(pictureKey);
      setPictures((current) => {
        const next = new Map(current);
        next.delete(pictureKey);
        return next;
      });
    };
  }, [
    canvasId,
    colors.accent,
    colors.hairlineStrong,
    colors.surface,
    colors.textPrimary,
    colors.textSecondary,
    deck.blockId,
    pictureKey,
    scheme,
    slideNodeId,
    transport,
    versionId,
  ]);

  if (entry === undefined || pictureKey === undefined) {
    return (
      <View style={styles.deck} testID={`mobile-canvas-deck-${deckId}`}>
        <Text style={[styles.deckTitle, { color: colors.textStrong }]}>{deck.title}</Text>
        <Text style={[styles.note, { color: colors.textSecondary }]}>
          {MOBILE_COPY.canvasDeckEmpty}
        </Text>
      </View>
    );
  }
  const name = tShared(canvasDeckSlideTitle(entry, position + 1));
  const picture = pictures.get(pictureKey) ?? { kind: "loading" as const };
  return (
    <View style={styles.deck} testID={`mobile-canvas-deck-${deckId}`}>
      <View style={styles.head}>
        <Text numberOfLines={1} style={[styles.deckTitle, { color: colors.textStrong }]}>
          {deck.title}
        </Text>
        <Text
          style={[styles.position, { color: colors.textSecondary }]}
          testID={`mobile-canvas-deck-position-${deckId}`}
        >
          {MOBILE_COPY.canvasDeckPosition(position + 1, count)}
        </Text>
      </View>
      {picture.kind === "unavailable" ? (
        <SlideText
          block={entry.block}
          footer={deck.footer}
          header={deck.header}
          name={name}
          reason={picture.reason}
          renderBlock={props.renderBlock}
          takeaway={entry.slide.takeaway}
          testID={`mobile-canvas-deck-text-${deckId}`}
        />
      ) : (
        <View
          accessibilityLabel={name}
          style={[
            styles.slide,
            { backgroundColor: colors.instrumentWell, borderColor: colors.hairline },
          ]}
          testID={`mobile-canvas-deck-slide-${deckId}`}
        >
          {picture.kind === "drawn" ? (
            <Pressable
              style={styles.picture}
              accessibilityRole="button"
              accessibilityLabel={t`Full screen · ${name}`}
              onPress={() => setExpanded(true)}
            >
              <Image
                resizeMode="contain"
                source={{ uri: picture.uri }}
                style={styles.picture}
                testID={`mobile-canvas-deck-picture-${deckId}`}
              />
            </Pressable>
          ) : (
            <ActivityIndicator color={colors.accent} size="small" />
          )}
        </View>
      )}
      {picture.kind === "drawn" && expanded ? (
        <ZoomImage
          blockId={`deck:${deckId}:${entry.slide.slideId}`}
          uri={picture.uri}
          title={name}
          onClose={() => setExpanded(false)}
        />
      ) : null}
      <View style={styles.nav}>
        <ToolButton
          disabled={position === 0}
          label={MOBILE_COPY.canvasDeckPrevious}
          onPress={() => goTo(position - 1)}
          testID={`mobile-canvas-deck-previous-${deckId}`}
        />
        <Text numberOfLines={1} style={[styles.name, { color: colors.textPrimary }]}>
          {name}
        </Text>
        <ToolButton
          disabled={position >= count - 1}
          label={MOBILE_COPY.canvasDeckNext}
          onPress={() => goTo(position + 1)}
          testID={`mobile-canvas-deck-next-${deckId}`}
        />
      </View>
      {picture.kind === "drawn" ? (
        <ToolButton
          label={t("Full screen")}
          onPress={() => setExpanded(true)}
          testID={`mobile-canvas-deck-full-${deckId}`}
        />
      ) : null}
    </View>
  );
}

/** A slide the computer could not draw: its words, with its block as the phone draws it. */
function SlideText(props: {
  readonly name: string;
  readonly header: string | undefined;
  readonly footer: string | undefined;
  readonly takeaway: string | undefined;
  readonly block: CanvasBlock;
  readonly reason: string;
  readonly renderBlock: (block: CanvasBlock) => ReactNode;
  readonly testID: string;
}) {
  const { colors } = useTheme();
  return (
    <View style={[styles.sheet, { borderColor: colors.hairline }]} testID={props.testID}>
      {props.header === undefined ? null : (
        <Text style={[styles.note, { color: colors.textTertiary }]}>{props.header}</Text>
      )}
      <Text style={[styles.slideTitle, { color: colors.textStrong }]}>{props.name}</Text>
      {props.renderBlock(props.block)}
      {props.takeaway === undefined ? null : (
        <Text style={[styles.takeaway, { color: colors.textPrimary }]}>{props.takeaway}</Text>
      )}
      {props.footer === undefined ? null : (
        <Text style={[styles.note, { color: colors.textTertiary }]}>{props.footer}</Text>
      )}
      <Text style={[styles.note, { color: colors.textSecondary }]}>{tShared(props.reason)}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  deck: { paddingHorizontal: space.md, gap: space.sm },
  head: {
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "space-between",
    gap: space.sm,
  },
  deckTitle: { flexShrink: 1, fontSize: typography.body.fontSize, fontWeight: "600" },
  position: { fontSize: typography.caption.fontSize, fontVariant: ["tabular-nums"] },
  // A slide keeps its 16:9 shape at the phone's width.
  slide: {
    width: "100%",
    aspectRatio: 16 / 9,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radii.sm,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
  },
  picture: { width: "100%", height: "100%" },
  sheet: {
    gap: space.xs,
    paddingVertical: space.sm,
    borderRadius: radii.sm,
    borderWidth: StyleSheet.hairlineWidth,
  },
  slideTitle: {
    paddingHorizontal: space.sm,
    fontSize: typography.title.fontSize,
    fontWeight: typography.title.fontWeight,
  },
  takeaway: { paddingHorizontal: space.sm, fontSize: typography.body.fontSize },
  note: { paddingHorizontal: space.sm, fontSize: typography.caption.fontSize, lineHeight: 18 },
  nav: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  name: { flex: 1, textAlign: "center", fontSize: typography.caption.fontSize },
});
