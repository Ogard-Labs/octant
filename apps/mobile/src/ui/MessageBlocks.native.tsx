import { memo, useMemo } from "react";
import * as Clipboard from "expo-clipboard";
import { Alert, Linking, StyleSheet, View } from "react-native";
import { MOBILE_COPY } from "../copy";
import { EnrichedMarkdownText, type MarkdownStyle } from "react-native-enriched-markdown";
import { fonts, radii, space, typography, useTheme, type ThemeColors } from "../../design-system";
import { PlainBlocks, ReplyCode, type MessageBlocksProps } from "./PlainBlocks";
import { citedFilePathFromReplyLink, replySegments } from "./replyMarkdown";
import { useWhileHere } from "./useWhileHere";

/**
 * Asks first, with the address written out: a reply can name one place and
 * lead to another, and opening it tells that place whatever the address holds.
 */
function offerLink(url: string, whileHere: (act: () => void) => () => void): void {
  if (!/^https?:\/\//i.test(url)) return;
  let host = url;
  try {
    host = new URL(url).host;
  } catch {
    return;
  }
  Alert.alert(MOBILE_COPY.linkOpen(host), url, [
    { text: "Cancel", style: "cancel" },
    { text: MOBILE_COPY.linkCopy, onPress: whileHere(() => void Clipboard.setStringAsync(url)) },
    { text: MOBILE_COPY.linkOpenAction, onPress: whileHere(() => void Linking.openURL(url)) },
  ]);
}

/** A reply as the system's own text: selection, the edit menu, links and tables. */
export const MessageBlocks = memo(function MessageBlocks(props: MessageBlocksProps) {
  return props.tone === "user" ? <PlainBlocks {...props} /> : <Reply {...props} />;
});

/** A reply's markdown in theme colours; the library's own defaults are light-mode ink. */
export function replyMarkdownStyle(colors: ThemeColors): MarkdownStyle {
  const body = { color: colors.textPrimary, fontSize: typography.body.fontSize };
  const reading = { ...body, lineHeight: typography.body.lineHeight, marginBottom: 10 };
  // A heading inside a reply is a label, not a page's title.
  const label = {
    ...body,
    color: colors.textStrong,
    fontWeight: "600",
    marginTop: 10,
    marginBottom: 4,
  } as const;
  return {
    paragraph: { ...reading, marginTop: 0 },
    h1: { ...label, fontSize: typography.title.fontSize },
    h2: label,
    h3: label,
    h4: label,
    h5: label,
    h6: label,
    list: {
      ...reading,
      // A shared column keeps wrapped lines aligned across bullets, tasks and
      // single-digit steps. The renderer widens it for longer numbers.
      markerMinWidth: space.md,
      marginLeft: space.md,
      gapWidth: space.sm,
      bulletColor: colors.textSecondary,
      markerColor: colors.textSecondary,
      itemSpacing: space.xs,
    },
    strong: { color: colors.textPrimary },
    link: { color: colors.accent, underline: false },
    code: {
      fontFamily: fonts.mono,
      fontSize: typography.detail.fontSize,
      color: colors.textSecondary,
      backgroundColor: "transparent",
      borderColor: "transparent",
    },
    blockquote: {
      ...body,
      color: colors.textSecondary,
      borderColor: colors.hairlineStrong,
      borderWidth: 2,
      gapWidth: 12,
      backgroundColor: "transparent",
      marginBottom: 10,
    },
    thematicBreak: {
      color: colors.hairlineStrong,
      height: StyleSheet.hairlineWidth,
      marginTop: 8,
      marginBottom: 16,
    },
    table: {
      ...reading,
      headerTextColor: colors.textStrong,
      headerBackgroundColor: colors.control,
      rowEvenBackgroundColor: "transparent",
      rowOddBackgroundColor: "transparent",
      borderColor: colors.hairline,
      borderWidth: StyleSheet.hairlineWidth,
      borderRadius: radii.sm,
      cellPaddingHorizontal: space.sm,
      cellPaddingVertical: space.sm,
    },
    // Unchecked items take the list's colour above. The library's own checked
    // text is black, which a dark card hid.
    taskList: {
      checkboxSize: space.md,
      checkedColor: colors.accent,
      checkmarkColor: colors.accentForeground,
      borderColor: colors.textTertiary,
      checkedTextColor: colors.textSecondary,
    },
  };
}

function Reply(props: MessageBlocksProps) {
  const { colors } = useTheme();
  const whileHere = useWhileHere();
  const openCitedFile = props.onOpenCitedFile;
  const citesFiles = openCitedFile !== undefined;
  const segments = useMemo(
    () => replySegments(props.text, { citedFiles: citesFiles }),
    [citesFiles, props.text],
  );
  const pressLink = (url: string) => {
    const path = citedFilePathFromReplyLink(url);
    if (path !== undefined && openCitedFile !== undefined) openCitedFile(path);
    else offerLink(url, whileHere);
  };
  const markdownStyle = useMemo(() => replyMarkdownStyle(colors), [colors]);
  return (
    <View style={{ gap: space.xs }} testID={props.testID ?? "mobile-message-blocks"}>
      {segments.map((segment, index) =>
        segment.kind === "code" ? (
          <ReplyCode
            code={segment.code}
            key={index}
            {...(segment.language === undefined ? {} : { language: segment.language })}
          />
        ) : (
          <EnrichedMarkdownText
            enableBlockContextMenu
            // A long press would load the page to preview it.
            enableLinkPreview={false}
            enableTaskListItemToggle={false}
            flavor="github"
            key={index}
            markdown={segment.markdown}
            markdownStyle={markdownStyle}
            onLinkLongPress={({ url }) => offerLink(url, whileHere)}
            onLinkPress={({ url }) => pressLink(url)}
            // The parser is given no picture; this is what it would be answered.
            resolveImageSource={() => ({ uri: "" })}
            selectable
          />
        ),
      )}
    </View>
  );
}
