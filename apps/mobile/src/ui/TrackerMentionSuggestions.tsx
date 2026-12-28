import { searchMobileTrackerMentions, type MobileRemoteTransport } from "@octant/client-runtime";
import { decodeMentionableThreadId, decodeProjectId } from "@octant/contracts";
import type { TrackerMentionCandidate } from "@octant/contracts/tracker-mention-search";
import { applyTrackerMention, parseThreadMentionToken, trackerMentionLabel } from "@octant/domain";
import { useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { radii, space, typography, useTheme } from "../../design-system";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { hapticSelect } from "./haptics";
import { Icon } from "./Icon";
import { Text } from "./Text";
import { trackerMentionInk } from "./statusPresentation";
import { t } from "../language/translate";

export interface TrackerMentionScope {
  readonly readerThreadId?: string | undefined;
  readonly projectId?: string | undefined;
}

export interface TrackerMentionSuggestionsProps {
  readonly maxHeight: number;
  readonly draft: string;
  readonly selectionEnd?: number | undefined;
  readonly transport: MobileRemoteTransport | undefined;
  readonly scope?: TrackerMentionScope | undefined;
  readonly onChoose: (nextDraft: string) => void;
}

const MAX_VISIBLE_ROWS = 6;

/**
 * Offers read-only `#` pull-request and issue mentions from connected GitHub
 * and Linear trackers via `POST /api/thread-mentions/trackers`.
 */
export function TrackerMentionSuggestions(props: TrackerMentionSuggestionsProps) {
  const { colors } = useTheme();
  const active = useMemo(
    () => parseThreadMentionToken(props.draft, props.selectionEnd ?? props.draft.length),
    [props.draft, props.selectionEnd],
  );
  const [candidates, setCandidates] = useState<ReadonlyArray<TrackerMentionCandidate>>([]);

  useEffect(() => {
    if (active === undefined || props.transport === undefined) {
      setCandidates([]);
      return;
    }
    const controller = new AbortController();
    const transport = props.transport;
    const query = active.query;
    const readerThreadId = props.scope?.readerThreadId;
    const projectId = props.scope?.projectId;
    const timer = setTimeout(() => {
      let decodedThreadId: ReturnType<typeof decodeMentionableThreadId> | undefined;
      let decodedProjectId: ReturnType<typeof decodeProjectId> | undefined;
      try {
        if (readerThreadId !== undefined) {
          decodedThreadId = decodeMentionableThreadId(readerThreadId);
        }
      } catch {
        decodedThreadId = undefined;
      }
      try {
        if (projectId !== undefined) {
          decodedProjectId = decodeProjectId(projectId);
        }
      } catch {
        decodedProjectId = undefined;
      }
      void searchMobileTrackerMentions(
        transport,
        {
          query,
          ...(decodedThreadId === undefined ? {} : { readerThreadId: decodedThreadId }),
          ...(decodedProjectId === undefined ? {} : { projectId: decodedProjectId }),
        },
        controller.signal,
      ).then((results) => {
        if (controller.signal.aborted) return;
        setCandidates(results.slice(0, MAX_VISIBLE_ROWS));
      });
    }, 180);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [active, props.scope?.projectId, props.scope?.readerThreadId, props.transport]);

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
          minHeight: 42,
          paddingHorizontal: space.md,
          paddingVertical: space.sm,
        },
        pressed: { backgroundColor: colors.controlHover },
        textWrap: { flex: 1, minWidth: 0, gap: 2 },
        title: {
          color: colors.textPrimary,
          fontSize: typography.detail.fontSize,
          fontWeight: "500",
        },
        meta: {
          color: colors.textSecondary,
          fontSize: typography.meta.fontSize,
        },
      }),
    [colors],
  );

  if (active === undefined || candidates.length === 0) return null;

  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      style={[styles.list, { maxHeight: props.maxHeight }]}
      testID="mobile-tracker-mention-suggestions"
    >
      {candidates.map((candidate) => {
        const label = trackerMentionLabel(candidate);
        const ink = trackerMentionInk(candidate, colors);
        const iconName =
          candidate.kind === "pull-request" ? "git-pull-request-outline" : "checkbox-outline";
        return (
          <Pressable
            accessibilityLabel={t`Mention ${label} ${formatScreenshotSafeLabel(candidate.title)}`}
            accessibilityRole="button"
            key={`${candidate.source}:${candidate.container}:${candidate.id}`}
            onPress={() => {
              hapticSelect();
              const applied = applyTrackerMention(props.draft, active, candidate);
              props.onChoose(applied.draft);
            }}
            style={({ pressed }) => [styles.row, pressed ? styles.pressed : null]}
            testID={`mobile-tracker-mention-${candidate.id}`}
          >
            <Icon color={ink} name={iconName} size={15} />
            <View style={styles.textWrap}>
              <Text numberOfLines={1} style={styles.title}>
                <Text style={{ color: ink }}>{label}</Text> ·{" "}
                {formatScreenshotSafeLabel(candidate.title)}
              </Text>
              <Text numberOfLines={1} style={styles.meta}>
                {formatScreenshotSafeLabel(candidate.container)} ·{" "}
                <Text style={{ color: ink }}>{candidate.state}</Text>
                {candidate.person === undefined
                  ? ""
                  : ` · ${formatScreenshotSafeLabel(candidate.person)}`}
              </Text>
            </View>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}
