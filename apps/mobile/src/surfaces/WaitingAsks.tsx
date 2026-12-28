import { useCallback, useLayoutEffect, useMemo, useState, type ReactNode } from "react";
import { AccessibilityInfo, Keyboard, StyleSheet, View } from "react-native";
import { Text } from "../ui/Text";
import { useTheme } from "../../design-system";
import { mobileTypography } from "../theme/tokens";
import { MOBILE_COPY } from "../copy";
import { IconButton } from "../ui/IconButton";
import { AskStackContext, type AnswerFocus } from "./AskSlot";

/**
 * What waits on the person in a thread, one ask at a time with a count. Each
 * kind of ask reads and answers its own (an approval, a question, a secret, a
 * proposal), so three at once drew three cards one under the other and the
 * first could leave the screen before it was read (maintainer request,
 * 2026-11-30). Every ask stays mounted, so an answer half written is kept
 * while another is looked at; the oldest shows first, a newer one never takes
 * its place, and answering one shows the next.
 */
export function WaitingAsks(props: {
  readonly children: ReactNode;
  readonly requestId?: string | undefined;
  readonly reviewId?: string | undefined;
  readonly review?: "waiting" | "completed" | undefined;
  readonly onWaitingChange?: (waiting: boolean) => void;
  readonly onAnswerFocus?: ((focus: AnswerFocus) => void) | undefined;
}) {
  const { colors } = useTheme();
  // The ask in view is held by name, not by its place in the line: a place
  // left pointing past the end, after the last ask was answered, was taken by
  // the next ask to arrive, which then replaced the one being read.
  const [waiting, setWaiting] = useState<{
    readonly ids: ReadonlyArray<string>;
    readonly shown: string | undefined;
  }>({ ids: [], shown: undefined });
  const enter = useCallback(
    (id: string) =>
      setWaiting((held) =>
        held.ids.includes(id) ? held : { ids: [...held.ids, id], shown: held.shown ?? id },
      ),
    [],
  );
  const leave = useCallback(
    (id: string) =>
      setWaiting((held) => {
        const left = held.ids.indexOf(id);
        if (left === -1) return held;
        const ids = held.ids.filter((one) => one !== id);
        // An answered ask leaves, and the next one takes its place.
        const shown = held.shown === id ? ids[Math.min(left, ids.length - 1)] : held.shown;
        return { ids, shown };
      }),
    [],
  );
  // A review stays on the named request even while a different card loads first.
  // In an ordinary thread the pager can still explicitly select another card.
  const [picked, pick] = useState<string>();
  const requested =
    props.requestId === undefined ? undefined : JSON.stringify(props.requestId) + ":";
  const match = requested && waiting.ids.find((id) => id.startsWith(requested));
  const ids = useMemo(() => {
    if (props.review === "completed") return [];
    // Some listed decisions have a journal identity but no answerable card
    // on this phone. Another prompt in the same thread must not take its place.
    if (props.review === "waiting" && (requested || props.reviewId !== undefined))
      return match ? [match] : [];
    return waiting.ids;
  }, [match, props.review, props.reviewId, requested, waiting.ids]);
  const shown =
    picked && ids.includes(picked)
      ? picked
      : match && ids.includes(match)
        ? match
        : waiting.shown && ids.includes(waiting.shown)
          ? waiting.shown
          : ids[0];
  const { onWaitingChange } = props;
  const pending = ids.length > 0;
  useLayoutEffect(() => {
    onWaitingChange?.(pending);
    return () => onWaitingChange?.(false);
  }, [onWaitingChange, pending]);
  const at = Math.max(0, shown === undefined ? 0 : ids.indexOf(shown));
  const stack = useMemo(() => {
    const step = (to: number) => {
      const next = ids[to];
      if (next === undefined) return;
      Keyboard.dismiss();
      pick(next);
      setWaiting((held) => (held.ids.includes(next) ? { ...held, shown: next } : held));
      AccessibilityInfo.announceForAccessibility(MOBILE_COPY.asksWaiting(to + 1, ids.length));
    };
    const pager =
      ids.length < 2 ? null : (
        <View style={styles.pager} testID="mobile-thread-asks-pager">
          <IconButton
            accessibilityLabel={MOBILE_COPY.asksPrevious}
            disabled={at === 0}
            iconSize={17}
            name="chevron-back"
            onPress={() => step(at - 1)}
            size={44}
            testID="mobile-thread-asks-previous"
            variant="ghost"
          />
          <Text
            accessibilityLabel={MOBILE_COPY.asksWaiting(at + 1, ids.length)}
            style={[mobileTypography.caption, styles.count, { color: colors.textSecondary }]}
          >
            {MOBILE_COPY.requestPosition(at + 1, ids.length)}
          </Text>
          <IconButton
            accessibilityLabel={MOBILE_COPY.asksNext}
            disabled={at === ids.length - 1}
            iconSize={17}
            name="chevron-forward"
            onPress={() => step(at + 1)}
            size={44}
            testID="mobile-thread-asks-next"
            variant="ghost"
          />
        </View>
      );
    return { enter, leave, shown, pager, onAnswerFocus: props.onAnswerFocus };
  }, [at, colors.textSecondary, enter, ids, leave, props.onAnswerFocus, shown]);
  return <AskStackContext.Provider value={stack}>{props.children}</AskStackContext.Provider>;
}

const styles = StyleSheet.create({
  pager: {
    flexDirection: "row",
    alignItems: "center",
    maxWidth: "100%",
    marginVertical: -6,
    marginRight: -8,
  },
  count: { fontVariant: ["tabular-nums"], flexShrink: 1, textAlign: "center" },
});
