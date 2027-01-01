import { createContext, useContext, useMemo, type RefObject } from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";
import { SafeAreaInsetsContext } from "react-native-safe-area-context";
import { radii, typography, useTheme } from "../../design-system";
import { MOBILE_COPY, MOBILE_PRODUCT_NAME } from "../copy";
import { fieldPaint } from "../ui/fieldPaint";
import { Icon } from "../ui/Icon";
import { IconButton } from "../ui/IconButton";
import { MoreMenu, type MoreMenuSection } from "../ui/MoreMenu";
import { OctantMark } from "../ui/OctantMark";
import { SIDEBAR_ROW } from "../ui/sidebarRow";
import { Text, TextInput, type TextInputRef } from "../ui/Text";
import { TitleMenu } from "../ui/TitleMenu";
import type { MobileIconName } from "../ui/symbols";
import { columnFoot, SIDEBAR_LINE_HEIGHT } from "./columns";
import { SidebarGrip, type SidebarWidth } from "./SidebarWidth";
import { BAR_TEXT_SCALE } from "./stageBar";
import { t } from "../language/translate";

/** What the workbench lends the header of whichever list its sidebar shows. */
export interface SidebarBarState {
  /** Overview: the stage with nothing open. */
  readonly onHome: () => void;
  readonly sidebar: SidebarWidth;
  /** Select's own bar stands here instead. */
  readonly hidden: boolean;
  readonly search: {
    readonly open: boolean;
    readonly text: string;
    readonly placeholder: string;
    readonly field: RefObject<TextInputRef | null>;
    readonly onOpen: () => void;
    readonly onClose: () => void;
    readonly onChange: (text: string) => void;
  };
}

export const SidebarBar = createContext<SidebarBarState | undefined>(undefined);

/** Room a list in the sidebar leaves at its foot, so its last row ends with the columns beside it. */
export function useSidebarFoot(): number {
  return columnFoot(useContext(SafeAreaInsetsContext)?.bottom ?? 0);
}

const CONTROL = Platform.OS === "android" ? 48 : 44;
const GLYPH = 20;
const MARK = 26;
const LINE_END = 6;
const MARK_GAP = 10;
const MARK_REACH = (CONTROL - MARK) / 2;
/** What stands beside the title: the grip and the button for the search. */
const GRIP = 24;

/**
 * The one line over a sidebar's list: Octant's mark, the list's name with what
 * narrows it, and its search. It took three before the first thread, a mark
 * and its buttons, a line of filters and a search field over the list's foot,
 * which left six threads in sight on iPhone Duo.
 */
export function SidebarHeader(props: {
  readonly title: string;
  readonly spoken: string;
  readonly narrowed?: boolean | undefined;
  readonly showAlternative?: boolean | undefined;
  /** Absent where the name has nothing to open. */
  readonly sections?: ReadonlyArray<MoreMenuSection> | undefined;
  readonly action?:
    | {
        readonly label: string;
        readonly icon: MobileIconName;
        readonly onPress: () => void;
        readonly testID: string;
      }
    | undefined;
  readonly testID: string;
}) {
  const bar = useContext(SidebarBar);
  const { colors } = useTheme();
  const styles = useMemo(
    () =>
      StyleSheet.create({
        line: {
          flexDirection: "row",
          alignItems: "center",
          minHeight: SIDEBAR_LINE_HEIGHT,
          paddingLeft: SIDEBAR_ROW.edge,
          paddingRight: LINE_END,
        },
        control: {
          width: CONTROL,
          height: CONTROL,
          alignItems: "center",
          justifyContent: "center",
        },
        mark: { minHeight: CONTROL, justifyContent: "center", marginRight: MARK_GAP },
        pressed: { opacity: 0.7 },
        name: { flex: 1, flexDirection: "row" },
        title: { ...typography.pageTitle, color: colors.textStrong },
        field: {
          flex: 1,
          height: CONTROL,
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          ...fieldPaint(colors),
          paddingLeft: 10,
        },
        input: {
          flex: 1,
          color: colors.textPrimary,
          fontSize: typography.body.fontSize,
          padding: 0,
        },
      }),
    [colors],
  );
  if (bar === undefined) return null;
  const { search, sidebar } = bar;
  const { action, sections } = props;
  const taken =
    SIDEBAR_ROW.edge + MARK + MARK_GAP + CONTROL * (action === undefined ? 1 : 2) + GRIP + LINE_END;
  const act =
    action === undefined ? null : (
      <IconButton
        accessibilityLabel={action.label}
        color={colors.textSecondary}
        iconSize={GLYPH}
        name={action.icon}
        onPress={action.onPress}
        size={CONTROL}
        testID={action.testID}
        variant="ghost"
      />
    );
  return (
    <View style={[styles.line, bar.hidden ? { display: "none" } : null]}>
      {search.open ? (
        <>
          <View style={styles.field}>
            <Icon color={colors.textSecondary} name="search" size={17} />
            <TextInput
              accessibilityLabel={search.placeholder}
              autoCapitalize="none"
              autoCorrect={false}
              clearButtonMode="never"
              onChangeText={search.onChange}
              placeholder={search.placeholder}
              placeholderTextColor={colors.textTertiary}
              ref={search.field}
              returnKeyType="search"
              style={styles.input}
              testID="mobile-sidebar-search"
              value={search.text}
            />
            <IconButton
              accessibilityLabel={search.text === "" ? t("Close") : MOBILE_COPY.clearSearch}
              color={colors.textSecondary}
              iconSize={18}
              name="close"
              onPress={search.onClose}
              size={CONTROL}
              testID="mobile-sidebar-search-close"
              variant="ghost"
            />
          </View>
          {/* What the list's name opens acts on what a search found too: Select, above all. */}
          {act ??
            (sections === undefined ? null : (
              <MoreMenu
                label={`${props.spoken}, ${props.title}`}
                sections={sections}
                testID={props.testID}
              >
                <View style={styles.control}>
                  <Icon
                    color={props.narrowed === true ? colors.accent : colors.textSecondary}
                    name="options-outline"
                    size={GLYPH}
                  />
                </View>
              </MoreMenu>
            ))}
        </>
      ) : (
        <>
          <Pressable
            accessibilityLabel={MOBILE_PRODUCT_NAME}
            accessibilityRole="button"
            hitSlop={{ left: MARK_REACH, right: MARK_REACH }}
            onPress={bar.onHome}
            style={({ pressed }) => [styles.mark, pressed ? styles.pressed : null]}
            testID="mobile-sidebar-brand"
          >
            <OctantMark color={colors.textStrong} size={MARK} />
          </Pressable>
          <View style={styles.name}>
            {sections === undefined ? (
              <Text
                accessibilityRole="header"
                maxFontSizeMultiplier={BAR_TEXT_SCALE}
                numberOfLines={1}
                style={styles.title}
              >
                {props.title}
              </Text>
            ) : (
              <TitleMenu
                maxWidth={sidebar.width - taken}
                showAlternative={props.showAlternative}
                narrowed={props.narrowed}
                sections={sections}
                spoken={props.spoken}
                style={styles.title}
                testID={props.testID}
                title={props.title}
              />
            )}
          </View>
          {act}
          <IconButton
            accessibilityLabel={search.placeholder}
            color={colors.textSecondary}
            iconSize={GLYPH}
            name="search"
            onPress={search.onOpen}
            size={CONTROL}
            testID="mobile-sidebar-search-open"
            variant="ghost"
          />
        </>
      )}
      <SidebarGrip sidebar={sidebar} />
    </View>
  );
}
