import { useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";
import type { EdgeInsets } from "react-native-safe-area-context";
import { Text } from "../ui/Text";
import { radii, typography, useTheme, withAlpha } from "../../design-system";
import { MOBILE_COPY } from "../copy";
import { Icon } from "../ui/Icon";
import { LiquidGlassGroup, LiquidGlassSurface } from "../ui/LiquidGlassSurface";
import { MoreMenu, type MoreMenuSection } from "../ui/MoreMenu";
import { PointerHover } from "../ui/PointerHover";
import { StatusArea } from "../ui/StatusArea";
import type { MobileIconName } from "../ui/symbols";
import { columnFoot, controlsColumn, headRoom } from "./columns";
import type { ScreenHeaderAction } from "./ScreenHeader";
import { orderedPlaces, type Destination, type MobilePlaceId } from "./places";
import { SceneryBeside } from "./scene";
import { StageTopTone } from "./stageTop";

/**
 * Below this window height (a phone on its side) the buttons draw smaller and
 * closer: at their full size New, More, a thread's own action and the four
 * places need 386 points, and the column pushed Settings off a 390-point
 * screen.
 */
const SHORT_WINDOW_HEIGHT = 480;

/**
 * Room for iPhone Duo's status items in the side strip until the system says
 * how much they take: the clock and battery under a Live Activity.
 */
const STATUS_ITEMS_HEIGHT = 216;

export interface PadControlsProps {
  readonly topInset: number;
  readonly insets: EdgeInsets;
  readonly activePlace: MobilePlaceId;
  readonly rail: ReadonlyArray<Destination> | undefined;
  readonly inboxCount: number;
  readonly onSelectPlace: (place: Destination) => void;
  readonly onNewThread: () => void;
  readonly newDisabled: boolean;
  readonly moreSections: ReadonlyArray<MoreMenuSection>;
  /** The open page's everyday action, one tap away under More. */
  readonly prominentAction?: ScreenHeaderAction | undefined;
  /**
   * A paired computer reconnecting or needing attention, or none paired yet:
   * a dot on Settings, where the computers are, in place of a sidebar row.
   */
  readonly settingsNotice?: { readonly label: string; readonly tone: string } | undefined;
  /** Lets the workbench's full-bleed ground extend cleanly behind the trailing controls. */
  readonly backgroundVisible?: boolean | undefined;
  /** The inspector stands between the stage and the controls. */
  readonly besideInspector?: boolean | undefined;
}

/**
 * The workbench's controls in one trailing column on the stage's own ground,
 * with no rail or border: New and More round buttons at the top (with the open
 * page's everyday action under them), and the chosen destinations in one
 * vertical Liquid Glass capsule at the foot. The sidebar keeps
 * only the list and its filters and search; with the places, the tools and
 * the search stacked above it, the list started a third of the way down an
 * iPad. Home is the stage itself while no thread is open, so it has no button.
 * On iPhone Duo held sideways they stand in the strip under the clock.
 */
export function PadControls(props: PadControlsProps) {
  const { accentStyle, colors, increasedContrast, reduceTransparency, scheme } = useTheme();
  const short = useWindowDimensions().height < SHORT_WINDOW_HEIGHT;
  // A press still reaches 44 points through each button's slop.
  const roundSize = short ? 40 : 48;
  const placeSize = short ? 40 : 44;
  const gap = short ? 4 : 6;
  const { inStrip, overStage, width, paddingRight } = controlsColumn(
    props.insets,
    props.besideInspector,
  );
  const [statusItems, setStatusItems] = useState(STATUS_ITEMS_HEIGHT);
  const paddingTop = inStrip ? statusItems : headRoom(props.topInset, roundSize);
  const paddingBottom = columnFoot(props.insets.bottom);
  const transparentGround = props.backgroundVisible === true;
  // Over anything but a picture they stand on the workbench's own ground.
  const columnBackground = transparentGround
    ? reduceTransparency
      ? colors.stageVeilDense
      : colors.stageVeil
    : "transparent";
  const styles = useMemo(
    () =>
      StyleSheet.create({
        column: {
          width,
          paddingRight,
          backgroundColor: columnBackground,
        },
        columnScroll: { flex: 1, marginLeft: -overStage },
        columnContent: {
          flexGrow: 1,
          paddingTop,
          paddingBottom,
          gap: short ? 8 : 12,
          alignItems: "center",
          justifyContent: "space-between",
        },
        top: { alignItems: "center", gap: short ? 8 : 12 },
        round: {
          width: roundSize,
          height: roundSize,
          borderRadius: roundSize / 2,
          alignItems: "center",
          justifyContent: "center",
        },
        pressed: { opacity: 0.6 },
        disabled: { opacity: 0.35 },
        capsule: {
          paddingVertical: gap,
          paddingHorizontal: gap,
          gap,
          alignItems: "center",
        },
        places: { gap, alignItems: "center" },
        place: {
          width: placeSize,
          height: placeSize,
          borderRadius: placeSize / 2,
          alignItems: "center",
          justifyContent: "center",
        },
        placeChosen: {
          backgroundColor:
            accentStyle === "mono" || increasedContrast
              ? scheme === "dark"
                ? withAlpha(colors.textPrimary, 0.14)
                : withAlpha(colors.ink, 0.08)
              : withAlpha(colors.accent, scheme === "dark" ? 0.18 : 0.12),
        },
        badge: {
          position: "absolute",
          top: 3,
          right: 1,
          minWidth: 17,
          height: 17,
          borderRadius: radii.pill,
          paddingHorizontal: 4,
          backgroundColor: colors.primary,
          alignItems: "center",
          justifyContent: "center",
        },
        badgeText: {
          color: colors.switchThumbOn,
          fontSize: typography.micro.fontSize,
          fontWeight: "700",
          fontVariant: ["tabular-nums"],
        },
        dot: {
          position: "absolute",
          top: 7,
          right: 7,
          width: 10,
          height: 10,
          borderRadius: radii.pill,
          borderWidth: 2,
          borderColor: transparentGround ? colors.surfaceElevatedSolid : colors.canvas,
        },
      }),
    [
      accentStyle,
      colors,
      columnBackground,
      gap,
      increasedContrast,
      overStage,
      paddingBottom,
      paddingRight,
      paddingTop,
      placeSize,
      roundSize,
      scheme,
      short,
      transparentGround,
      width,
    ],
  );

  const placeButton = (input: {
    readonly id: string;
    readonly label: string;
    readonly icon: MobileIconName;
    readonly chosenIcon: MobileIconName;
    readonly chosen: boolean;
    readonly badge?: number | undefined;
    readonly dot?: string | undefined;
    readonly spokenNote?: string | undefined;
    readonly testID: string;
    readonly onPress: () => void;
  }) => (
    <PointerHover effect="highlight" key={input.id} radius={placeSize / 2}>
      <Pressable
        accessibilityLabel={[
          input.label,
          input.badge === undefined || input.badge === 0 ? undefined : String(input.badge),
          input.spokenNote,
        ]
          .filter((part) => part !== undefined)
          .join(", ")}
        accessibilityRole="tab"
        aria-selected={input.chosen}
        accessibilityState={{ selected: input.chosen }}
        hitSlop={2}
        onPress={input.onPress}
        style={({ pressed }) => [
          styles.place,
          input.chosen ? styles.placeChosen : null,
          pressed && !input.chosen ? styles.pressed : null,
        ]}
        testID={input.testID}
      >
        {/* The system marks the chosen tab with its filled symbol. */}
        <Icon
          color={input.chosen ? colors.accent : colors.textPrimary}
          name={input.chosen ? input.chosenIcon : input.icon}
          size={21}
        />
        {input.badge === undefined || input.badge === 0 ? null : (
          <View style={styles.badge}>
            <Text allowFontScaling={false} style={styles.badgeText}>
              {input.badge > 99 ? "99+" : String(input.badge)}
            </Text>
          </View>
        )}
        {input.dot === undefined ? null : (
          <View
            style={[styles.dot, { backgroundColor: input.dot }]}
            testID={`${input.testID}-dot`}
          />
        )}
      </Pressable>
    </PointerHover>
  );
  const prominent = props.prominentAction;

  return (
    <View style={styles.column} testID="mobile-pad-controls">
      <SceneryBeside />
      <StageTopTone />
      {inStrip ? <StatusArea onHeight={setStatusItems} /> : null}
      <ScrollView
        bounces={false}
        contentContainerStyle={styles.columnContent}
        showsVerticalScrollIndicator={false}
        style={styles.columnScroll}
      >
        <LiquidGlassGroup style={styles.top}>
          <PointerHover effect="highlight" radius={roundSize / 2}>
            <LiquidGlassSurface interactive radius={roundSize / 2}>
              <Pressable
                accessibilityLabel={MOBILE_COPY.newThread}
                accessibilityRole="button"
                accessibilityState={{ disabled: props.newDisabled }}
                disabled={props.newDisabled}
                onPress={props.onNewThread}
                style={({ pressed }) => [
                  styles.round,
                  props.newDisabled ? styles.disabled : null,
                  pressed ? styles.pressed : null,
                ]}
                testID="mobile-new-thread"
              >
                <Icon color={colors.textPrimary} name="create-outline" size={21} />
              </Pressable>
            </LiquidGlassSurface>
          </PointerHover>
          <MoreMenu
            label={MOBILE_COPY.more}
            sections={props.moreSections}
            testID="mobile-stage-more"
          >
            <LiquidGlassSurface radius={roundSize / 2}>
              <View style={styles.round}>
                <Icon color={colors.textPrimary} name="ellipsis-horizontal" size={21} />
              </View>
            </LiquidGlassSurface>
          </MoreMenu>
          {prominent === undefined ? null : (
            <PointerHover effect="highlight" radius={roundSize / 2}>
              <LiquidGlassSurface interactive radius={roundSize / 2}>
                <Pressable
                  accessibilityLabel={prominent.label}
                  accessibilityRole="button"
                  accessibilityState={{ disabled: prominent.disabled === true }}
                  disabled={prominent.disabled === true}
                  onPress={prominent.onPress}
                  style={({ pressed }) => [
                    styles.round,
                    prominent.disabled === true ? styles.disabled : null,
                    pressed ? styles.pressed : null,
                  ]}
                  testID="mobile-stage-prominent"
                >
                  <Icon color={colors.textPrimary} name={prominent.icon} size={21} />
                </Pressable>
              </LiquidGlassSurface>
            </PointerHover>
          )}
        </LiquidGlassGroup>

        <LiquidGlassSurface contentStyle={styles.capsule} radius={(placeSize + gap * 2) / 2}>
          <View accessibilityRole="tablist" style={styles.places} testID="mobile-tab-bar">
            {orderedPlaces(props.rail).map((place) =>
              placeButton({
                id: place.id,
                label: place.label,
                icon: place.icon,
                chosenIcon: place.selectedIcon,
                chosen: props.activePlace === place.id,
                dot: place.id === "settings" ? props.settingsNotice?.tone : undefined,
                spokenNote: place.id === "settings" ? props.settingsNotice?.label : undefined,
                badge: place.id === "inbox" ? props.inboxCount : undefined,
                testID: place.id === "settings" ? "mobile-home-settings" : `mobile-tab-${place.id}`,
                onPress: () => props.onSelectPlace(place.id),
              }),
            )}
          </View>
        </LiquidGlassSurface>
      </ScrollView>
    </View>
  );
}
