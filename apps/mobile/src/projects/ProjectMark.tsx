import { memo, useMemo } from "react";
import { Image, PixelRatio, View } from "react-native";
import { fallbackProjectMarkLook, type ProjectMarkLook } from "@octant/domain/project-mark-policy";
import { radii, useTheme } from "../../design-system";
import { Icon } from "../ui/Icon";
import { landscapePaints, landscapePieces } from "./landscape";

/**
 * A Project's mark, the one the desktop draws: the picture its folder has, or
 * a small landscape in its colour. A thread with no Project has a plain glyph.
 * It is decoration; the Project's name is in the row or in what it says aloud.
 */
export const ProjectMark = memo(function ProjectMark(props: {
  readonly projectId: string | undefined;
  readonly look?: ProjectMarkLook | undefined;
  /** The Project's own picture, as a data address. */
  readonly picture?: string | undefined;
  readonly size: number;
  /** Named apart, so a picture and the landscape it stands for are never mistaken. */
  readonly testID?: string | undefined;
  readonly markTestID?: string | undefined;
}) {
  const { colors } = useTheme();
  const { size, projectId, look: given } = props;
  const drawing = useMemo(() => {
    if (projectId === undefined) return undefined;
    const look = given ?? fallbackProjectMarkLook(projectId);
    const paints = landscapePaints(look);
    // Every edge on a whole pixel of the screen, so the sun stays square.
    const at = (sixteenths: number) => PixelRatio.roundToNearestPixel((sixteenths * size) / 16);
    return {
      sky: paints.sky,
      pieces: landscapePieces(look.scene).map((piece) => ({
        position: "absolute" as const,
        left: at(piece.left),
        top: at(piece.top),
        width: at(piece.left + piece.width) - at(piece.left),
        height: at(piece.top + piece.height) - at(piece.top),
        backgroundColor: paints[piece.paint],
      })),
    };
  }, [given, projectId, size]);
  const frame = { width: size, height: size, borderRadius: size >= 28 ? 7 : radii.xs };
  if (props.picture !== undefined)
    return (
      <Image
        accessibilityIgnoresInvertColors
        resizeMode="contain"
        source={{ uri: props.picture }}
        style={frame}
        testID={props.testID}
      />
    );
  if (drawing === undefined)
    return (
      <View style={[frame, { alignItems: "center", justifyContent: "center" }]}>
        <Icon
          color={colors.textTertiary}
          name="chatbubble-outline"
          size={Math.min(20, Math.round(size * 0.8))}
        />
      </View>
    );
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[frame, { overflow: "hidden", backgroundColor: drawing.sky }]}
      testID={props.markTestID}
    >
      {drawing.pieces.map((piece, index) => (
        <View key={index} style={piece} />
      ))}
    </View>
  );
});
