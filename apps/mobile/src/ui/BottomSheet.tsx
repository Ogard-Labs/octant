import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  Platform,
  Pressable,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { Text } from "./Text";
import { BottomSheet as SystemSheet } from "@expo/ui/community/bottom-sheet";
import { GlassView, isLiquidGlassAvailable } from "expo-glass-effect";
import { space, typography, useTheme } from "../../design-system";
import { OwnGround } from "../../design-system/theme";
import { PageFootContext } from "../navigation/pageFoot";
import { Icon } from "./Icon";
import { IconButton } from "./IconButton";
import { sheetsClosing } from "./sheetsClosing";
import { t } from "../language/translate";

/**
 * How tall a sheet opens: as tall as what it holds, half the screen with room
 * to pull it up, or the whole screen for a form or a camera.
 */
export type SheetSize = "fitted" | "half" | "full";

export interface BottomSheetProps {
  readonly visible: boolean;
  readonly title: string;
  readonly onClose: () => void;
  readonly children: ReactNode;
  readonly testID?: string;
  readonly headerVisible?: boolean;
  readonly contentStyle?: StyleProp<ViewStyle>;
  /** Half by default. */
  readonly size?: SheetSize;
  /** False while closing would drop work under way: no close button and no swipe away. */
  readonly dismissible?: boolean;
  /**
   * Asked before the sheet closes, while closing it would lose something:
   * `close` goes on with it and `stay` does not. The system gives no chance to
   * ask about a swipe, so on iOS the sheet cannot be swiped away while this is
   * set. Android closes the sheet on Back, so there it is asked afterwards, and
   * the sheet comes back when the person stays.
   */
  readonly onCloseRequest?: (close: () => void, stay: () => void) => void;
  /**
   * Once the sheet has left the screen, however it was closed. The system
   * shows nothing else, such as the camera, while a sheet is still leaving.
   */
  readonly onGone?: () => void;
}

const CLOSE_SIZE = 44;
/** Material's widest bottom sheet, which the web stand-in follows. */
const WIDE_SHEET_WIDTH = 640;

const HEIGHTS: Record<SheetSize, { snapPoints?: string[]; enableDynamicSizing: boolean }> = {
  fitted: { enableDynamicSizing: true },
  half: { snapPoints: ["50%", "100%"], enableDynamicSizing: false },
  full: { snapPoints: ["100%"], enableDynamicSizing: false },
};

/**
 * The platform's own sheet: on iOS the system sheet with its grabber, heights
 * and swipe; on Android the Material bottom sheet. The landscape is the page's,
 * so a sheet over it has the colours of its own ground.
 */
export function BottomSheet(props: BottomSheetProps) {
  return (
    <OwnGround>
      <PageFootContext value={undefined}>
        <Sheet {...props} />
      </PageFootContext>
    </OwnGround>
  );
}

