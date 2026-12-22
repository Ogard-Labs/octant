import type { TrackerMention } from "@octant/contracts";
import { findAgentMentions } from "@octant/domain/agent-mentions";
import { lazyOr } from "../lib/lazyOr";
import { TrackerReferenceText } from "../tracker/TrackerReferenceText";
import { renderPromptTokens } from "./promptTokens";

const LazySentMentionText = lazyOr<{
  readonly text: string;
  readonly threadMentionIds: ReadonlyArray<string>;
  readonly trackerMentions: ReadonlyArray<TrackerMention>;
}>(
  async () => (await import("./SentMentionText")).SentMentionText,
  // Plain until the chips arrive: reading the text for tracker tags here would
  // look up the keys inside a mentioned item's title.
  ({ text, trackerMentions }) =>
    trackerMentions.length === 0 && findAgentMentions(text).length === 0 ? (
      <TrackerReferenceText asParagraph renderPlainText={renderPromptTokens} text={text} />
    ) : (
      <p className="tracker-reference-text">{text}</p>
    ),
);

/**
 * A person's message as they sent it, with its tracker tags, inline prompt
 * tokens (`/command`, `$skill`, `@file`, agent tags), and the threads, pull requests and
 * issues it mentioned shown as chips. A message that recorded no mention keeps
 * its own text verbatim.
 */
export function SentMessageText(props: {
  readonly text: string;
  readonly threadMentionIds?: ReadonlyArray<string> | undefined;
  readonly trackerMentions?: ReadonlyArray<TrackerMention> | undefined;
}) {
  const threadMentionIds = props.threadMentionIds ?? [];
  const trackerMentions = props.trackerMentions ?? [];
  return threadMentionIds.length === 0 &&
    trackerMentions.length === 0 &&
    findAgentMentions(props.text).length === 0 ? (
    <TrackerReferenceText asParagraph renderPlainText={renderPromptTokens} text={props.text} />
  ) : (
    <LazySentMentionText
      text={props.text}
      threadMentionIds={threadMentionIds}
      trackerMentions={trackerMentions}
    />
  );
}
