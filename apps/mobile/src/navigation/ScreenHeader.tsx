import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";
import { Text } from "../ui/Text";
import { markedText, type TextMark } from "../ui/markedText";
import { useFrameSize } from "@react-navigation/elements";
import { useNavigation } from "@react-navigation/native";
import { SafeAreaInsetsContext } from "react-native-safe-area-context";
import type { SearchBarCommands } from "react-native-screens";
import type {
  NativeStackHeaderItem,
  NativeStackNavigationOptions,
  NativeStackNavigationProp,
} from "@react-navigation/native-stack";
import type { ParamListBase } from "@react-navigation/native";
import { MOBILE_COPY } from "../copy";
import { ActionMenu } from "../ui/ActionMenu";
import type { MoreMenuSection } from "../ui/MoreMenu";
import { MoreMenuSheet } from "../ui/MoreMenuSheet";
import { TitleMenu } from "../ui/TitleMenu";
import { ToolbarButton } from "../ui/NativeChrome";
import type { MobileIconName } from "../ui/IconButton";
import { hasLiquidGlass } from "../ui/systemVersion";
import { systemSymbol } from "../ui/symbols";
import { typography, useTheme } from "../../design-system";
import { controlsColumn } from "./columns";
import { useRunsUnderBar } from "./pageScroll";
import { BAR_TEXT_SCALE, OnWorkbenchStage } from "./stageBar";
import { t } from "../language/translate";

// What Back and the bar's margins take from its one line, and what each item at
// the trailing edge takes with its share of the space around it. A title that
// left the items too little room sent them all into the system's overflow menu,
// a menu inside a menu (390 points, iOS 27.2: 3 points short).
const BACK_ROOM = 112;
const ITEM_ROOM = 50;
const LEAST_TITLE_ROOM = 110;
/**
 * iOS sets a bar this wide or wider 20 points in from the side, a narrower one
 * 16. The lists keep 16, so a title that starts the bar steps back out by the
 * difference: on iPhone Duo and the largest iPhones it stood 4 points inside
 * the rows under it.
 */
const WIDE_PHONE_BAR = 414;
const WIDE_BAR_OUTSET = -4;
/** From here a bar holds two buttons and More beside a title of 200 points. */
const TWO_BUTTONS_BAR = 462;
// On an iPad the system's tab bar stands in the middle of a wide bar, so a
// title beside Back has only the room left of it. A title wider than that went
// into the bar's overflow menu, out of sight: on an iPad mini (iOS 27.2) the
// tab bar of icons was 302 points wide, the title starts 66 points in, and a
// title 147 points wide was moved while one 141 wide stayed. Named, as an
// iPad's bar must be to be spoken, the tab bar is 458 points wide.
const TOP_TABS_ROOM = 468;
const TOP_TABS_LEAST_BAR = 640;
const BESIDE_BACK = 82;

/** What a list's name opens, in the bar and over the sidebar alike. */
export interface PlaceTitleMenu {
  readonly showAlternative?: boolean;
  /** What a screen reader hears before the name. */
  readonly spoken: string;
  readonly sections: ReadonlyArray<MoreMenuSection>;
  readonly testID: string;
}

export interface ScreenHeaderAction {
  readonly startsSection?: boolean | undefined;
  readonly label: string;
  readonly icon: MobileIconName;
  readonly onPress: () => void;
  readonly disabled?: boolean;
  readonly testID?: string;
  /** On the wide workbench, its own round button under More instead of a menu item. */
  readonly prominent?: boolean | undefined;
  /** Stands in the bar as a button however many actions the screen has; the first two that ask. */
  readonly bar?: boolean | undefined;
  /** On a place, a way to another page that the bar's menu holds, so the bar stays quiet. */
  readonly folds?: boolean | undefined;
}

/**
 * Which of a screen's actions stand in the bar and which fold into its one
 * system menu. A place keeps its actions as buttons, since its short name
 * stands at the leading edge, apart from those it marks to fold: Threads had
 * four glyphs beside its name, and only search was in daily use (maintainer
 * decision, 2026-12-27). Two actions stay two buttons, since a menu of one
 * would cost a tap and save no room. Past two, the actions a screen marks for
 * the bar stay buttons and the rest share the menu: a checkout thread marks
 * Changes and Files, which were three taps through More and a sheet
 * (maintainer request, 2026-11-30). A bar wide enough for both keeps both. On
 * an upright phone they left the title 140 of 402 points ("Speed up the
 * sync…"), so there the first stands alone and the second leads the menu
 * (maintainer decision, 2026-12-27). A screen that marks none keeps its first.
 * Android and the browser fold the same way, into a More button that lists the
 * rest in a sheet.
 */