function Sheet(props: BottomSheetProps) {
  const { colors, scheme, surfaceStyle } = useTheme();
  const [sheet] = useState(() => Symbol("sheet"));
  const onCloseRef = useRef(props.onClose);
  onCloseRef.current = props.onClose;
  const onGoneRef = useRef(props.onGone);
  onGoneRef.current = props.onGone;
  const selfLeaving = useSyncExternalStore(
    sheetsClosing.subscribe,
    () => sheetsClosing.isLeaving(sheet),
    () => false,
  );
  // What the system has been asked for. A sheet on screen stays there while
  // one over it leaves; a sheet leaving is not asked back until it has gone.
  const [phase, setPhase] = useState<"off" | "on" | "leaving" | "asking">("off");
  // An exit the parent asked for is not reported back to it: by the time the
  // system says the sheet has gone, the parent may have asked for it again.
  const parentClosed = useRef(false);
  // Marked before any sheet asked for in the same change looks, so that one waits.
  useLayoutEffect(() => {
    if (phase !== "on" || props.visible) return;
    parentClosed.current = true;
    setPhase("leaving");
    sheetsClosing.leaves(sheet);
  }, [phase, props.visible, sheet]);
  // It listens from the moment it finds one leaving: a value read while drawing
  // can miss an exit that begins and ends between two drawings.
  useEffect(() => {
    if (!props.visible || phase !== "off") return;
    const show = () => {
      if (!sheetsClosing.othersLeaving(sheet)) setPhase("on");
    };
    show();
    return sheetsClosing.subscribe(show);
  }, [phase, props.visible, sheet]);
  // A sheet the system never reported gone is taken as gone once its time is
  // up, and completes the user-initiated close instead of bouncing back open.
  useEffect(() => {
    if (phase !== "leaving" || selfLeaving) return;
    setPhase("off");
    const closedByParent = parentClosed.current;
    parentClosed.current = false;
    if (!closedByParent) onCloseRef.current();
    onGoneRef.current?.();
  }, [phase, selfLeaving]);
  useEffect(() => () => sheetsClosing.gone(sheet), [sheet]);

  // On Liquid Glass the close button is the system's: a 44-point round glass
  // button that answers the touch. Elsewhere (or when flat / Reduce
  // Transparency is active) it is drawn smaller, and its touch area still
  // reaches 44 points.
  const glass = surfaceStyle !== "flat" && isLiquidGlassAvailable();
  const styles = useMemo(
    () =>
      StyleSheet.create({
        page: { flex: 1 },
        header: {
          minHeight: 44,
          flexDirection: "row",
          alignItems: "center",
          paddingHorizontal: space.sm,
          marginBottom: space.xs,
        },
        headerSpacer: { width: glass ? CLOSE_SIZE : 34 },
        close: { width: CLOSE_SIZE, height: CLOSE_SIZE },
        closeGlass: {
          width: CLOSE_SIZE,
          height: CLOSE_SIZE,
          borderRadius: CLOSE_SIZE / 2,
          alignItems: "center",
          justifyContent: "center",
        },
        content: { flex: 1 },
        fitted: { paddingBottom: space.lg },
        title: {
          flex: 1,
          textAlign: "center",
          color: colors.textStrong,
          fontSize: typography.pageTitle.fontSize,
          fontWeight: typography.pageTitle.fontWeight,
          letterSpacing: typography.pageTitle.letterSpacing,
        },
      }),
    [colors, glass],
  );

  // Drawn until the system says it has gone, so it leaves with the system's
  // own motion and not by vanishing.
  if (!props.visible && phase === "off") return null;
  const size = props.size ?? "half";
  const dismissible = props.dismissible !== false;
  const leave = () => {
    setPhase("leaving");
    sheetsClosing.leaves(sheet);
  };
  const { onCloseRequest } = props;
  const close = onCloseRequest === undefined ? leave : () => onCloseRequest(leave, () => undefined);
  const header =
    props.headerVisible === false ? null : (
      <View style={styles.header}>
        {dismissible && glass ? (
          <Pressable
            accessibilityLabel={t("Close")}
            accessibilityRole="button"
            onPress={close}
            style={styles.close}
            testID="mobile-sheet-close"
          >
            <GlassView
              colorScheme={scheme}
              glassEffectStyle="regular"
              isInteractive
              style={styles.closeGlass}
            >
              <Icon color={colors.textPrimary} name="close" size={19} />
            </GlassView>
          </Pressable>
        ) : dismissible ? (
          <IconButton
            accessibilityLabel={t("Close")}
            iconSize={17}
            name="close"
            onPress={close}
            size={30}
            testID="mobile-sheet-close"
          />
        ) : (
          <View style={styles.headerSpacer} />
        )}
        <Text accessibilityRole="header" style={styles.title}>
          {props.title}
        </Text>
        <View style={styles.headerSpacer} />
      </View>
    );

  return (
    <SystemSheet
      {...HEIGHTS[size]}
      // iOS draws its own sheet material, glass where the system uses it, over
      // the page a fitted or half sheet leaves in sight. A full sheet hides the
      // page, so it is a page itself and takes the theme's paint: the system's
      // material turned an olive grey there under every dark theme.
      // Android Material 3 bottom sheets sit on the elevated surface container.
      {...(Platform.OS === "ios"
        ? size === "full" || surfaceStyle === "flat"
          ? { backgroundStyle: { backgroundColor: colors.canvas } }
          : {}
        : Platform.OS === "android"
          ? { backgroundStyle: { backgroundColor: colors.surfaceElevatedSolid } }
          : {
              // The stand-in is as wide as the system's sheets get on a wide
              // window (the form sheet on an iPad, Material's 640dp sheet):
              // drawn edge to edge it showed a tablet layout no device has.
              backgroundStyle: {
                backgroundColor: colors.canvas,
                maxWidth: WIDE_SHEET_WIDTH,
                marginHorizontal: "auto",
              },
            })}
      enablePanDownToClose={
        dismissible && (onCloseRequest === undefined || Platform.OS === "android")
      }
      index={phase === "on" && props.visible ? 0 : -1}
      onClose={() => {
        if (Platform.OS === "android" && onCloseRequest !== undefined && phase === "on") {
          setPhase("asking");
          onCloseRequest(
            () => {
              setPhase("off");
              props.onClose();
              props.onGone?.();
            },
            () => setPhase("off"),
          );
          return;
        }
        setPhase("off");
        sheetsClosing.gone(sheet);
        const closedByParent = parentClosed.current;
        parentClosed.current = false;
        if (!closedByParent) props.onClose();
        props.onGone?.();
      }}
    >
      <View
        style={size === "fitted" ? styles.fitted : styles.page}
        testID={props.testID ?? "mobile-bottom-sheet"}
      >
        {header}
        <View style={[size === "fitted" ? null : styles.content, props.contentStyle]}>
          {props.children}
        </View>
      </View>
    </SystemSheet>
  );
}
