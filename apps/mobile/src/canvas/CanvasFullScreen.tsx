import { useEffect, useRef, useState, type ComponentRef, type ReactNode } from "react";
import {
  Image,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { space, typography, useTheme } from "../../design-system";
import { MOBILE_COPY } from "../copy";
import { t } from "../language/translate";
import { Text } from "../ui/Text";
import { ToolButton } from "../ui/ToolButton";
import { ToolbarButton } from "../ui/NativeChrome";
import { useCanvasZoom } from "./canvasReadingPlace";

export function CanvasFullScreen(props: {
  readonly title: string;
  readonly onClose: () => void;
  readonly children: ReactNode;
  readonly actions?: ReactNode;
}) {
  const { colors } = useTheme();
  return (
    <Modal visible presentationStyle="fullScreen" onRequestClose={props.onClose}>
      <SafeAreaView
        style={[styles.root, { backgroundColor: colors.canvas }]}
        testID="mobile-canvas-full-view"
      >
        <View style={[styles.head, { borderColor: colors.hairline }]}>
          <ToolbarButton
            icon="close"
            accessibilityLabel={t("Close")}
            onPress={props.onClose}
            testID="mobile-canvas-close-full"
          />
          <Text
            accessibilityRole="header"
            style={[styles.title, { color: colors.textStrong }]}
            numberOfLines={2}
          >
            {props.title}
          </Text>
          {props.actions}
        </View>
        {props.children}
      </SafeAreaView>
    </Modal>
  );
}

export interface CanvasPictureProps {
  readonly blockId: string;
  readonly title: string;
  readonly width: number;
  readonly height: number;
  /** A single set of readings follows the drawing into full screen. */
  readonly readings?: ReactNode;
  readonly legend?: ReactNode;
  readonly draw: (width: number, height: number) => ReactNode;
}

/** The overview fits a phone. The large view can pan in both directions, including on Android. */
export function CanvasPicture(props: CanvasPictureProps) {
  const [open, setOpen] = useState(false);
  const [width, setWidth] = useState(0);
  const scale = Math.min(width / Math.max(1, props.width), 420 / Math.max(1, props.height));
  const { colors } = useTheme();
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t`Full screen · ${props.title}`}
        onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
        onPress={() => setOpen(true)}
        style={[styles.preview, { backgroundColor: colors.surface }]}
        testID={`mobile-canvas-picture-${props.blockId}`}
      >
        {scale > 0 ? (
          <View
            pointerEvents="none"
            style={{ width: props.width * scale, height: props.height * scale }}
          >
            {open ? null : props.draw(props.width * scale, props.height * scale)}
          </View>
        ) : null}
        <Text style={[styles.expand, { color: colors.accent }]}>{t("Full screen")}</Text>
      </Pressable>
      {open ? <ZoomPicture {...props} onClose={() => setOpen(false)} /> : props.readings}
    </>
  );
}

/** Full-frame raster previews use the same controls as charts, including on Android. */
export function ZoomImage(props: {
  readonly uri: string;
  readonly blockId: string;
  readonly title: string;
  readonly onClose: () => void;
  readonly onOpenNativeViewer?: (() => void) | undefined;
}) {
  const [size, setSize] = useState({ width: 16, height: 9 });
  return (
    <ZoomPicture
      {...size}
      blockId={props.blockId}
      title={props.title}
      onClose={props.onClose}
      actions={
        props.onOpenNativeViewer ? (
          <ToolButton
            label={
              Platform.OS === "ios"
                ? MOBILE_COPY.filePreviewQuickLook
                : MOBILE_COPY.filePreviewOpenWith
            }
            onPress={props.onOpenNativeViewer}
          />
        ) : null
      }
      draw={(width, height) => (
        <Image
          source={{ uri: props.uri }}
          accessibilityLabel={props.title}
          resizeMode="contain"
          style={{ width, height }}
          onLoad={({ nativeEvent: { source } }) => {
            if (
              source?.width > 0 &&
              source.height > 0 &&
              (size.width !== source.width || size.height !== source.height)
            )
              setSize({ width: source.width, height: source.height });
          }}
        />
      )}
    />
  );
}

