import type { ComponentProps } from "react";
import {
  Platform,
  // The one place the system's own are named: everything else draws these.
  Text as SystemText,
  TextInput as SystemTextInput,
  type TextInputInstance,
  type TextProps,
} from "react-native";
import { fonts } from "../../design-system/tokens";

/**
 * The family the app's text is drawn in, where the app names one. Android has
 * no app-wide default typeface for React Native text, so each element names
 * it; a style that names its own family (code, in the monospace font) comes
 * after and wins.
 */
const family = Platform.OS === "android" ? ({ fontFamily: fonts.androidSans } as const) : undefined;

/** The app's text: the system font on iOS and the web, DM Sans on Android. */
export function Text(props: TextProps) {
  return family === undefined ? (
    <SystemText {...props} />
  ) : (
    <SystemText {...props} style={[family, props.style]} />
  );
}

/** A text field in the same typeface as the text around it. */
export function TextInput(props: ComponentProps<typeof SystemTextInput>) {
  return family === undefined ? (
    <SystemTextInput {...props} />
  ) : (
    <SystemTextInput {...props} style={[family, props.style]} />
  );
}

/** What a ref to the app's text field holds: the system's field. */
export type TextInputRef = TextInputInstance;
