import { findTrackerMentionSpans } from "@octant/domain/tracker-mention-policy";
import { Fragment, memo, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  AccessibilityInfo,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
  type TextStyle,
} from "react-native";
import { Text } from "./Text";
import { MessageActionsDisabledContext } from "./MessageActionsDisabledContext";
import * as Clipboard from "expo-clipboard";
import { Icon } from "./Icon";
import { MOBILE_COPY } from "../copy";
import { fonts, radii, space, typography, useTheme } from "../../design-system";
import { parseMarkdownBlocks, type MarkdownBlock } from "./messageDocument";
import { grammarForFence } from "./codeHighlight";
import { HighlightedCode } from "./HighlightedCode";
import { findPromptTokens, type PromptTokenKind } from "./promptTokens";
import { sentSegments } from "./replyMarkdown";
import { transcriptTarget } from "./transcriptLayout";
import { useCodeHighlight } from "./useCodeHighlight";
import { useLinkOffer } from "./useLinkOffer";
import { t } from "../language/translate";

export interface MessageBlocksProps {
  /** Only while a reply is growing, so the finished text stays selectable as one. */
  readonly streaming?: boolean | undefined;
  readonly text: string;
  /** A person's message, a reply, or a reply's thinking: smaller and quieter. */
  readonly tone: "user" | "assistant" | "thinking";
  readonly testID?: string;
  /**
   * Opens a file the reply links or names in inline code, by the path as the
   * reply wrote it. Only the system's own text draws those links; plain
   * blocks leave the words as they are.
   */
  readonly onOpenCitedFile?: (path: string) => void;
}

/** The line a reply's code sits on, at 14. */
export const replyCodeLine = 22;

function useBlockStyles(tone: MessageBlocksProps["tone"]) {
  const { colors } = useTheme();
  const user = tone === "user";
  const quiet = tone === "thinking";
  const textColor = user
    ? colors.userBubbleText
    : quiet
      ? colors.textSecondary
      : colors.textPrimary;

  return useMemo(() => {
    const reading = {
      color: textColor,
      fontSize: quiet ? typography.detail.fontSize : typography.body.fontSize,
      lineHeight: quiet ? 20 : typography.body.lineHeight,
    };
    return StyleSheet.create({
      stack: { gap: space.sm },
      paragraph: reading,
      heading: {
        // A reply's heading takes the strong ink, as on the desktop.
        color: quiet ? textColor : colors.textStrong,
        fontSize: reading.fontSize,
        fontWeight: "600",
        letterSpacing: -0.2,
        marginTop: 2,
      },
      topHeading: { fontSize: quiet ? reading.fontSize : typography.title.fontSize },
      listItem: reading,
      codeWrap: {
        borderRadius: user ? radii.sm : radii.md,
        backgroundColor: user ? colors.onBubbleFill : colors.surfaceSolid,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: user ? colors.onBubbleStroke : colors.hairlineStrong,
        overflow: "hidden",
      },
      codeHeader: {
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "flex-end",
        minHeight: transcriptTarget,
        paddingLeft: space.sm,
        // The bubble's own fill is the control's, so only a reply's block has a strip.
        backgroundColor: user ? "transparent" : colors.control,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: user ? colors.onBubbleStroke : colors.hairlineStrong,
      },
      codeLang: {
        flex: 1,
        color: user ? colors.onBubbleMuted : colors.textSecondary,
        fontSize: typography.caption.fontSize,
        fontWeight: "500",
        textTransform: "lowercase",
      },
      codeCopy: {
        minWidth: transcriptTarget,
        minHeight: transcriptTarget,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        paddingHorizontal: space.sm,
        gap: space.xs,
      },
      codeCopyState: {
        color: user ? colors.onBubbleMuted : colors.textSecondary,
        fontSize: typography.caption.fontSize,
      },
      codeBody: {
        color: user ? textColor : colors.textPrimary,
        fontFamily: fonts.mono,
        fontSize: user ? typography.caption.fontSize : typography.detail.fontSize,
        lineHeight: user ? typography.body.lineHeight : replyCodeLine,
        padding: space.sm,
      },
      // An item a person mentioned: a reference in their sentence, not a box.
      mention: { fontWeight: "500" },
      inlineCode: {
        fontFamily: fonts.mono,
        fontSize: quiet ? typography.caption.fontSize : typography.detail.fontSize,
        color: textColor,
        backgroundColor: user ? colors.onBubbleFill : colors.primarySoft,
        borderRadius: radii.xs,
      },
      promptTokenCommand: {
        fontFamily: fonts.mono,
        fontSize: typography.detail.fontSize,
        fontWeight: "600",
        color: colors.accent,
      },
      promptTokenSkill: {
        fontFamily: fonts.mono,
        fontSize: typography.detail.fontSize,
        fontWeight: "600",
        color: colors.palettePurple,
      },
      promptTokenFile: {
        fontFamily: fonts.mono,
        fontSize: typography.detail.fontSize,
        fontWeight: "500",
        color: colors.paletteTeal,
      },
    });
  }, [colors, quiet, textColor, user]);
}

