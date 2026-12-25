import type { ThreadDeliveryMark } from "@octant/contracts";
import {
  childResultTitle,
  parseChildResultDelivery,
  type ChildResultBlock,
} from "@octant/domain/child-result-delivery";
import type { AgentThreadMessage } from "@octant/domain/agent-thread-message";
import { useContext, useMemo, useState, type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { space, typography, useTheme } from "../../../design-system";
import { MOBILE_COPY } from "../../copy";
import { Icon } from "../../ui/Icon";
import { MessageActionsDisabledContext } from "../../ui/MessageActionsDisabledContext";
import { MessageBlocks } from "../../ui/MessageBlocks";
import { Text } from "../../ui/Text";
import { ThreadLinksContext } from "../../ui/threadLinks";
import { pressFeedback, transcriptTarget } from "../../ui/transcriptLayout";
import { agentMessageSender } from "./agentMessageSender";
import { TurnNote } from "./TurnNotes";

/**
 * The message of a turn the computer started to hand the thread a report. The
 * person did not write it, so it stands at the leading edge under what it is,
 * with its words folded, and never in the person's bubble.
 */
export function DeliveredMessage(props: {
  readonly delivery: ThreadDeliveryMark;
  readonly text: string;
  readonly testID: string;
}) {
  const { delivery, text, testID } = props;
  const blocks = useMemo(
    () => (delivery.kind === "agent-result" ? agentResults(text) : []),
    [delivery.kind, text],
  );
  return (
    <View testID={testID}>
      {delivery.kind === "agent-result" ? (
        blocks.map((block, index) => (
          // A delivery is text that never changes, so a block's place is its key.
          <AgentResult block={block} key={index} />
        ))
      ) : (
        <Folded title={DELIVERY_TITLE[delivery.kind]}>
          {/* A side task's report holds its reply, which is Markdown. The other two
          carry another agent's words as outside content, shown as they were written. */}
          {text === "" ? undefined : delivery.kind === "side-task-report" ? (
            <MessageBlocks text={text} tone="assistant" />
          ) : (
            <AsWritten text={text} />
          )}
        </Folded>
      )}
    </View>
  );
}

const DELIVERY_TITLE: Readonly<
  Record<Exclude<ThreadDeliveryMark["kind"], "agent-result">, string>
> = {
  "side-task-report": MOBILE_COPY.deliveredSideTask,
  "delegation-result": MOBILE_COPY.deliveredDelegation,
  "helper-question": MOBILE_COPY.deliveredQuestions,
};

/** The results a delivery holds; one this phone cannot read stays whole, as its text. */
function agentResults(text: string): ReadonlyArray<ChildResultBlock> {
  const blocks = parseChildResultDelivery(text);
  return blocks.length === 0 ? [{ kind: "raw", text }] : blocks;
}

function AgentResult(props: { readonly block: ChildResultBlock }) {
  const { block } = props;
  const title = childResultTitle(block);
  if (block.kind === "raw") {
    return (
      <Folded title={title}>
        {block.text === "" ? undefined : <AsWritten text={block.text} />}
      </Folded>
    );
  }
  // An agent that stopped or failed is news, so why it did is not folded away.
  if (block.outcome === "ended") {
    return (
      <View style={styles.ended}>
        <Title>{title}</Title>
        <TurnNote>{block.task}</TurnNote>
        <TurnNote>{block.text ?? MOBILE_COPY.deliveredNoReason}</TurnNote>
      </View>
    );
  }
  return (
    <Folded title={title}>
      <TurnNote>{block.task}</TurnNote>
      {block.text === undefined ? (
        <TurnNote>{MOBILE_COPY.deliveredReplyMissing}</TurnNote>
      ) : (
        <MessageBlocks text={block.text} tone="assistant" />
      )}
      {block.truncated ? <TurnNote>{MOBILE_COPY.deliveredReplyCut}</TurnNote> : null}
    </Folded>
  );
}

/**
 * A message another thread's agent sent into this one. The person did not write
 * it, so it stands as a delivered report does, under the thread it came from.
 */
export function AgentMessage(props: {
  readonly message: AgentThreadMessage;
  /** What a steered message says of when it came. */
  readonly note?: string;
  readonly testID: string;
}) {
  const { message } = props;
  const { colors } = useTheme();
  const threads = useContext(ThreadLinksContext);
  const sender = agentMessageSender(message, threads);
  // A held transcript opens nothing, as its replies' own links do not.
  const held = useContext(MessageActionsDisabledContext);
  const opens = !held && threads.titleOf(message.senderThreadId) !== undefined;
  return (
    <View testID={props.testID}>
      {props.note === undefined ? null : <TurnNote>{props.note}</TurnNote>}
      {message.kind === "wake" ? (
        <TurnNote>{MOBILE_COPY.messageWake(sender)}</TurnNote>
      ) : (
        <Folded
          hide={MOBILE_COPY.messageHide}
          show={MOBILE_COPY.messageShow}
          title={MOBILE_COPY.messageFrom(sender)}
        >
          <MessageBlocks text={message.text} tone="assistant" />
          {message.hostNote === undefined ? null : <TurnNote>{message.hostNote}</TurnNote>}
        </Folded>
      )}
      {opens ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => threads.open(message.senderThreadId)}
          testID={`${props.testID}-open`}
          {...pressFeedback(colors.textPrimary, styles.header)}
        >
          <Text style={[styles.action, { color: colors.accent }]}>
            {MOBILE_COPY.messageOpenThread}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function Title(props: { readonly children: string }) {
  const { colors } = useTheme();
  return <Text style={[styles.title, { color: colors.textSecondary }]}>{props.children}</Text>;
}

function AsWritten(props: { readonly text: string }) {
  const { colors } = useTheme();
  return (
    <Text selectable style={[styles.written, { color: colors.textPrimary }]}>
      {props.text}
    </Text>
  );
}

/** One delivered report as a line that opens to its words. Without words it says so instead. */
function Folded(props: {
  readonly title: string;
  readonly show?: string;
  readonly hide?: string;
  readonly children?: ReactNode;
}) {
  const { colors } = useTheme();
  const [open, setOpen] = useState(false);
  if (props.children === undefined) {
    return (
      <View style={styles.ended}>
        <Title>{props.title}</Title>
        <TurnNote>{MOBILE_COPY.deliveredMissing}</TurnNote>
      </View>
    );
  }
  const action = open
    ? (props.hide ?? MOBILE_COPY.resultHide)
    : (props.show ?? MOBILE_COPY.resultShow);
  return (
    <View>
      <Pressable
        accessibilityLabel={`${props.title}, ${action}`}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
        testID="mobile-delivered-toggle"
        {...pressFeedback(colors.textPrimary, styles.header)}
      >
        <Title>{props.title}</Title>
        <Text style={[styles.action, { color: colors.accent }]}>{action}</Text>
        <Icon
          color={colors.textTertiary}
          name={open ? "chevron-down" : "chevron-forward"}
          size={14}
        />
      </Pressable>
      {open ? <View style={styles.body}>{props.children}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    minHeight: transcriptTarget,
    alignSelf: "flex-start",
    maxWidth: "100%",
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    columnGap: space.sm,
  },
  title: {
    flexShrink: 1,
    fontSize: typography.caption.fontSize,
    lineHeight: 18,
    fontWeight: "500",
  },
  action: { fontSize: typography.caption.fontSize, lineHeight: 18 },
  body: { gap: space.sm, paddingBottom: space.xs },
  ended: { gap: 2, paddingVertical: space.xs },
  written: { fontSize: typography.detail.fontSize, lineHeight: 20 },
});
