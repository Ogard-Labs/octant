import { use, useEffect, useRef, useState } from "react";
import { Animated, StyleSheet, View, type ViewProps } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { HeaderHeightContext } from "@react-navigation/elements";
import { useIsFocused } from "@react-navigation/native";
import { useTheme, withAlpha } from "../../design-system";
import { hasLiquidGlass } from "../ui/systemVersion";
import { PageEdgeContext } from "./pageFoot";
import { PageContext, type Page } from "./pageScroll";
import { TOP_FADE_MS, useCoversStageTop } from "./stageTop";

/** How far a list moves before something is out of sight above it. */
const SLACK = 4;
/** Rows are gone behind the name, and back in full a few points below the bar. */
const FADE_ABOVE_EDGE = 14;
const FADE_BELOW_EDGE = 8;

/** A list at rest starts below the bar, at minus what the bar covers. */
function place(offset: number | undefined, edge: number): "none" | "rest" | "scrolled" {
  if (offset === undefined) return "none";
  return offset + edge > SLACK ? "scrolled" : "rest";
}

/**
 * A screen's outermost view, holding what the screen draws. The system finds
 * the list its bar fades over, and that the tab bar shrinks for, only as the
 * screen's first view. A plain view that carries a testID is drawn as an empty
 * view with its children beside it rather than inside it (the native renderer
 * keeps the view for its identifier but flattens what it holds), so that empty
 * view came first and the list went unfound: Threads, Inbox, Pull requests and
 * a thread kept a hard edge under the bar and a full tab bar (iOS 27.2).
 *
 * It also fades a scrolled list out under a clear bar. The system's soft edge
 * leaves rows readable through a name at the bar's leading end and does
 * nothing on an iPad's stage, and its hard edge is a grey band across the page
 * (iOS 27.2).
 */
export function ScreenBody({ children, ...props }: ViewProps) {
  const barHeight = use(HeaderHeightContext) ?? 0;
  const [underBar, setUnderBar] = useState(false);
  const [list, setList] = useState<"none" | "rest" | "scrolled">("none");
  // Where the page's first view starts: behind the bar, or right below it.
  const edge = underBar ? barHeight : 0;
  const latest = useRef<{ edge: number; offset: number | undefined }>({ edge, offset: undefined });
  const [page] = useState<Page>(() => ({
    runsUnderBar: setUnderBar,
    scrolled: (offset) => {
      latest.current.offset = offset;
      setList(place(offset, latest.current.edge));
    },
  }));
  // The bar settles on its height after the list has taken its place.
  useEffect(() => {
    latest.current.edge = edge;
    setList(place(latest.current.offset, edge));
  }, [edge]);
  return (
    <PageContext value={hasLiquidGlass() && barHeight > 0 ? page : undefined}>
      <PageEdgeContext value={edge}>
        <View {...props} collapsable={false}>
          {children}
          {list === "none" ? null : <BarFade edge={edge} shown={list === "scrolled"} />}
        </View>
      </PageEdgeContext>
    </PageContext>
  );
}

/**
 * The page's own tone, over the rows that have gone under the bar. It comes
 * with them, so a page at rest shows its background up to the top.
 */
function BarFade(props: { readonly edge: number; readonly shown: boolean }) {
  const { topTone } = useTheme();
  const { edge, shown } = props;
  useCoversStageTop(useIsFocused() && shown);
  const [opacity] = useState(() => new Animated.Value(shown ? 1 : 0));
  useEffect(() => {
    const fade = Animated.timing(opacity, {
      toValue: shown ? 1 : 0,
      duration: TOP_FADE_MS,
      useNativeDriver: true,
    });
    fade.start();
    return () => fade.stop();
  }, [opacity, shown]);
  const solid = Math.max(0, edge - FADE_ABOVE_EDGE);
  const height = solid + FADE_ABOVE_EDGE + FADE_BELOW_EDGE;
  return (
    <Animated.View
      pointerEvents="none"
      style={[styles.fade, { height, opacity }]}
      testID="mobile-bar-fade"
    >
      <LinearGradient
        colors={[topTone, topTone, withAlpha(topTone, 0)]}
        locations={[0, solid / height, 1]}
        style={StyleSheet.absoluteFill}
      />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  fade: { position: "absolute", top: 0, left: 0, right: 0 },
});
