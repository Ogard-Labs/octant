import { memo, useContext, useMemo, type ReactNode } from "react";
import { Pressable, ScrollView, StyleSheet, View, type TextStyle } from "react-native";
import { Text } from "./Text";
import { MessageActionsDisabledContext } from "./MessageActionsDisabledContext";
import * as Clipboard from "expo-clipboard";
import { Icon } from "./Icon";
import { fonts, radii, space, typography, useTheme } from "../../design-system";
import { parseMarkdownBlocks, type MarkdownBlock } from "./messageDocument";
import { grammarForFence } from "./codeHighlight";
import { HighlightedCode } from "./HighlightedCode";
import { findPromptTokens, type PromptTokenKind } from "./promptTokens";
import { useCodeHighlight } from "./useCodeHighlight";

export interface MessageBlocksProps {
  readonly text: string;
  readonly tone: "user" | "assistant";
  readonly testID?: string;
  /**
   * Opens a file the reply links or names in inline code, by the path as the
   * reply wrote it. Only the system's own text draws those links; plain
   * blocks leave the words as they are.
   */
  readonly onOpenCitedFile?: (path: string) => void;
}

function useBlockStyles(tone: MessageBlocksProps["tone"]) {
  const { colors } = useTheme();
  const user = tone === "user";
  const textColor = user ? colors.userBubbleText : colors.textPrimary;
  // A reply's heading takes the strong ink, as on the desktop; a person's own
  // message keeps one ink on its bubble.
  const headingColor = user ? colors.userBubbleText : colors.textStrong;
  const muted = user ? colors.onBubbleMuted : colors.textSecondary;
  const codeBg = user ? colors.onBubbleFill : colors.surfaceSolid;
  const codeBorder = user ? colors.onBubbleStroke : colors.glassStroke;

  return useMemo(
    () =>
      StyleSheet.create({
        stack: { gap: space.sm },
        paragraph: {
          color: textColor,
          fontSize: typography.body.fontSize,
          lineHeight: typography.body.lineHeight,
        },
        heading: {
          color: headingColor,
          fontWeight: "600",
          letterSpacing: -0.2,
          marginTop: 2,
        },
        listItem: {
          color: textColor,
          fontSize: typography.body.fontSize,
          lineHeight: typography.body.lineHeight,
        },
        codeWrap: {
          borderRadius: radii.sm,
          backgroundColor: codeBg,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: codeBorder,
          overflow: "hidden",
        },
        codeHeader: {
          flexDirection: "row",
          alignItems: "center",
          paddingHorizontal: space.sm,
          paddingVertical: 6,
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: codeBorder,
          gap: space.sm,
        },
        codeLang: {
          flex: 1,
          color: muted,
          fontSize: typography.caption.fontSize,
          fontWeight: "500",
          fontFamily: fonts.mono,
          textTransform: "lowercase",
        },
        codeBody: {
          color: textColor,
          fontFamily: fonts.mono,
          fontSize: typography.caption.fontSize,
          lineHeight: typography.body.lineHeight,
          padding: space.sm,
        },
        inlineCode: {
          fontFamily: fonts.mono,
          fontSize: typography.detail.fontSize,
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
      }),
    [codeBg, codeBorder, colors, headingColor, muted, textColor, user],
  );
}

/** Paragraphs, headings, lists and code without a native Markdown renderer. */
export const PlainBlocks = memo(function PlainBlocks(props: MessageBlocksProps) {
  const blocks = useMemo(() => parseMarkdownBlocks(props.text), [props.text]);
  const styles = useBlockStyles(props.tone);

  return (
    <View style={styles.stack} testID={props.testID ?? "mobile-message-blocks"}>
      {blocks.map((block, index) => (
        <BlockView block={block} key={`${block.type}:${index}`} styles={styles} tone={props.tone} />
      ))}
    </View>
  );
});

function CodeBlock(props: {
  readonly code: string;
  readonly language?: string | undefined;
  readonly styles: ReturnType<typeof useBlockStyles>;
  /** Syntax colours are for the reply's ground; a person's bubble has its own fill. */
  readonly colours: boolean;
}) {
  const { colors } = useTheme();
  const { styles } = props;
  const disabled = useContext(MessageActionsDisabledContext);
  const lines = useCodeHighlight(
    props.code,
    props.colours ? grammarForFence(props.language) : undefined,
  );
  return (
    <View style={styles.codeWrap} testID="mobile-message-code-block">
      <View style={styles.codeHeader}>
        <Text style={styles.codeLang}>{props.language ?? "code"}</Text>
        {disabled ? null : (
          <Pressable
            accessibilityLabel="Copy code"
            accessibilityRole="button"
            hitSlop={8}
            onPress={() => {
              void Clipboard.setStringAsync(props.code);
            }}
            testID="mobile-message-code-copy"
          >
            <Icon color={colors.textTertiary} name="copy-outline" size={14} />
          </Pressable>
        )}
      </View>
      {/* Long lines scroll; wrapped code reads as other code. */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <HighlightedCode
          code={props.code}
          lines={lines}
          selectable={!disabled}
          style={styles.codeBody}
        />
      </ScrollView>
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
  readonly tone: MessageBlocksProps["tone"];
}) {
  const { block, styles } = props;
  switch (block.type) {
    case "heading":
      return (
        <Text
          style={[
            styles.heading,
            // Headings inside a reply are labels, not page titles (docs/design/thread-view.md › Transcript).
            {
              fontSize: block.level === 1 ? typography.title.fontSize : typography.body.fontSize,
            },
          ]}
        >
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
                  accessibilityLabel={`${checked ? "Checked" : "Unchecked"}: ${label}`}
                  key={`${index}:${item.slice(0, 12)}`}
                  style={styles.listItem}
                >
                  {checked ? "☑ " : "☐ "}
                  {renderInline(label, styles, props.tone === "user")}
                </Text>
              );
            }
            return (
              <Text key={`${index}:${item.slice(0, 12)}`} style={styles.listItem}>
                {block.ordered ? `${index + 1}. ` : "• "}
                {renderInline(item, styles, props.tone === "user")}
              </Text>
            );
          })}
        </View>
      );
    case "code":
      return (
        <CodeBlock
          code={block.code}
          colours={props.tone === "assistant"}
          language={block.language}
          styles={styles}
        />
      );
    case "paragraph":
      return (
        <Text style={styles.paragraph}>
          {renderInline(block.text, styles, props.tone === "user")}
        </Text>
      );
  }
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
  const chunks = text.split(/(`[^`]+`)/g);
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
