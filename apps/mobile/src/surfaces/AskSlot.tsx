import { createContext, useContext, useId, useLayoutEffect, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";

export interface AskStack {
  readonly enter: (id: string) => void;
  readonly leave: (id: string) => void;
  /** The one ask drawn now; absent while none has arrived. */
  readonly shown: string | undefined;
}

/** The asks a thread shows one at a time (`WaitingAsks`). */
export const AskStackContext = createContext<AskStack | undefined>(undefined);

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
  if (stack === undefined || stack.shown === undefined || stack.shown === id) return props.children;
  return (
    <View style={styles.aside} testID="mobile-thread-ask-aside">
      {props.children}
    </View>
  );
}
