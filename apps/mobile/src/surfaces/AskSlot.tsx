import {
  createContext,
  useContext,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Animated, Easing, Platform, StyleSheet } from "react-native";
import { useReduceMotion } from "../ui/useReduceMotion";

export type AnswerFocus = "field" | "keyboard" | undefined;

export interface AskStack {
  readonly pager: ReactNode;
  readonly onAnswerFocus?: ((focus: AnswerFocus) => void) | undefined;
  readonly enter: (id: string) => void;
  readonly leave: (id: string) => void;
  /** The one ask drawn now; absent while none has arrived. */
  readonly shown: string | undefined;
}

/** The asks a thread shows one at a time (`WaitingAsks`). */
export const AskStackContext = createContext<AskStack | undefined>(undefined);

/** Only the selected slot can supply a pager or take over the keyboard. */
export const ShownAskContext = createContext<AskStack | undefined>(undefined);

const styles = StyleSheet.create({ aside: { display: "none" } });

// Only the incoming request moves. The transcript measures its final height
// immediately, and changing an answer or a step never restarts the entrance.
function useAskEntry(shown: boolean) {
  const reduced = useReduceMotion();
  const animate = !reduced && Platform.OS !== "web";
  const [progress] = useState(() => new Animated.Value(0));
  const wasShown = useRef(false);
  useLayoutEffect(() => {
    const entering = shown && !wasShown.current;
    wasShown.current = shown;
    if (!entering || !animate) {
      progress.setValue(shown ? 1 : 0);
      return;
    }
    const entry = Animated.timing(progress, {
      toValue: 1,
      duration: 200,
      easing: Easing.out(Easing.cubic),
      isInteraction: false,
      useNativeDriver: true,
    });
    entry.start();
    return () => entry.stop();
  }, [animate, progress, shown]);
  const style = useMemo(
    () => ({
      opacity: progress,
      transform: [
        { translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [4, 0] }) },
      ],
    }),
    [progress],
  );
  return animate ? style : undefined;
}

/**
 * One ask among those a thread shows one at a time. Outside `WaitingAsks` it
 * is simply drawn, so a card used elsewhere is never hidden by a count nobody
 * shows.
 */
export function AskSlot(props: {
  readonly children: ReactNode;
  readonly requestId?: string | undefined;
}) {
  const stack = useContext(AskStackContext);
  const slot = useId();
  const id = props.requestId === undefined ? slot : JSON.stringify(props.requestId) + ":" + slot;
  const shown = stack?.shown === id;
  const entry = useAskEntry(shown);
  const enter = stack?.enter;
  const leave = stack?.leave;
  // Before the first paint, so three asks never flash as three cards.
  useLayoutEffect(() => {
    if (enter === undefined || leave === undefined) return;
    enter(id);
    return () => leave(id);
  }, [enter, id, leave]);
  if (stack === undefined) return props.children;
  // One wrapper whether the ask is in view or put aside: a tree that changed
  // shape between the two made a new card each time, and a secret half typed
  // was gone after a look at the next ask.
  const aside = !shown;
  return (
    <Animated.View
      accessibilityElementsHidden={aside}
      aria-hidden={aside}
      importantForAccessibility={aside ? "no-hide-descendants" : "auto"}
      style={aside ? styles.aside : entry}
      testID={aside ? "mobile-thread-ask-aside" : undefined}
    >
      <ShownAskContext.Provider value={aside ? undefined : stack}>
        {props.children}
      </ShownAskContext.Provider>
    </Animated.View>
  );
}
