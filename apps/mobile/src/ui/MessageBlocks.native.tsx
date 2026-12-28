import { memo, useContext, useMemo } from "react";
import { MessageActionsDisabledContext } from "./MessageActionsDisabledContext";
import { Platform, StyleSheet, useWindowDimensions, View } from "react-native";
import { EnrichedMarkdownText, type MarkdownStyle } from "react-native-enriched-markdown";
import { fonts, radii, space, typography, useTheme, type ThemeColors } from "../../design-system";
import { PlainBlocks, ReplyCode, replyCodeLine, type MessageBlocksProps } from "./PlainBlocks";
import {
  citedFilePathFromReplyLink,
  liveParagraphs,
  replySegments,
  threadIdFromReplyLink,
} from "./replyMarkdown";
import { TextSizesContext } from "./textSizes";
import { ThreadLinksContext } from "./threadLinks";
import { useIncreasedContrast } from "./useIncreasedContrast";
import { useLinkOffer } from "./useLinkOffer";

/**
 * No mathematics in a reply: the app carries no renderer for it, and iOS then
 * drew `$(foo) and $(bar)` without its dollar signs.
 */
const MARKDOWN_FLAGS = { latexMath: false } as const;

/** The room between a reply's prose and a code block. */
const SEGMENT_GAP = 12;
const PARAGRAPH_GAP = 10;
/** The room over a heading. */
const HEADING_GAP = 24;

/** iOS takes the larger of two margins that meet, Android both. */
const headingMargin = () => (Platform.OS === "android" ? HEADING_GAP - PARAGRAPH_GAP : HEADING_GAP);

/**
 * How much of the first line's margin a run of prose drops. The renderer draws a
 * heading's margin even where nothing stands over it: at the start of a reply it
 * all goes, and after a code block the room between them counts towards it.
 */
