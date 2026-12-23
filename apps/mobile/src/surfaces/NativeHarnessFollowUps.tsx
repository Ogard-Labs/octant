import { useState } from "react";
import { StyleSheet, View } from "react-native";
import {
  activateMobileNativeHarnessFollowUp,
  previewMobileNativeHarnessFollowUp,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import type {
  NativeHarnessFollowUpActivationResult,
  NativeHarnessFollowUpCreation,
  NativeHarnessFollowUpPreview,
  NativeHarnessFollowUpSet,
  NativeHarnessFollowUpSuggestion,
  OctantMode,
} from "@octant/contracts";
import { GlassChip, radii, useTheme } from "../../design-system";
import { MOBILE_COPY } from "../copy";
import { mobileSpacing, mobileTypography } from "../theme/tokens";
import { Text } from "../ui/Text";
import { ToolButton } from "../ui/ToolButton";

/** The thread a suggestion started, enough of it to open. */
export interface StartedFollowUpThread {
  readonly mode: OctantMode;
  readonly threadId: string;
  readonly title: string;
  readonly projectId?: string | undefined;
}

interface FollowUpOutcome {
  readonly words: string;
  readonly started?: StartedFollowUpThread | undefined;
  /** The computer did not send the prompt, so it waits in a draft instead. */
  readonly seeds: boolean;
}

function startedThread(created: NativeHarnessFollowUpCreation): StartedFollowUpThread | undefined {
  if (created.kind === "same-thread" || created.threadId === undefined) return undefined;
  return {
    mode: created.mode,
    threadId: created.threadId,
    title: created.title,
    ...(created.projectId === undefined ? {} : { projectId: String(created.projectId) }),
  };
}

/**
 * What to say after a suggestion was used. The computer has normally sent the
 * prompt already, so only a reply that says it did not leaves it to the person.
 */
function outcomeOf(
  result: Extract<NativeHarnessFollowUpActivationResult, { readonly kind: "follow-up-activated" }>,
): FollowUpOutcome {
  const { created } = result;
  const delivery = result.delivery ?? (result.sent === true ? "sent" : undefined);
  if (created.kind === "same-thread") {
    switch (delivery) {
      case "sent":
        return { words: MOBILE_COPY.followUpSent, seeds: false };
      case "queued":
        return { words: MOBILE_COPY.followUpQueued, seeds: false };
      case "unconfirmed":
        return { words: MOBILE_COPY.followUpUnconfirmed, seeds: false };
      case undefined:
        return { words: MOBILE_COPY.followUpInDraft, seeds: true };
    }
  }
  const started = startedThread(created);
  switch (delivery) {
    case "sent":
      return { words: MOBILE_COPY.followUpStarted(created.title), started, seeds: false };
    case "queued":
      return { words: MOBILE_COPY.followUpStartedQueued(created.title), started, seeds: false };
    case "unconfirmed":
      return {
        words: MOBILE_COPY.followUpStartedUnconfirmed(created.title),
        started,
        seeds: false,
      };
    case undefined:
      return {
        words: MOBILE_COPY.followUpStartedDraft(created.title),
        started,
        seeds: started !== undefined,
      };
  }
}

function runsWhere(created: NativeHarnessFollowUpCreation): string {
  if (created.kind === "same-thread") return MOBILE_COPY.followUpRunsHere;
  if (created.kind === "new-worktree") return MOBILE_COPY.followUpStartsWorktree;
  return created.mode === "chat"
    ? MOBILE_COPY.followUpStartsChat
    : MOBILE_COPY.followUpStartsThread;
}

function confirmLabel(created: NativeHarnessFollowUpCreation): string {
  if (created.kind === "same-thread") return MOBILE_COPY.followUpHere;
  if (created.kind === "new-worktree") return MOBILE_COPY.followUpNewWorktree;
  return created.mode === "chat" ? MOBILE_COPY.followUpNewChat : MOBILE_COPY.followUpNewThread;
}

/**
 * The next tasks the lead suggested, at the end of the thread. A tap shows what
 * one would start; its button names where it runs and starts it.
 */
export function NativeHarnessFollowUps(props: {
  readonly transport: MobileRemoteTransport;
  readonly threadId: string;
  readonly followUps: NativeHarnessFollowUpSet | undefined;
  readonly activatedIds: ReadonlyArray<string>;
  readonly busy: boolean;
  /** Runs one action at a time; its answer is why it did not happen. */
  readonly run: (action: () => Promise<string | undefined>) => Promise<string | undefined>;
  /** Puts an unsent prompt in this thread's draft, or in the started thread's. */
  readonly onSeedDraft: (prompt: string, started: StartedFollowUpThread | undefined) => void;
  readonly onOpenThread: (thread: StartedFollowUpThread) => void;
}) {
  const { colors } = useTheme();
  const [preview, setPreview] = useState<NativeHarnessFollowUpPreview>();
  const [said, setSaid] = useState<{
    readonly words: string;
    readonly started?: StartedFollowUpThread | undefined;
  }>();
  const open = (props.followUps?.suggestions ?? []).filter(
    (suggestion) => !props.activatedIds.includes(String(suggestion.id)),
  );
  const shown = open.some((suggestion) => suggestion.id === preview?.suggestion.id)
    ? preview
    : undefined;
  if (open.length === 0 && said === undefined) return null;

  const look = async (suggestion: NativeHarnessFollowUpSuggestion) => {
    const refused = await props.run(async () => {
      const next = await previewMobileNativeHarnessFollowUp({
        transport: props.transport,
        threadId: props.threadId,
        suggestionId: String(suggestion.id),
      });
      setPreview(next);
      return next === undefined ? MOBILE_COPY.followUpNoPreview : undefined;
    });
    setSaid(refused === undefined ? undefined : { words: refused });
  };
  const start = async (chosen: NativeHarnessFollowUpPreview) => {
    const turnId = props.followUps?.turnId;
    if (turnId === undefined) return;
    const refused = await props.run(async () => {
      const result = await activateMobileNativeHarnessFollowUp({
        transport: props.transport,
        threadId: props.threadId,
        turnId: String(turnId),
        suggestionId: String(chosen.suggestion.id),
      });
      if (result?.kind !== "follow-up-activated") {
        return result?.message ?? MOBILE_COPY.followUpNotStarted;
      }
      const outcome = outcomeOf(result);
      if (outcome.seeds) props.onSeedDraft(chosen.suggestion.prompt, outcome.started);
      setPreview(undefined);
      setSaid(outcome);
      return undefined;
    });
    if (refused !== undefined) setSaid({ words: refused });
  };

  const started = said?.started;
  return (
    <View style={styles.group} testID="mobile-native-harness-follow-ups">
      {open.length === 0 ? null : (
        <View style={styles.chips}>
          {open.map((suggestion) => (
            <GlassChip
              active={suggestion.id === shown?.suggestion.id}
              key={String(suggestion.id)}
              label={suggestion.title}
              onPress={() => void look(suggestion)}
              testID={`mobile-native-harness-follow-up-${String(suggestion.id)}`}
            />
          ))}
        </View>
      )}
      {shown === undefined ? null : (
        <View
          style={[
            styles.preview,
            { backgroundColor: colors.surfaceElevatedSolid, borderColor: colors.border },
          ]}
          testID="mobile-native-harness-preview"
        >
          <Text style={[mobileTypography.caption, { color: colors.textSecondary }]}>
            {runsWhere(shown.wouldCreate)}
          </Text>
          <Text style={[mobileTypography.rowLabel, { color: colors.textStrong }]}>
            {shown.suggestion.title}
          </Text>
          <Text style={[mobileTypography.detail, { color: colors.textPrimary }]}>
            {shown.suggestion.prompt}
          </Text>
          <View style={styles.actions}>
            <ToolButton
              label={MOBILE_COPY.followUpCancel}
              onPress={() => setPreview(undefined)}
              testID="mobile-native-harness-follow-up-cancel"
            />
            <ToolButton
              busy={props.busy}
              label={confirmLabel(shown.wouldCreate)}
              onPress={() => void start(shown)}
              primary
              testID="mobile-native-harness-confirm"
            />
          </View>
        </View>
      )}
      {said === undefined ? null : (
        <View style={styles.said}>
          <Text
            accessibilityLiveRegion="polite"
            style={[mobileTypography.caption, styles.words, { color: colors.textSecondary }]}
            testID="mobile-native-harness-follow-up-said"
          >
            {said.words}
          </Text>
          {started === undefined ? null : (
            <ToolButton
              accessibilityLabel={`${MOBILE_COPY.followUpOpen} ${started.title}`}
              label={MOBILE_COPY.followUpOpen}
              onPress={() => props.onOpenThread(started)}
              testID="mobile-native-harness-follow-up-open"
              tonal
            />
          )}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  group: { gap: mobileSpacing.sm },
  // The chips draw 32pt and reach 44 with their slop, so the rows keep apart.
  chips: { flexDirection: "row", flexWrap: "wrap", columnGap: mobileSpacing.sm, rowGap: 12 },
  preview: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.md,
    padding: mobileSpacing.md,
    gap: mobileSpacing.xs,
  },
  actions: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "flex-end",
    gap: mobileSpacing.sm,
  },
  said: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    columnGap: mobileSpacing.sm,
  },
  words: { flexShrink: 1 },
});