export function barActions(
  actions: ReadonlyArray<ScreenHeaderAction>,
  place: boolean,
  barWidth: number,
): {
  readonly buttons: ReadonlyArray<ScreenHeaderAction>;
  readonly menu: ReadonlyArray<ScreenHeaderAction>;
} {
  if (place) {
    return {
      buttons: actions.filter((action) => action.folds !== true),
      menu: actions.filter((action) => action.folds === true),
    };
  }
  if (actions.length <= 2) return { buttons: actions, menu: [] };
  const marked = actions
    .filter((action) => action.bar === true)
    .slice(0, barWidth >= TWO_BUTTONS_BAR ? 2 : 1);
  const buttons = marked.length === 0 ? actions.slice(0, 1) : marked;
  return { buttons, menu: actions.filter((action) => !buttons.includes(action)) };
}

/**
 * How wide a title may be beside Back and the bar's items, on a bar this wide,
 * and on an iPad, where the tab bar can take the bar's middle.
 */
export function titleRoom(barWidth: number, items: number, pad: boolean): number {
  if (pad && barWidth >= TOP_TABS_LEAST_BAR) {
    // No floor: a title wider than the room is moved out of sight.
    return Math.max(0, Math.floor((barWidth - TOP_TABS_ROOM) / 2) - BESIDE_BACK);
  }
  return Math.max(LEAST_TITLE_ROOM, barWidth - BACK_ROOM - items * ITEM_ROOM);
}

/**
 * A screen's part of the system navigation bar: its title, a second line when
 * it has one, its actions and its search field. The bar, Back and the
 * collapsing large title are the platform's own. A place's name stands on the
 * bar's own line at the leading edge, so its list starts right under it.
 */
