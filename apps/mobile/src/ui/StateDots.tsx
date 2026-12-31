import { useEffect, useMemo } from "react";
import { Animated, Easing, Platform, View, type StyleProp, type ViewStyle } from "react-native";
import { DOT_STRENGTH, STATE_DOTS, dotPlaces, type StateDotsName } from "./dotMarks";
import { useReduceMotion } from "./useReduceMotion";

/** A state as its mark of dots. Decoration: the word beside it says the state. */
export function StateDots(props: {
  readonly name: StateDotsName;
  readonly size: number;
  readonly color: string;
  readonly style?: StyleProp<ViewStyle>;
}) {
  const { dot, places } = useMemo(() => dotPlaces(props.size), [props.size]);
  const drawing = STATE_DOTS[props.name];
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[{ width: props.size, height: props.size }, props.style]}
    >
      {places.map((place, index) => {
        const opacity = DOT_STRENGTH[Number(drawing[index])] ?? 0;
        return opacity === 0 ? null : (
          <View
            key={index}
            style={{
              position: "absolute",
              ...place,
              width: dot,
              height: dot,
              opacity,
              backgroundColor: props.color,
            }}
          />
        );
      })}
    </View>
  );
}

/** The eight dots of the ring, clockwise from the first. */
const RING = [0, 1, 2, 5, 8, 7, 6, 3] as const;
/** A bright dot, and the tail behind it. */
const TAIL = [1, 0.8, 0.55, 0.35] as const;
const REST = 0.16;
const TURN_MS = 900;
/** Slow enough to trouble nobody, and still a turn: a frozen one reads as a hung app. */
const SLOW_TURN_MS = 2_000;

/** One turn that every spinner on the screen shares, so they go round together. */
function sharedTurn(duration: number) {
  const value = new Animated.Value(0);
  let users = 0;
  let loop: Animated.CompositeAnimation | undefined;
  return {
    value,
    join() {
      users += 1;
      if (loop === undefined) {
        loop = Animated.loop(
          Animated.timing(value, {
            toValue: RING.length,
            duration,
            easing: Easing.linear,
            useNativeDriver: Platform.OS !== "web",
          }),
        );
        loop.start();
      }
      return () => {
        users -= 1;
        if (users > 0) return;
        loop?.stop();
        loop = undefined;
        value.setValue(0);
      };
    },
  };
}
const turn = sharedTurn(TURN_MS);
const slowTurn = sharedTurn(SLOW_TURN_MS);

/** How strong the ring's dot at `at` is drawn at each step of a turn. */
function strengths(at: number): number[] {
  return Array.from({ length: RING.length + 1 }, (_, step) => {
    const behind = (step - at + RING.length) % RING.length;
    return TAIL[behind] ?? REST;
  });
}
const STEPS = Array.from({ length: RING.length + 1 }, (_, step) => step);

/** The mark of work under way: the ring of dots, going round. */
export function DotSpinner(props: {
  readonly size: number;
  readonly color: string;
  /** Names the wait where no word beside it does. */
  readonly label?: string;
  readonly style?: StyleProp<ViewStyle>;
}) {
  const shared = useReduceMotion() ? slowTurn : turn;
  useEffect(() => shared.join(), [shared]);
  const { dot, places } = useMemo(() => dotPlaces(props.size), [props.size]);
  return (
    <View
      {...(props.label === undefined
        ? {
            accessibilityElementsHidden: true,
            importantForAccessibility: "no-hide-descendants" as const,
          }
        : { accessible: true, accessibilityLabel: props.label, accessibilityRole: "progressbar" })}
      style={[{ width: props.size, height: props.size }, props.style]}
    >
      {RING.map((place, at) => (
        <Animated.View
          key={place}
          style={{
            position: "absolute",
            ...places[place],
            width: dot,
            height: dot,
            backgroundColor: props.color,
            opacity: shared.value.interpolate({ inputRange: STEPS, outputRange: strengths(at) }),
          }}
        />
      ))}
    </View>
  );
}
