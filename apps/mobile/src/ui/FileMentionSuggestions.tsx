import {
  listMobileThreadMentionFiles,
  type MobileMentionFileCandidate,
  type MobileMentionFileScope,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import { useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet } from "react-native";
import { Text } from "./Text";
import { radii, space, typography, useTheme } from "../../design-system";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { activeFileMentionQuery, applyFileMention } from "./fileMentions";
import { hapticSelect } from "./haptics";
import { Icon } from "./Icon";

export interface FileMentionSuggestionsProps {
  readonly maxHeight: number;
  readonly draft: string;
  readonly selectionEnd?: number | undefined;
  readonly transport: MobileRemoteTransport | undefined;
  readonly scope: MobileMentionFileScope | undefined;
  readonly onChoose: (nextDraft: string, chosenPath: string) => void;
}

const MAX_VISIBLE_ROWS = 6;

/**
 * Offers `@` file mentions from the thread's bound Work folder or Code
 * checkout using only the existing host file listing/search routes.
 */
export function FileMentionSuggestions(props: FileMentionSuggestionsProps) {
  const { colors } = useTheme();
  const active = useMemo(
    () => activeFileMentionQuery(props.draft, props.selectionEnd),
    [props.draft, props.selectionEnd],
  );
  const [candidates, setCandidates] = useState<ReadonlyArray<MobileMentionFileCandidate>>([]);

  useEffect(() => {
    if (active === undefined || props.transport === undefined || props.scope === undefined) {
      setCandidates([]);
      return;
    }
    const controller = new AbortController();
    const transport = props.transport;
    const scope = props.scope;
    const query = active.query;
    const timer = setTimeout(() => {
      void listMobileThreadMentionFiles({
        transport,
        scope,
        query,
        signal: controller.signal,
      }).then((result) => {
        if (controller.signal.aborted) return;
        setCandidates(result.status === "ready" ? result.files.slice(0, MAX_VISIBLE_ROWS) : []);
      });
    }, 180);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [active, props.scope, props.transport]);

  const styles = useMemo(
    () =>
      StyleSheet.create({
        list: {
          marginBottom: space.xs,
          flexGrow: 0,
          borderRadius: radii.md,
          overflow: "hidden",
          backgroundColor: colors.glassFillThin,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.glassStroke,
        },
        row: {
          flexDirection: "row",
          alignItems: "center",
          gap: space.sm,
          minHeight: 40,
          paddingHorizontal: space.md,
          paddingVertical: space.sm,
        },
        pressed: { backgroundColor: colors.controlHover },
        path: {
          flex: 1,
          color: colors.textPrimary,
          fontSize: typography.detail.fontSize,
          fontFamily: typography.mono.fontFamily,
        },
      }),
    [colors],
  );

  if (active === undefined || candidates.length === 0) return null;

  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      style={[styles.list, { maxHeight: props.maxHeight }]}
      testID="mobile-file-mention-suggestions"
    >
      {candidates.map((candidate) => {
        const label = formatScreenshotSafeLabel(candidate.path);
        return (
          <Pressable
            accessibilityLabel={`Mention file ${label}`}
            accessibilityRole="button"
            key={candidate.path}
            onPress={() => {
              hapticSelect();
              props.onChoose(applyFileMention(props.draft, active, candidate.path), candidate.path);
            }}
            style={({ pressed }) => [styles.row, pressed ? styles.pressed : null]}
            testID={`mobile-file-mention-${candidate.path}`}
          >
            <Icon color={colors.textTertiary} name="document-text-outline" size={15} />
            <Text ellipsizeMode="head" numberOfLines={1} style={styles.path}>
              {label}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}