export function ScreenHeader(props: {
  readonly title: string;
  /** Set on the first screen of a place. */
  readonly place?: boolean;
  readonly subtitle?: string | undefined;
  readonly titleTone?: string | undefined;
  readonly onTitlePress?: (() => void) | undefined;
  readonly subtitleMarks?: ReadonlyArray<TextMark> | undefined;
  /** What a place's name opens, where the place has more than one list. */
  readonly titleMenu?: PlaceTitleMenu | undefined;
  readonly actions?: ReadonlyArray<ScreenHeaderAction>;
  readonly selection?: {
    readonly active: boolean;
    readonly count: number;
    readonly all: () => void;
    readonly end: () => void;
    readonly start: () => void;
  };
  readonly search?: {
    readonly placeholder: string;
    readonly onChangeText: (text: string) => void;
    /**
     * What the field shows when the screen sets it: a search cleared from a
     * pill below, or one a replaced screen kept. Typing still flows out
     * through `onChangeText`.
     */
    readonly text?: string;
    readonly focusNonce?: number | undefined;
  };
}) {
  const navigation = useNavigation<NativeStackNavigationProp<ParamListBase>>();
  const { colors } = useTheme();
  const { title, subtitle, actions, search, titleMenu } = props;
  useRunsUnderBar(search !== undefined);
  const ios = Platform.OS === "ios";
  const leading = props.place === true && hasLiquidGlass();
  // Beside Back, where a long title keeps its room as actions join the bar. On
  // an iPad the tab bar stands in the bar's centre, where it covered the
  // title of a thread pushed from Home, so every title stands there.
  const pad = Platform.OS === "ios" && Platform.isPad;
  const leadingTitles = hasLiquidGlass() && (subtitle !== undefined || pad);
  // iPhone Duo keeps Back in the strip under its clock, so there a page's title
  // starts the bar as a place's does.
  const insets = useContext(SafeAreaInsetsContext);
  const backInStrip = insets !== null && controlsColumn(insets).inStrip;
  const { selection } = props;
  const select: ScreenHeaderAction[] =
    selection === undefined
      ? []
      : [
          {
            icon: "checkmark-circle-outline",
            label: MOBILE_COPY.selectThreads,
            testID: "mobile-thread-select",
            onPress: selection.start,
          },
        ];
  // The bar is as wide as the stack it belongs to, which in a split layout is a
  // column and not the window: sized from the window, a title ran past the list
  // column's bar. The stack measures itself; no view is added to the screen,
  // whose first view the system follows to find the list under the bar.
  const barWidth = useFrameSize((frame) => Math.round(frame.width), true);
  const ordinary = barActions(actions ?? [], props.place === true, barWidth);
  const { buttons } = ordinary;
  const menu = [...select, ...ordinary.menu];
  const groups: ScreenHeaderAction[][] = [];
  for (const action of menu) {
    const previous = groups.at(-1);
    if (action.startsSection || !previous) groups.push([action]);
    else previous.push(action);
  }
  const items = buttons.length + (menu.length === 0 ? 0 : 1);
  const [menuOpen, setMenuOpen] = useState(false);
  // The tab bar takes an iPad bar's centre only where there is one. A page on
  // the workbench's stage has none above it, yet its title was given the room
  // beside one: "Settings" read "S…" (iPad mini Simulator, iOS 27.2).
  const onStage = useContext(OnWorkbenchStage);
  const room = titleRoom(barWidth, items, pad && leadingTitles && !onStage);
  const outset = ios && !pad && barWidth >= WIDE_PHONE_BAR ? WIDE_BAR_OUTSET : 0;
  const styles = useMemo(
    () =>
      StyleSheet.create({
        title: {
          color: colors.textStrong,
          fontSize: typography.pageTitle.fontSize,
          fontWeight: typography.pageTitle.fontWeight,
        },
        place: {
          color: colors.textStrong,
          fontSize: typography.large.fontSize,
          fontWeight: "700",
          letterSpacing: -0.4,
          marginLeft: outset,
        },
        subtitle: { color: colors.textSecondary, fontSize: typography.meta.fontSize },
        titles: { maxWidth: room, marginLeft: backInStrip ? outset : 0 },
        actions: { flexDirection: "row", alignItems: "center" },
      }),
    [backInStrip, colors, outset, room],
  );

  // The header keeps its options until what it shows changes. Handing the
  // native search field new ones on each keystroke is needless work, so the
  // handlers are read when they run.
  const handlers = useRef({
    actions,
    search,
    selection,
    titleMenu,
    onTitlePress: props.onTitlePress,
  });
  handlers.current = {
    actions: [...select, ...(actions ?? [])],
    search,
    selection,
    titleMenu,
    onTitlePress: props.onTitlePress,
  };
  // The native field keeps its own text. Clearing a search from its pill left
  // the old words in the field, and the next keystroke brought them back, so
  // a text the screen sets is handed to the field through its commands.
  const searchBar = useRef<SearchBarCommands>(null);
  const fieldText = useRef("");
  const wantedText = search?.text;
  useEffect(() => {
    if (wantedText === undefined || wantedText === fieldText.current) return;
    if (searchBar.current === null) return;
    fieldText.current = wantedText;
    searchBar.current.setText(wantedText);
  }, [wantedText]);
  // A shortcut can bring the place back from under a thread. Let the
  // navigator install the search bar before asking it to take focus.
  const focusNonce = search?.focusNonce;
  useEffect(() => {
    if (focusNonce === undefined) return;
    const frame = requestAnimationFrame(() => searchBar.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [focusNonce]);
  const shown = JSON.stringify({
    title,
    titleTone: props.titleTone,
    titleOpens: Boolean(props.onTitlePress),
    subtitleMarks: props.subtitleMarks,
    subtitle,
    placeholder: search?.placeholder,
    selecting: selection === undefined ? undefined : selection.active ? selection.count : null,
    titleMenu: titleMenu?.sections.map((section) =>
      section.items.map(({ id, label, checked }) => ({ id, label, checked })),
    ),
    actions: actions?.map(({ label, icon, disabled, testID, startsSection }) => ({
      startsSection,
      label,
      icon,
      disabled,
      testID,
    })),
  });
  useLayoutEffect(() => {
    const titleText = (
      <View style={styles.titles}>
        <Text
          accessibilityRole="header"
          maxFontSizeMultiplier={BAR_TEXT_SCALE}
          numberOfLines={1}
          style={[styles.title, props.titleTone === undefined ? null : { color: props.titleTone }]}
        >
          {title}
        </Text>
        {subtitle === undefined ? null : (
          <Text maxFontSizeMultiplier={BAR_TEXT_SCALE} numberOfLines={1} style={styles.subtitle}>
            {markedText(subtitle, props.subtitleMarks)}
          </Text>
        )}
      </View>
    );
    const titles = handlers.current.onTitlePress ? (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[title, subtitle].filter(Boolean).join(", ")}
        accessibilityHint={t("Show full title and destination")}
        style={{ minHeight: Platform.OS === "android" ? 48 : 44, justifyContent: "center" }}
        onPress={() => handlers.current.onTitlePress?.()}
        testID="mobile-title-details"
      >
        {titleText}
      </Pressable>
    ) : (
      titleText
    );
    const { titleMenu: opens } = handlers.current;
    const name =
      opens === undefined ? undefined : (
        <TitleMenu
          maxWidth={room}
          showAlternative={opens.showAlternative}
          sections={opens.sections}
          spoken={opens.spoken}
          style={styles.place}
          testID={opens.testID}
          title={title}
        />
      );
    const run = (label: string) =>
      handlers.current.actions?.find((current) => current.label === label)?.onPress();
    const icon = (action: ScreenHeaderAction) => {
      const symbol = systemSymbol(action.icon);
      return symbol === undefined ? {} : { icon: { type: "sfSymbol" as const, name: symbol } };
    };
    const menuItem = (action: ScreenHeaderAction) => ({
      type: "action" as const,
      label: action.label,
      ...icon(action),
      ...(action.disabled === undefined ? {} : { disabled: action.disabled }),
      onPress: () => run(action.label),
    });
    const barItems = (): NativeStackHeaderItem[] => [
      ...buttons.map((action): NativeStackHeaderItem => ({
        type: "button",
        label: action.label,
        accessibilityLabel: action.label,
        ...icon(action),
        ...(action.disabled === undefined ? {} : { disabled: action.disabled }),
        ...(action.testID === undefined ? {} : { identifier: action.testID }),
        onPress: () => run(action.label),
      })),
      ...(menu.length === 0
        ? []
        : [
            {
              type: "menu" as const,
              label: MOBILE_COPY.screenMoreActions,
              accessibilityLabel: MOBILE_COPY.screenMoreActions,
              icon: { type: "sfSymbol" as const, name: "ellipsis" as const },
              identifier: "mobile-header-more",
              menu: {
                items:
                  groups.length === 1
                    ? menu.map(menuItem)
                    : groups.map((group) => ({
                        type: "submenu" as const,
                        inline: true,
                        label: "",
                        items: group.map(menuItem),
                      })),
              },
            },
          ]),
    ];
    const options: NativeStackNavigationOptions = {
      title,
      ...(leading
        ? {
            headerTitle: "",
            unstable_headerLeftItems: () => [
              {
                type: "custom" as const,
                // A name is not a control, so it stands on no glass of its own.
                hidesSharedBackground: true,
                element: name ?? (
                  <Text
                    accessibilityRole="header"
                    maxFontSizeMultiplier={BAR_TEXT_SCALE}
                    numberOfLines={1}
                    style={styles.place}
                  >
                    {title}
                  </Text>
                ),
              },
            ],
          }
        : {}),
      ...(ios
        ? { unstable_headerRightItems: barItems }
        : {
            headerRight: () =>
              items === 0 ? null : (
                <View style={styles.actions}>
                  {buttons.map((action) => (
                    <ToolbarButton
                      accessibilityLabel={action.label}
                      icon={action.icon}
                      key={action.label}
                      onPress={() => run(action.label)}
                      {...(action.disabled === undefined ? {} : { disabled: action.disabled })}
                      {...(action.testID === undefined ? {} : { testID: action.testID })}
                    />
                  ))}
                  {menu.length === 0 ? null : Platform.OS === "android" && selection ? (
                    <ActionMenu
                      label={MOBILE_COPY.screenMoreActions}
                      icon="ellipsis-vertical"
                      items={menu.map((action) => ({
                        id: action.testID ?? action.label,
                        label: action.label,
                        icon: action.icon,
                        startsSection: action.startsSection,
                        disabled: action.disabled === true,
                        onPress: () => run(action.label),
                      }))}
                      testID="mobile-header-more"
                    />
                  ) : (
                    <ToolbarButton
                      accessibilityLabel={MOBILE_COPY.screenMoreActions}
                      icon="ellipsis-horizontal"
                      onPress={() => setMenuOpen(true)}
                      testID="mobile-header-more"
                    />
                  )}
                </View>
              ),
          }),
      ...(leading
        ? {}
        : leadingTitles
          ? {
              headerTitle: "",
              headerBackVisible: true,
              unstable_headerLeftItems: () => [
                {
                  type: "custom" as const,
                  hidesSharedBackground: true,
                  element: titles,
                },
              ],
            }
          : name !== undefined
            ? // The large title under the bar is the system's own text, which opens nothing.
              { headerTitle: () => name, headerLargeTitleEnabled: false }
            : subtitle === undefined && !handlers.current.onTitlePress
              ? {
                  // The stack merges options. Closing the keyboard must clear
                  // both a custom title and any destination beside Back.
                  headerTitle: title,
                  ...({ unstable_headerLeftItems: undefined } as object),
                }
              : {
                  headerTitle: () => titles,
                }),
      // Named even when there is none: options merge, so a page that takes
      // another's place, such as the first run's, kept its search button.
      ...(search === undefined
        ? ({ headerSearchBarOptions: undefined } as object)
        : {
            headerSearchBarOptions: {
              placeholder: search.placeholder,
              // A round button in the bar that opens into the field. The system
              // would otherwise put it in a bottom bar, where the places are.
              ...(ios
                ? { placement: "integratedButton" as const, allowToolbarIntegration: false }
                : {}),
              ref: searchBar,
              onChangeText: (event) => {
                fieldText.current = event.nativeEvent.text;
                handlers.current.search?.onChangeText(event.nativeEvent.text);
              },
              onCancelButtonPress: () => {
                fieldText.current = "";
                handlers.current.search?.onChangeText("");
              },
            },
          }),
    };
    if (selection === undefined) navigation.setOptions(options);
    else if (!ios) {
      // Android and the browser draw the contextual bar with the list.
      navigation.setOptions({ ...options, headerShown: !selection.active });
    } else if (selection.active) {
      navigation.setOptions({
        ...options,
        headerTitle: MOBILE_COPY.threadsSelected(selection.count),
        headerLargeTitleEnabled: false,
        headerBackVisible: false,
        unstable_headerLeftItems: () => [
          {
            type: "button",
            label: MOBILE_COPY.selectAllThreads,
            identifier: "mobile-selection-all",
            onPress: () => handlers.current.selection?.all(),
          },
        ],
        unstable_headerRightItems: () => [
          {
            type: "button",
            label: t("Done"),
            identifier: "mobile-selection-done",
            onPress: () => handlers.current.selection?.end(),
          },
        ],
      });
    } else {
      // setOptions merges with the previous bar. Restore each overridden item.
      navigation.setOptions({
        headerTitle: title,
        headerLargeTitleEnabled: props.place === true && !leading,
        headerBackVisible: true,
        unstable_headerLeftItems: () => [],
        ...options,
      });
    }
    // `shown` stands for every value the options draw, `buttons` and `menu` included.
  }, [leading, leadingTitles, navigation, room, shown, styles]);
  // iOS lists the folded actions in the bar's own menu and draws nothing here:
  // the system finds the list under its bar only as the screen's first view.
  if (ios || menu.length === 0 || (Platform.OS === "android" && selection)) return null;
  return (
    <MoreMenuSheet
      label={MOBILE_COPY.screenMoreActions}
      onClose={() => setMenuOpen(false)}
      open={menuOpen}
      sections={groups.map((group, index) => ({
        id: index === 0 ? "page" : "page-" + index,
        items: group.map((action) => ({
          id: action.testID ?? action.label,
          label: action.label,
          icon: action.icon,
          disabled: action.disabled === true,
          onPress: () =>
            handlers.current.actions?.find((current) => current.label === action.label)?.onPress(),
        })),
      }))}
      testID="mobile-header-more"
    />
  );
}
