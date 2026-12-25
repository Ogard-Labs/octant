import { createContext, use, useEffect, useState, type ReactNode } from "react";
import { Animated, StyleSheet } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme, withAlpha } from "../../design-system";

/** Past the demo banner, the bar and the row that can stand under it. */
const SOLID_BELOW_STATUS_BAR = 100;
const FADE = 72;
/** As long as a bar takes to cover the rows that go under it. */
export const TOP_FADE_MS = 160;

interface StageTop {
  readonly opacity: Animated.Value;
  /** Settles the top until the returned function is called. */
  readonly cover: () => () => void;
}

const StageTopContext = createContext<StageTop | undefined>(undefined);

function createStageTop(): StageTop {
  const opacity = new Animated.Value(0);
  const covers = new Set<symbol>();
  const settle = () => {
    Animated.timing(opacity, {
      toValue: covers.size > 0 ? 1 : 0,
      duration: TOP_FADE_MS,
      useNativeDriver: true,
    }).start();
  };
  return {
    opacity,
    cover: () => {
      const id = Symbol("bar");
      covers.add(id);
      settle();
      return () => {
        covers.delete(id);
        settle();
      };
    },
  };
}

/** Shares one top between the stage and the controls beside it. */
export function StageTopProvider(props: { readonly children: ReactNode }) {
  const [top] = useState(createStageTop);
  return <StageTopContext value={top}>{props.children}</StageTopContext>;
}

/** Says that a bar hides rows under it now. Does nothing outside the wide layout. */
export function useCoversStageTop(covers: boolean): void {
  const top = use(StageTopContext);
  useEffect(() => (covers ? top?.cover() : undefined), [covers, top]);
}

/**
 * The background settles to the bar's tone across the top of the stage and the
 * controls while a bar hides rows there. A bar ends where the controls begin
 * and under the demo banner, and over a picture its tone showed as a rectangle.
 */
export function StageTopTone() {
  const top = use(StageTopContext);
  const { backgroundActive, topTone } = useTheme();
  const solid = useSafeAreaInsets().top + SOLID_BELOW_STATUS_BAR;
  if (top === undefined || !backgroundActive) return null;
  return (
    <Animated.View
      pointerEvents="none"
      style={[styles.tone, { height: solid + FADE, opacity: top.opacity }]}
      testID="mobile-stage-top-tone"
    >
      <LinearGradient
        colors={[topTone, topTone, withAlpha(topTone, 0)]}
        locations={[0, solid / (solid + FADE), 1]}
        style={StyleSheet.absoluteFill}
      />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  tone: { position: "absolute", top: 0, left: 0, right: 0 },
});
