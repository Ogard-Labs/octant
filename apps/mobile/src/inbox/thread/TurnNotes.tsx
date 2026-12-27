import type { TurnLoopNotice, TurnStallNotice } from "@octant/contracts";
import { turnLoopNoticeSentence, turnStallNoticeSentence } from "@octant/domain";
import { StyleSheet, View } from "react-native";
import { typography, useTheme } from "../../../design-system";
import { MOBILE_COPY } from "../../copy";
import { Text } from "../../ui/Text";
import type { TurnOutcome } from "./turnOutcome";
import { tShared } from "../../language/translate";

const OUTCOME_WORD: Readonly<Record<TurnOutcome["kind"], string>> = {
  failed: MOBILE_COPY.turnFailed,
  interrupted: MOBILE_COPY.turnInterrupted,
  stopped: MOBILE_COPY.turnStopped,
  waiting: MOBILE_COPY.needsAttention,
};

/** How a turn that did not finish ended, and why in the computer's words, under what it wrote. */
export function TurnOutcomeLine(props: {
  readonly outcome: TurnOutcome | undefined;
  readonly testID: string;
}) {
  const { colors } = useTheme();
  if (props.outcome === undefined) return null;
  const { kind, reason } = props.outcome;
  const ink =
    kind === "failed"
      ? colors.danger
      : kind === "stopped"
        ? colors.textTertiary
        : colors.textSecondary;
  return (
    <View testID={props.testID}>
      <Text style={[styles.word, kind === "stopped" ? null : styles.strong, { color: ink }]}>
        {OUTCOME_WORD[kind]}
      </Text>
      {reason === undefined ? null : (
        <Text selectable style={[styles.word, { color: colors.textSecondary }]}>
          {tShared(reason)}
        </Text>
      )}
    </View>
  );
}

/** One quiet sentence about a turn. It has no box and no colour: nothing here waits on anyone. */
export function TurnNote(props: { readonly children: string; readonly testID?: string }) {
  const { colors } = useTheme();
  return (
    <Text style={[styles.word, { color: colors.textSecondary }]} testID={props.testID}>
      {props.children}
    </Text>
  );
}

/** That the turn repeated itself or went silent. Stop is the composer's own button. */
export function TurnNotices(props: {
  readonly loopNotice?: TurnLoopNotice | undefined;
  readonly stallNotice?: TurnStallNotice | undefined;
  readonly testID: string;
}) {
  return (
    <>
      {props.loopNotice === undefined ? null : (
        <TurnNote testID={`${props.testID}-loop`}>
          {tShared(turnLoopNoticeSentence(props.loopNotice))}
        </TurnNote>
      )}
      {props.stallNotice === undefined ? null : (
        <TurnNote testID={`${props.testID}-stall`}>
          {tShared(turnStallNoticeSentence(props.stallNotice))}
        </TurnNote>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  word: { fontSize: typography.meta.fontSize, lineHeight: typography.meta.lineHeight },
  strong: { fontWeight: "500" },
});
