import type { GroundPicture, ThemeColors, ThemeScheme } from "../../design-system";
import { MOBILE_COPY } from "../copy";
import { BackgroundSwatch } from "./BackgroundSwatch";
import { LookTile } from "./LookTile";
import { BACKGROUND_OPTIONS } from "./lookOptions";
import { TileGrid } from "./TileGrid";

/**
 * Every background as a small picture of itself in the theme's colours, the
 * same on the Appearance page and in the theme editor.
 */
export function BackgroundTiles(props: {
  readonly selected: GroundPicture;
  readonly onSelect: (picture: GroundPicture) => void;
  readonly colors: ThemeColors;
  readonly scheme: ThemeScheme;
  /** Offers the person's own photo last, with the one kept when there is one. */
  readonly photo?: { readonly uri: string | undefined };
  /** Each tile's test ID starts with this, then its background's name. */
  readonly testIDPrefix: string;
  readonly testID?: string;
}) {
  const { colors, scheme } = props;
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
      <BackgroundSwatch colors={colors} photoUri={props.photo?.uri} picture={id} scheme={scheme} />
    </LookTile>
  );
  return (
    <TileGrid least={76} {...(props.testID === undefined ? {} : { testID: props.testID })}>
      {(width) => (
        <>
          {BACKGROUND_OPTIONS.map((option) => tile(width, option.id, option.label))}
          {props.photo === undefined
            ? null
            : tile(width, "custom", MOBILE_COPY.backgroundPictureCustom)}
        </>
      )}
    </TileGrid>
  );
}
