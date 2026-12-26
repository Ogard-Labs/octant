import { createContext, useContext, type ComponentProps } from "react";
import {
  Platform,
  StyleSheet,
  // The one place the system's own are named: everything else draws these.
  Text as SystemText,
  TextInput as SystemTextInput,
  type StyleProp,
  type TextInputInstance,
  type TextProps,
  type TextStyle,
} from "react-native";
import { fonts } from "../../design-system/tokens";
import { sizedText, TextSizesContext } from "./textSizes";

/**
 * The family the app's text is drawn in, where the app names one. Android has
 * no app-wide default typeface for React Native text, so each element names
 * it; a style that names its own family (code, in the monospace font) comes
 * after and wins.
 */
const family = Platform.OS === "android" ? ({ fontFamily: fonts.androidSans } as const) : undefined;

/** The kind of the text this one sits inside, whose typeface and size it takes. */
const InsideText = createContext<"interface" | "code" | undefined>(undefined);

/**
 * The app's text: the system font on iOS and the web, DM Sans on Android, at
 * the size the person chose for its kind. Text in the monospace font is code;
 * all other text is the interface's. Only the outermost text of a run names the
 * family and the kind. Text inside text inherits its parent's typeface, and
 * naming DM Sans on each coloured token of a code block took it out of the
 * block's monospace font.
 */
export function Text(props: TextProps) {
  const inside = useContext(InsideText);
  const sizes = useContext(TextSizesContext);
  const kind = inside ?? kindOf(props.style);
  const sized =
    // A text that ignores the system's size ignores this one too.
    props.allowFontScaling === false
      ? { style: props.style, limit: props.maxFontSizeMultiplier }
      : sizedText({
          style: props.style,
          size: sizes[kind],
          limit: props.maxFontSizeMultiplier,
          inside: inside !== undefined,
        });
  return (
    <SystemText
      {...props}
      {...(sized.limit === undefined ? {} : { maxFontSizeMultiplier: sized.limit })}
      style={inside !== undefined || family === undefined ? sized.style : [family, sized.style]}
    >
      <InsideText.Provider value={kind}>{props.children}</InsideText.Provider>
    </SystemText>
  );
}

/** A text field in the same typeface and size as the text around it. */
export function TextInput(props: ComponentProps<typeof SystemTextInput>) {
  const sizes = useContext(TextSizesContext);
  const sized = sizedText({
    style: props.style,
    size: sizes[kindOf(props.style)],
    limit: props.maxFontSizeMultiplier,
    inside: false,
  });
  return (
    <SystemTextInput
      {...props}
      {...(sized.limit === undefined ? {} : { maxFontSizeMultiplier: sized.limit })}
      style={family === undefined ? sized.style : [family, sized.style]}
    />
  );
}

function kindOf(style: StyleProp<TextStyle>): "interface" | "code" {
  return StyleSheet.flatten(style)?.fontFamily === fonts.mono ? "code" : "interface";
}

/** What a ref to the app's text field holds: the system's field. */
export type TextInputRef = TextInputInstance;