function droppedMargin(markdown: string, first: boolean): number {
  if (!/^ {0,3}#{1,6}[ \t]+[^\s#]/.test(markdown)) return 0;
  return first ? headingMargin() : headingMargin() - (HEADING_GAP - SEGMENT_GAP);
}

/** A reply as the system's own text: selection, the edit menu, links and tables. */
export const MessageBlocks = memo(function MessageBlocks(props: MessageBlocksProps) {
  return props.tone === "user" ? <PlainBlocks {...props} /> : <Reply {...props} />;
});

export interface ReplyLook {
  /** Thinking: a step smaller than the reply and in the quieter ink. */
  readonly quiet?: boolean;
  /** Where a link's colour alone does not set it apart from the prose. */
  readonly underlineLinks?: boolean;
}

/** A reply's markdown in theme colours; the library's own defaults are light-mode ink. */
export function replyMarkdownStyle(
  colors: ThemeColors,
  scale = 1,
  look: ReplyLook = {},
  codeScale = scale,
): MarkdownStyle {
  const quiet = look.quiet === true;
  const ink = quiet ? colors.textSecondary : colors.textPrimary;
  const body = {
    // Android's own face differs by maker; the app draws DM Sans there.
    ...(Platform.OS === "android" ? { fontFamily: fonts.androidSans } : {}),
    color: ink,
    fontSize: (quiet ? typography.detail.fontSize : typography.body.fontSize) * scale,
    lineHeight: (quiet ? 20 : typography.body.lineHeight) * scale,
  };
  const reading = { ...body, marginBottom: PARAGRAPH_GAP };
  // A heading inside a reply is a label, not a page's title.
  const label = {
    ...body,
    color: quiet ? ink : colors.textStrong,
    fontWeight: "600",
    marginTop: headingMargin(),
    marginBottom: 12,
  } as const;
  return {
    paragraph: { ...reading, marginTop: 0 },
    h1: quiet ? label : { ...label, fontSize: typography.title.fontSize * scale },
    h2: label,
    h3: label,
    h4: label,
    h5: label,
    h6: label,
    list: {
      ...reading,
      // A shared column keeps wrapped lines aligned across bullets, tasks and
      // single-digit steps. The renderer widens it for longer numbers.
      // It grows with the text, or a deeper step stood left of its parent's words.
      markerMinWidth: space.md * Math.max(1, scale),
      marginLeft: space.md * Math.max(1, scale),
      gapWidth: space.sm,
      bulletColor: colors.textSecondary,
      markerColor: colors.textSecondary,
      itemSpacing: space.xs,
    },
    strong: { color: ink },
    link: { color: colors.link, underline: look.underlineLinks === true },
    // No fill: the library's hugs the letters, with no room at either end.
    code: {
      fontFamily: fonts.mono,
      fontSize: (quiet ? typography.caption.fontSize : typography.detail.fontSize) * scale,
      color: ink,
      backgroundColor: "transparent",
      borderColor: "transparent",
    },
    // The library draws a block only inside a quote or a deeper list step; it
    // wears the reply's own block (see ReplyCode).
    codeBlock: {
      fontFamily: fonts.mono,
      fontSize: typography.detail.fontSize * codeScale,
      lineHeight: replyCodeLine * codeScale,
      color: colors.textPrimary,
      backgroundColor: colors.surfaceSolid,
      borderColor: colors.hairlineStrong,
      borderWidth: StyleSheet.hairlineWidth,
      borderRadius: radii.md,
      padding: space.sm,
      marginBottom: PARAGRAPH_GAP,
    },
    blockquote: {
      ...body,
      color: colors.textSecondary,
      borderColor: colors.hairlineStrong,
      borderWidth: 2,
      gapWidth: 12,
      backgroundColor: "transparent",
      marginBottom: PARAGRAPH_GAP,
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
  const { colors, accentStyle } = useTheme();
  const increasedContrast = useIncreasedContrast();
  const openCitedFile = props.onOpenCitedFile;
  const citesFiles = openCitedFile !== undefined;
  const threads = useContext(ThreadLinksContext);
  const segments = useMemo(
    () =>
      replySegments(props.text, {
        citedFiles: citesFiles,
        listsThread: (threadId) => threads.titleOf(threadId) !== undefined,
      }),
    [citesFiles, props.text, threads],
  );
  // The iOS inline-code renderer reads UIApplication during off-main layout.
  // Give it sizes from React Native's live Dynamic Type scale exactly once.
  const { fontScale } = useWindowDimensions();
  const sizes = useContext(TextSizesContext);
  const system = Platform.OS === "ios" ? fontScale : 1;
  const scale = system * sizes.interface;
  const codeScale = system * sizes.code;
  const quiet = props.tone === "thinking";
  const underlineLinks = accentStyle === "mono" || increasedContrast;
  const markdownStyle = useMemo(
    () => replyMarkdownStyle(colors, scale, { quiet, underlineLinks }, codeScale),
    [codeScale, colors, quiet, scale, underlineLinks],
  );
  return (
    <View style={{ gap: SEGMENT_GAP }} testID={props.testID ?? "mobile-message-blocks"}>
      {segments.map((segment, index) => {
        if (segment.kind === "code")
          return (
            <StableReplyCode
              code={segment.code}
              key={index}
              {...(segment.language === undefined ? {} : { language: segment.language })}
            />
          );
        const paragraphs = props.streaming ? liveParagraphs(segment.markdown) : [segment.markdown];
        return (
          <View key={index} style={{ gap: PARAGRAPH_GAP }}>
            {paragraphs.map((markdown, part) => (
              <Paragraph
                key={part}
                markdown={markdown}
                markdownStyle={markdownStyle}
                openCitedFile={openCitedFile}
                dropped={part === 0 ? droppedMargin(markdown, index === 0) : 0}
              />
            ))}
          </View>
        );
      })}
    </View>
  );
}

const StableReplyCode = memo(ReplyCode);

// Keep native selection, layout and link handlers intact for completed prose
// while the final paragraph changes. Context changes still redraw the text.
const Paragraph = memo(function Paragraph(props: {
  readonly markdown: string;
  readonly markdownStyle: MarkdownStyle;
  readonly openCitedFile: MessageBlocksProps["onOpenCitedFile"];
  readonly dropped: number;
}) {
  const { markdown, markdownStyle, openCitedFile, dropped } = props;
  const offerLink = useLinkOffer();
  const disabled = useContext(MessageActionsDisabledContext);
  const threads = useContext(ThreadLinksContext);
  const pressLink = (url: string) => {
    const path = citedFilePathFromReplyLink(url);
    const threadId = threadIdFromReplyLink(url);
    if (threadId !== undefined) threads.open(threadId);
    else if (path !== undefined && openCitedFile !== undefined) openCitedFile(path);
    else offerLink(url);
  };
  return (
    // Cut off here rather than laid over the row above, whose touches the
    // empty margin would take.
    <View style={dropped === 0 ? undefined : { overflow: "hidden" }}>
      <EnrichedMarkdownText
        allowFontScaling={Platform.OS !== "ios"}
        enableBlockContextMenu={!disabled}
        // A long press would load the page to preview it.
        enableLinkPreview={false}
        enableTaskListItemToggle={false}
        flavor="github"
        markdown={markdown}
        markdownStyle={markdownStyle}
        md4cFlags={MARKDOWN_FLAGS}
        onLinkLongPress={({ url }) => {
          if (!disabled) offerLink(url);
        }}
        onLinkPress={({ url }) => {
          if (!disabled) pressLink(url);
        }}
        // The parser is given no picture; this is what it would be answered.
        resolveImageSource={() => ({ uri: "" })}
        selectable={!disabled}
        {...(dropped === 0 ? {} : { containerStyle: { marginTop: -dropped } })}
      />
    </View>
  );
});
