import { createContext, useContext, useId, useLayoutEffect, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";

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

/**
 * One ask among those a thread shows one at a time. Outside `WaitingAsks` it
 * is simply drawn, so a card used elsewhere is never hidden by a count nobody
 * shows.
 */
export function AskSlot(props: { readonly children: ReactNode }) {
  const stack = useContext(AskStackContext);
  const id = useId();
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
  const aside = stack.shown !== undefined && stack.shown !== id;
  return (
    <View
      accessibilityElementsHidden={aside}
      importantForAccessibility={aside ? "no-hide-descendants" : "auto"}
      style={aside ? styles.aside : undefined}
      testID={aside ? "mobile-thread-ask-aside" : undefined}
    >
      <ShownAskContext.Provider value={aside ? undefined : stack}>
        {props.children}
      </ShownAskContext.Provider>
    </View>
  );
}
