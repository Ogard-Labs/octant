import { StyleSheet, View } from "react-native";
import {
  space,
  typography,
  useTheme,
  type GroundPicture,
  type ThemeColors,
  type ThemeScheme,
} from "../../design-system";
import { MOBILE_COPY } from "../copy";
import { Text } from "../ui/Text";
import { BackgroundSwatch } from "./BackgroundSwatch";
import { LookTile } from "./LookTile";
import { MORE_BACKGROUND_OPTIONS, SCENERY_OPTIONS } from "./lookOptions";
import { TileGrid } from "./TileGrid";

/**
 * Every background as a small picture of itself in the theme's colours, the
 * same on the Appearance page and in the theme editor: the landscapes, no
 * picture and the person's own first, and then the patterns and pictures.
 */
export function BackgroundTiles(props: {
  readonly selected: GroundPicture;
  readonly onSelect: (picture: GroundPicture) => void;
  readonly colors: ThemeColors;
  readonly scheme: ThemeScheme;
  /** Whether the landscapes are in greys. */
  readonly mono: boolean;
  /** Offers the person's own photo after them, with the one kept when there is one. */
  readonly photo?: { readonly uri: string | undefined };
  /** Each tile's test ID starts with this, then its background's name. */
  readonly testIDPrefix: string;
  readonly testID?: string;
}) {
  const { colors, mono, scheme } = props;
  const words = useTheme().colors;
  const tile = (width: number, id: GroundPicture, label: string) => (
    <LookTile
      height={54}
      key={id}
      label={label}
      onPress={() => props.onSelect(id)}
      selected={props.selected === id}
      testID={`${props.testIDPrefix}${id}`}
      width={width}
    >
      <BackgroundSwatch
        colors={colors}
        mono={mono}
        photoUri={props.photo?.uri}
        picture={id}
        scheme={scheme}
        width={width}
      />
    </LookTile>
  );
  return (
    <View style={styles.both} testID={props.testID}>
      <TileGrid accessibilityLabel={MOBILE_COPY.backgroundSectionTitle} least={LEAST}>
        {(width) => (
          <>
            {SCENERY_OPTIONS.map((option) => tile(width, option.id, option.label))}
            {props.photo === undefined
              ? null
              : tile(width, "custom", MOBILE_COPY.backgroundPictureCustom)}
          </>
        )}
      </TileGrid>
      <View style={styles.more}>
        <Text accessibilityRole="header" style={[styles.title, { color: words.textSecondary }]}>
          {MOBILE_COPY.backgroundMoreTitle}
        </Text>
        <Text style={[styles.help, { color: words.textTertiary }]}>
          {MOBILE_COPY.backgroundMoreHelp}
        </Text>
        <TileGrid accessibilityLabel={MOBILE_COPY.backgroundMoreTitle} least={LEAST}>
          {(width) => MORE_BACKGROUND_OPTIONS.map((option) => tile(width, option.id, option.label))}
        </TileGrid>
      </View>
    </View>
  );
}

const LEAST = 76;
const styles = StyleSheet.create({
  both: { gap: space.lg },
  more: { gap: space.xs },
  title: { ...typography.section, paddingHorizontal: 4 },
  help: {
    paddingHorizontal: 4,
    fontSize: typography.meta.fontSize,
    lineHeight: typography.meta.lineHeight,
    marginBottom: space.xs,
  },
});
