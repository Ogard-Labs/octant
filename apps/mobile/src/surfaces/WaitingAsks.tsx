import { useCallback, useMemo, useState, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { Text } from "../ui/Text";
import { space, typography, useTheme } from "../../design-system";
import { MOBILE_COPY } from "../copy";
import { IconButton } from "../ui/IconButton";
import { AskStackContext } from "./AskSlot";

/**
 * What waits on the person in a thread, one ask at a time with a count. Each
 * kind of ask reads and answers its own (an approval, a question, a secret, a
 * proposal), so three at once drew three cards one under the other and the
 * first could leave the screen before it was read (maintainer request,
 * 2026-11-30). Every ask stays mounted, so an answer half written is kept
 * while another is looked at; the oldest shows first, a newer one never takes
 * its place, and answering one shows the next.
 */
export function WaitingAsks(props: { readonly children: ReactNode }) {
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
  const { ids, shown } = waiting;
  const at = Math.max(0, shown === undefined ? 0 : ids.indexOf(shown));
  const step = (to: number) => setWaiting((held) => ({ ...held, shown: held.ids[to] }));
  const stack = useMemo(() => ({ enter, leave, shown }), [enter, leave, shown]);
  const styles = useMemo(
    () =>
      StyleSheet.create({
        pager: {
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingLeft: space.md,
          paddingRight: space.sm,
        },
        count: {
          color: colors.textSecondary,
          fontSize: typography.section.fontSize,
          fontWeight: typography.section.fontWeight,
          fontVariant: ["tabular-nums"],
        },
        steps: { flexDirection: "row", alignItems: "center" },
      }),
    [colors],
  );
  return (
    <AskStackContext.Provider value={stack}>
      {ids.length < 2 ? null : (
        <View style={styles.pager} testID="mobile-thread-asks-pager">
          <Text accessibilityLiveRegion="polite" style={styles.count}>
            {MOBILE_COPY.asksWaiting(at + 1, ids.length)}
          </Text>
          <View style={styles.steps}>
            <IconButton
              accessibilityLabel={MOBILE_COPY.asksPrevious}
              disabled={at === 0}
              iconSize={18}
              name="chevron-back"
              onPress={() => step(at - 1)}
              size={44}
              testID="mobile-thread-asks-previous"
              variant="ghost"
            />
            <IconButton
              accessibilityLabel={MOBILE_COPY.asksNext}
              disabled={at === ids.length - 1}
              iconSize={18}
              name="chevron-forward"
              onPress={() => step(at + 1)}
              size={44}
              testID="mobile-thread-asks-next"
              variant="ghost"
            />
          </View>
        </View>
      )}
      {props.children}
    </AskStackContext.Provider>
  );
}