export function ZoomPicture(
  props: CanvasPictureProps & {
    readonly onClose: () => void;
    readonly interactive?: boolean;
    readonly actions?: ReactNode;
  },
) {
  const window = useWindowDimensions();
  const saved = useCanvasZoom(props.blockId);
  const [viewport, setViewport] = useState({
    width: window.width,
    height: Math.max(120, window.height - 116),
  });
  const [zoom, setZoom] = useState(saved.scale);
  const { colors } = useTheme();
  const horizontal = useRef<ComponentRef<typeof ScrollView>>(null);
  const vertical = useRef<ComponentRef<typeof ScrollView>>(null);
  const fit = Math.min(
    viewport.width / Math.max(1, props.width),
    viewport.height / Math.max(1, props.height),
  );
  const scale = fit * zoom;
  const width = props.width * scale;
  const height = props.height * scale;
  useEffect(() => {
    const timeout = requestAnimationFrame(() => {
      horizontal.current?.scrollTo({ x: saved.x, animated: false });
      vertical.current?.scrollTo({ y: saved.y, animated: false });
    });
    return () => cancelAnimationFrame(timeout);
  }, [saved, scale]);
  const resize = (value: number) => {
    const ratio = value / zoom;
    saved.x = Math.max(0, (saved.x + viewport.width / 2) * ratio - viewport.width / 2);
    saved.y = Math.max(0, (saved.y + viewport.height / 2) * ratio - viewport.height / 2);
    saved.scale = value;
    setZoom(value);
  };
  return (
    <CanvasFullScreen title={props.title} onClose={props.onClose} actions={props.actions}>
      {props.legend}
      {props.readings}
      <View
        style={styles.root}
        onLayout={({ nativeEvent: { layout } }) =>
          setViewport({ width: Math.max(1, layout.width), height: Math.max(1, layout.height) })
        }
      >
        <ScrollView
          ref={vertical}
          contentContainerStyle={styles.pan}
          scrollEventThrottle={80}
          onScroll={(event) => {
            saved.y = Math.max(0, event.nativeEvent.contentOffset.y);
          }}
        >
          <ScrollView
            horizontal
            ref={horizontal}
            contentContainerStyle={styles.pan}
            scrollEventThrottle={80}
            onScroll={(event) => {
              saved.x = Math.max(0, event.nativeEvent.contentOffset.x);
            }}
          >
            <View style={{ width, height }} pointerEvents={props.interactive ? "auto" : "none"}>
              {props.draw(width, height)}
            </View>
          </ScrollView>
        </ScrollView>
      </View>
      <View style={styles.zoom}>
        <ToolButton
          label="−"
          accessibilityLabel={t("Zoom out")}
          testID="mobile-canvas-zoom-out"
          disabled={zoom <= 1}
          onPress={() => resize(Math.max(1, zoom / 2))}
        />
        <Text style={[styles.detail, { color: colors.textPrimary }]}>
          {Math.round(zoom * 100)}%
        </Text>
        <ToolButton
          label="+"
          accessibilityLabel={t("Zoom in")}
          testID="mobile-canvas-zoom-in"
          disabled={zoom >= 8}
          onPress={() => resize(Math.min(8, zoom * 2))}
        />
        <ToolButton label={t("Fit")} disabled={zoom === 1} onPress={() => resize(1)} />
      </View>
    </CanvasFullScreen>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  head: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 52,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: space.sm,
    paddingHorizontal: space.sm,
  },
  title: { flex: 1, ...typography.rowLabel, fontWeight: "600" },
  preview: { width: "100%", alignItems: "center", overflow: "hidden" },
  expand: { ...typography.caption, fontWeight: "600", paddingVertical: space.sm },
  pan: { flexGrow: 1, alignItems: "center", justifyContent: "center" },
  zoom: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: space.sm,
    paddingVertical: space.xs,
    flexWrap: "wrap",
  },
  detail: { ...typography.caption, fontVariant: ["tabular-nums"] },
});
