import type { ReactNode } from "react";
import { View, type ViewProps } from "react-native";
import { ReadAloudContext, type ReadAloudContextValue } from "./ReadAloudContext";

/** The transcript's stage, with Read aloud offered to every reply drawn inside it. */
export function ReadAloudStage(
  props: ViewProps & {
    readonly readAloud: ReadAloudContextValue | undefined;
    readonly children: ReactNode;
  },
) {
  const { readAloud, children, ...viewProps } = props;
  return (
    <ReadAloudContext.Provider value={readAloud}>
      <View {...viewProps}>{children}</View>
    </ReadAloudContext.Provider>
  );
}