/**
 * A person's message as they typed it, on every platform; and a reply's
 * paragraphs, headings, lists and code where there is no native Markdown
 * renderer.
 */
export const PlainBlocks = memo(function PlainBlocks(props: MessageBlocksProps) {
  return props.tone === "user" ? <SentBlocks {...props} /> : <ReplyBlocks {...props} />;
});

function SentBlocks(props: MessageBlocksProps) {
  const segments = useMemo(() => sentSegments(props.text), [props.text]);
  const styles = useBlockStyles("user");
  const disabled = useContext(MessageActionsDisabledContext);
  const offerLink = useLinkOffer();
  return (
    <View style={styles.stack} testID={props.testID ?? "mobile-message-blocks"}>
      {segments.map((segment, index) =>
        segment.kind === "code" ? (
          <CodeBlock
            code={segment.code}
            colours={false}
            key={index}
            language={segment.language}
            styles={styles}
          />
        ) : (
          <Text key={index} style={styles.paragraph}>
            {renderSent(segment.markdown, styles, disabled ? undefined : offerLink)}
          </Text>
        ),
      )}
    </View>
  );
}

function ReplyBlocks(props: MessageBlocksProps) {
  const blocks = useMemo(() => parseMarkdownBlocks(props.text), [props.text]);
  const styles = useBlockStyles(props.tone);
  return (
    <View style={styles.stack} testID={props.testID ?? "mobile-message-blocks"}>
      {blocks.map((block, index) => (
        <BlockView block={block} key={`${block.type}:${index}`} styles={styles} />
      ))}
    </View>
  );
}

/** How long the button says how the copy went before it offers another. */
const RECEIPT_MS = 1200;

function CopyCode(props: {
  readonly code: string;
  readonly styles: ReturnType<typeof useBlockStyles>;
}) {
  const { colors } = useTheme();
  const [state, setState] = useState<"idle" | "copied" | "refused">("idle");
  useEffect(() => {
    if (state === "idle") return undefined;
    const timer = setTimeout(() => setState("idle"), RECEIPT_MS);
    return () => clearTimeout(timer);
  }, [state]);
  const copy = async () => {
    const copied = await Clipboard.setStringAsync(props.code).catch(() => false);
    setState(copied ? "copied" : "refused");
    AccessibilityInfo.announceForAccessibility(
      copied ? MOBILE_COPY.codeCopiedSpoken : MOBILE_COPY.codeNotCopiedSpoken,
    );
  };
  const said = state === "copied" ? MOBILE_COPY.codeCopied : MOBILE_COPY.codeNotCopied;
  return (
    <Pressable
      accessibilityLabel={state === "idle" ? MOBILE_COPY.codeCopy : said}
      accessibilityRole="button"
      onPress={() => void copy()}
      style={({ pressed }) => [props.styles.codeCopy, pressed ? { opacity: 0.5 } : null]}
      testID="mobile-message-code-copy"
    >
      <Icon
        color={colors.textTertiary}
        name={state === "copied" ? "checkmark" : "copy-outline"}
        size={14}
      />
      {state === "idle" ? null : <Text style={props.styles.codeCopyState}>{said}</Text>}
    </Pressable>
  );
}

/** Under this width a block wraps its long lines, as the desktop's does. */
const WRAP_UNDER = 480;

function CodeBlock(props: {
  readonly code: string;
  readonly language?: string | undefined;
  readonly styles: ReturnType<typeof useBlockStyles>;
  /** Syntax colours are for the reply's ground; a person's bubble has its own fill. */
  readonly colours: boolean;
}) {
  const { styles } = props;
  const disabled = useContext(MessageActionsDisabledContext);
  const { width: windowWidth } = useWindowDimensions();
  const [narrow, setNarrow] = useState<boolean>();
  const lines = useCodeHighlight(
    props.code,
    props.colours ? grammarForFence(props.language) : undefined,
  );
  const code = (
    <HighlightedCode
      code={props.code}
      lines={lines}
      selectable={!disabled}
      style={styles.codeBody}
    />
  );
  return (
    <View
      onLayout={({ nativeEvent }) => setNarrow(nativeEvent.layout.width < WRAP_UNDER)}
      style={styles.codeWrap}
      testID="mobile-message-code-block"
    >
      {props.language === undefined && disabled ? null : (
        <View style={styles.codeHeader}>
          {props.language === undefined ? null : (
            <Text numberOfLines={1} style={styles.codeLang}>
              {props.language}
            </Text>
          )}
          {disabled ? null : <CopyCode code={props.code} styles={styles} />}
        </View>
      )}
      {/* A phone's column cut the first line mid-word, so long lines wrap there.
          A wider block scrolls and keeps the code's shape. Copy gives the code
          as it was written either way. */}
      {(narrow ?? windowWidth < WRAP_UNDER) ? code : <ScrollView horizontal>{code}</ScrollView>}
    </View>
  );
}

