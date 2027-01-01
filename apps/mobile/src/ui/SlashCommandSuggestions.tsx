import type { ProviderMention, ProviderSlashCommand } from "@octant/contracts";
import { insertAtMentionText } from "@octant/domain/agent-mentions";
import { useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet } from "react-native";
import { Text } from "./Text";
import { radii, space, typography, useTheme } from "../../design-system";
import { hapticSelect } from "./haptics";
import {
  matchingComposerCommandsAndSkills,
  skillMentionToken,
  slashCommandQuery,
} from "./slashCommands";
import { t, tShared } from "../language/translate";

export interface SlashCommandSuggestionsProps {
  /** What the draft says so far. */
  readonly maxHeight: number;
  readonly draft: string;
  /** Caret/selection range for mid-sentence `$` skill suggestions. */
  readonly selection?: { readonly start: number; readonly end: number } | undefined;
  /** Caret position fallback when only the end offset is passed. */
  readonly selectionEnd?: number | undefined;
  /** The commands the chosen model's provider account lists; none offers nothing. */
  readonly commands: ReadonlyArray<ProviderSlashCommand> | undefined;
  /** The provider account's own skills and plugins; skills appear in `/` and `$`. */
  readonly mentions?: ReadonlyArray<ProviderMention> | undefined;
  /** The provider account's name, so a row says whose command or skill it is. */
  readonly providerLabel: string;
  /** Choosing an item writes its command or skill reference and optional caret into the draft. */
  readonly onChoose: (draft: string, caret?: number) => void;
}

/**
 * The provider's own commands and skills while a message begins with `/`, and
 * skills at any word boundary when `$` is typed.
 */
export function SlashCommandSuggestions(props: SlashCommandSuggestionsProps) {
  const { colors } = useTheme();
  const [dismissed, setDismissed] = useState<
    { readonly draft: string; readonly caret: number } | undefined
  >();
  const styles = useMemo(
    () =>
      StyleSheet.create({
        list: {
          flexGrow: 0,
          marginBottom: space.xs,
          borderRadius: radii.md,
          overflow: "hidden",
          backgroundColor: colors.glassFillThin,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.glassStroke,
        },
        row: { paddingHorizontal: space.md, paddingVertical: space.sm, gap: 2 },
        pressed: { backgroundColor: colors.controlHover },
        name: { color: colors.textPrimary, fontSize: typography.body.fontSize, fontWeight: "500" },
        detail: { color: colors.textSecondary, fontSize: typography.caption.fontSize },
      }),
    [colors],
  );

  // Suppress suggestions while text is actively selected (non-collapsed selection).
  if (props.selection !== undefined && props.selection.start !== props.selection.end) return null;
  const caret = props.selection?.end ?? props.selectionEnd;
  if (
    dismissed !== undefined &&
    dismissed.draft === props.draft &&
    dismissed.caret === (caret ?? props.draft.length)
  ) {
    return null;
  }
  const slashQuery = slashCommandQuery(props.draft);
  const skillToken = slashQuery === undefined ? skillMentionToken(props.draft, caret) : undefined;
  if (slashQuery === undefined && skillToken === undefined) return null;
  const trigger = slashQuery !== undefined ? "slash" : "skill";
  const query = slashQuery ?? skillToken?.query ?? "";
  const matches = matchingComposerCommandsAndSkills({
    commands: props.commands,
    mentions: props.mentions,
    query,
    trigger,
  });
  if (matches.length === 0) return null;

  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      style={[styles.list, { maxHeight: props.maxHeight }]}
      testID={trigger === "skill" ? "mobile-skill-suggestions" : "mobile-slash-suggestions"}
    >
      {matches.map((item) => {
        const owner =
          props.providerLabel.length === 0
            ? undefined
            : item.kind === "skill"
              ? item.scope === "project"
                ? t`Project · ${props.providerLabel}'s own skill`
                : t`${props.providerLabel}'s own skill`
              : t`${props.providerLabel}'s own`;
        const detail = [owner, item.argumentHint, item.description]
          .filter((part) => part !== undefined && part.length > 0)
          .join(" · ");
        return (
          <Pressable
            accessibilityLabel={`${item.name}, ${tShared(detail)}`}
            accessibilityRole="button"
            key={item.key}
            onPress={() => {
              hapticSelect();
              if (skillToken !== undefined) {
                const inserted = insertAtMentionText(props.draft, skillToken, item.name);
                setDismissed({ draft: inserted.draft, caret: inserted.caret });
                props.onChoose(inserted.draft, inserted.caret);
              } else {
                setDismissed({ draft: item.insertText, caret: item.insertText.length });
                props.onChoose(item.insertText, item.insertText.length);
              }
            }}
            style={({ pressed }) => [styles.row, pressed ? styles.pressed : null]}
            testID={`mobile-slash-${item.name.slice(1)}`}
          >
            <Text numberOfLines={1} style={styles.name}>
              {item.name}
            </Text>
            <Text numberOfLines={2} style={styles.detail}>
              {tShared(detail)}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}
