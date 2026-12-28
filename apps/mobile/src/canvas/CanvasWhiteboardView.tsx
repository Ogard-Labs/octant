import { CanvasPicture } from "./CanvasFullScreen";
import { StyleSheet, View } from "react-native";
import type { CanvasWhiteboardBlock, CanvasWhiteboardTone } from "@octant/contracts";
import {
  layoutCanvasWhiteboard,
  whiteboardOutline,
  WHITEBOARD_TYPE,
  type WhiteboardPictureWords,
} from "@octant/domain";
import { radii, space, useTheme } from "../../design-system";
import { ListRow, ListSection } from "../ui/NativeChrome";
import { Text } from "../ui/Text";
import { t } from "../language/translate";

/** Below this scale a note's words are too small to read, so only its tile is drawn. */
const MIN_WORDS_SCALE = 0.45;

/**
 * A whiteboard on the phone: the board drawn to the screen's width from the
 * same layout the desktop uses (sections, connectors, notes, and shapes as
 * native views), then the board as a list, section by section, so every word
 * reads at the phone's own text size. A picture the board places is drawn as
 * its frame, and the list reads it as its image block's alt text.
 */
export function CanvasWhiteboardView(props: {
  readonly block: CanvasWhiteboardBlock;
  /** The alt text of each picture the board places, by its image block. */
  readonly pictures?: WhiteboardPictureWords;
}) {
  const { colors } = useTheme();
  const layout = layoutCanvasWhiteboard(props.block);
  const outline = whiteboardOutline(props.block, props.pictures);
  const { bounds } = layout;
  const draw = (width: number) => {
    const scale = width / Math.max(1, bounds.width);
    const ink = (tone: CanvasWhiteboardTone | undefined): string =>
      tone === "accent"
        ? colors.accent
        : tone === "success"
          ? colors.success
          : tone === "danger"
            ? colors.danger
            : colors.textSecondary;
    const x = (value: number) => (value - bounds.x) * scale;
    const y = (value: number) => (value - bounds.y) * scale;
    // Pictures draw first, below connectors and notes, so a picture never
    // covers a note.
    const itemView = ({ item, box, lines, role }: (typeof layout.items)[number]) => {
      const tone = item.type === "note" || item.type === "shape" ? item.tone : undefined;
      const note = item.type === "note";
      const picture = item.type === "image";
      return (
        <View
          key={`item-${String(item.itemId)}`}
          style={[
            styles.item,
            {
              left: x(box.x),
              top: y(box.y),
              width: box.width * scale,
              height: box.height * scale,
              borderRadius:
                item.type === "shape" && item.shape === "ellipse"
                  ? (Math.min(box.width, box.height) * scale) / 2
                  : radii.xs,
              borderWidth: item.type === "text" ? 0 : 1,
              borderColor: note || picture ? colors.separator : ink(tone),
              backgroundColor: note || picture ? colors.surfaceElevated : "transparent",
              padding: item.type === "text" ? 0 : 4 * scale + 2,
              justifyContent: item.type === "shape" ? "center" : "flex-start",
            },
          ]}
        >
          {note && tone !== undefined && tone !== "neutral" ? (
            <View
              style={[StyleSheet.absoluteFill, { backgroundColor: ink(tone), opacity: 0.16 }]}
            />
          ) : null}
          {scale < MIN_WORDS_SCALE ? null : (
            <Text
              numberOfLines={lines.length}
              style={{
                color: colors.textPrimary,
                fontSize: WHITEBOARD_TYPE[role].fontSize * scale,
                lineHeight: WHITEBOARD_TYPE[role].lineHeight * scale,
                textAlign: item.type === "shape" ? "center" : "left",
                fontWeight: role === "title" ? "600" : "400",
              }}
            >
              {lines.join("\n")}
            </Text>
          )}
        </View>
      );
    };
    return (
      <View
        accessibilityLabel={t`${props.block.title ?? t("Whiteboard")}, drawn`}
        style={[
          styles.picture,
          {
            height: scale === 0 ? 0 : bounds.height * scale,
            borderColor: colors.separator,
            backgroundColor: colors.surface,
          },
        ]}
      >
        {scale === 0
          ? null
          : [
              ...layout.sections.map(({ section, box }) => (
                <View
                  key={`section-${String(section.sectionId)}`}
                  style={[
                    styles.section,
                    {
                      left: x(box.x),
                      top: y(box.y),
                      width: box.width * scale,
                      height: box.height * scale,
                      borderColor: ink(section.tone),
                    },
                  ]}
                />
              )),
              ...layout.items.filter((placed) => placed.item.type === "image").map(itemView),
              ...layout.connectors.map(({ connector, from, to }) => {
                const length = Math.hypot(to.x - from.x, to.y - from.y) * scale;
                const angle = Math.atan2(to.y - from.y, to.x - from.x);
                return (
                  <View
                    key={`connector-${String(connector.connectorId)}`}
                    style={[
                      styles.connector,
                      {
                        left: (x(from.x) + x(to.x)) / 2 - length / 2,
                        top: (y(from.y) + y(to.y)) / 2,
                        width: length,
                        backgroundColor: colors.textSecondary,
                        transform: [{ rotate: `${String(angle)}rad` }],
                      },
                    ]}
                  />
                );
              }),
              ...layout.items.filter((placed) => placed.item.type !== "image").map(itemView),
            ]}
      </View>
    );
  };
  return (
    <View style={styles.wrap}>
      <CanvasPicture
        blockId={props.block.blockId}
        title={props.block.title ?? t("Whiteboard")}
        width={Math.max(1, bounds.width)}
        height={Math.max(1, bounds.height)}
        draw={draw}
      />
      {outline.groups.map((group) => (
        <ListSection
          key={group.sectionId ?? "loose"}
          title={group.label ?? t("Elsewhere on the board")}
        >
          {group.entries.length === 0 ? (
            <ListRow icon="square-outline" label={t("No notes yet")} last />
          ) : (
            group.entries.map((entry, index) => (
              <ListRow
                icon="document-text-outline"
                key={index}
                label={entry}
                last={index === group.entries.length - 1}
              />
            ))
          )}
        </ListSection>
      ))}
      {outline.links.length === 0 ? null : (
        <ListSection title={t("Connections")}>
          {outline.links.map((link, index) => (
            <ListRow
              icon="git-commit-outline"
              key={index}
              label={link}
              last={index === outline.links.length - 1}
            />
          ))}
        </ListSection>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    width: "100%",
    maxWidth: 720,
    alignSelf: "center",
    gap: space.sm,
  },
  picture: {
    width: "100%",
    overflow: "hidden",
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.md,
  },
  section: {
    position: "absolute",
    borderWidth: 1,
    borderRadius: radii.sm,
    opacity: 0.6,
  },
  connector: {
    position: "absolute",
    height: 1,
  },
  item: {
    position: "absolute",
    overflow: "hidden",
  },
});