/** A reply's code, in the block every surface draws it in. */
export function ReplyCode(props: { readonly code: string; readonly language?: string }) {
  return <CodeBlock {...props} colours styles={useBlockStyles("assistant")} />;
}

function BlockView(props: {
  readonly block: MarkdownBlock;
  readonly styles: ReturnType<typeof useBlockStyles>;
}) {
  const { block, styles } = props;
  switch (block.type) {
    case "heading":
      return (
        // Headings inside a reply are labels, not page titles (docs/design/thread-view.md › Transcript).
        <Text style={[styles.heading, block.level === 1 ? styles.topHeading : null]}>
          {block.text}
        </Text>
      );
    case "list":
      return (
        <View style={{ gap: 4 }}>
          {block.items.map((item, index) => {
            const task = !block.ordered ? /^\[([ xX])\]\s+([\s\S]*)$/.exec(item) : null;
            if (task !== null) {
              const checked = task[1]?.toLowerCase() === "x";
              const label = task[2] ?? "";
              return (
                <Text
                  accessibilityLabel={`${checked ? t("Checked") : t("Unchecked")}: ${label}`}
                  key={`${index}:${item.slice(0, 12)}`}
                  style={styles.listItem}
                >
                  {checked ? "☑ " : "☐ "}
                  {renderInline(label, styles, false)}
                </Text>
              );
            }
            return (
              <Text key={`${index}:${item.slice(0, 12)}`} style={styles.listItem}>
                {block.ordered ? `${index + 1}. ` : "• "}
                {renderInline(item, styles, false)}
              </Text>
            );
          })}
        </View>
      );
    case "code":
      return <CodeBlock code={block.code} colours language={block.language} styles={styles} />;
    case "paragraph":
      return <Text style={styles.paragraph}>{renderInline(block.text, styles, false)}</Text>;
  }
}

/**
 * A person's words as they typed them. A pull request or issue they mentioned
 * is in the text as a Markdown link, and reads here as its number and title.
 */
function renderSent(
  text: string,
  styles: ReturnType<typeof useBlockStyles>,
  offerLink: ((url: string) => void) | undefined,
): ReactNode {
  const mentions = findTrackerMentionSpans(text);
  if (mentions.length === 0) return renderInline(text, styles, true);
  const nodes: ReactNode[] = [];
  let cursor = 0;
  for (const { start, end, label, title, mention } of mentions) {
    nodes.push(
      <Fragment key={`t:${cursor}`}>
        {renderInline(text.slice(cursor, start), styles, true)}
      </Fragment>,
      <Text
        key={`m:${start}`}
        accessibilityRole={offerLink === undefined ? "text" : "link"}
        onPress={offerLink === undefined ? undefined : () => offerLink(mention.url)}
        style={styles.mention}
      >
        {`${label} ${title}`}
      </Text>,
    );
    cursor = end;
  }
  nodes.push(
    <Fragment key={`t:${cursor}`}>{renderInline(text.slice(cursor), styles, true)}</Fragment>,
  );
  return nodes;
}

function renderPromptSegment(
  text: string,
  tokenStyles: Readonly<Record<PromptTokenKind, TextStyle>>,
  keyPrefix: string,
): ReactNode {
  const matches = findPromptTokens(text);
  if (matches.length === 0) return text;
  const nodes: ReactNode[] = [];
  let cursor = 0;
  for (const match of matches) {
    if (match.start > cursor) {
      nodes.push(<Text key={`${keyPrefix}:p:${cursor}`}>{text.slice(cursor, match.start)}</Text>);
    }
    nodes.push(
      <Text key={`${keyPrefix}:tk:${match.start}`} style={tokenStyles[match.kind]}>
        {match.value}
      </Text>,
    );
    cursor = match.end;
  }
  if (cursor < text.length) {
    nodes.push(<Text key={`${keyPrefix}:p:${cursor}`}>{text.slice(cursor)}</Text>);
  }
  return nodes;
}

function renderInline(
  text: string,
  styles: ReturnType<typeof useBlockStyles>,
  highlightPromptTokens: boolean,
): ReactNode {
  const tokenStyles: Readonly<Record<PromptTokenKind, TextStyle>> = {
    command: styles.promptTokenCommand,
    skill: styles.promptTokenSkill,
    file: styles.promptTokenFile,
  };
  const chunks = text.split(/(`[^`\n]+`)/g);
  if (chunks.length === 1) {
    return highlightPromptTokens ? renderPromptSegment(text, tokenStyles, "s") : text;
  }
  return chunks.map((chunk, index) => {
    if (chunk.startsWith("`") && chunk.endsWith("`") && chunk.length > 2) {
      return (
        <Text key={`c:${index}`} style={styles.inlineCode}>
          {chunk.slice(1, -1)}
        </Text>
      );
    }
    return (
      <Text key={`t:${index}`}>
        {highlightPromptTokens ? renderPromptSegment(chunk, tokenStyles, `t:${index}`) : chunk}
      </Text>
    );
  });
}
