import type { TrackerMention } from "@octant/contracts";
import {
  agentMentionNames,
  findAgentMentions,
  formatAgentMentionAccountMeta,
  maskAgentMentions,
  type AgentMentionMatch,
} from "@octant/domain/agent-mentions";
import { ProviderGlyph } from "../providers/ProviderGlyph";
import {
  useAgentLabels,
  useThreadNativeSetupServices,
} from "../providers/ThreadNativeSetupContext";
import {
  findSentThreadMentions,
  findTrackerMentionSpans,
  maskTrackerMentions,
} from "@octant/domain";
import { Fragment, type ReactNode } from "react";
import { ThreadReferenceChip } from "../threadReferences/ThreadReferenceChip";
import { TrackerMentionChip } from "../trackerMentions/TrackerMentionChip";
import { useThreadReferences } from "../threadReferences/useThreadReferences";
import { useTrackerReferenceResolutions } from "../tracker/TrackerReferenceContext";
import { renderWithTrackerReferences } from "../tracker/TrackerReferenceText";
import { renderPromptTokens } from "./promptTokens";

/** Do not contact a linked computer to draw a message, even on first load. */
function SentAgentMention({ match }: { readonly match: AgentMentionMatch }) {
  const services = useThreadNativeSetupServices();
  const picked = useAgentLabels()?.destinations?.get(match.text);
  const { tag } = match;
  const localInstance =
    tag.kind === "computer" || tag.destination !== undefined
      ? undefined
      : services?.instances.find((item) => String(item.id) === tag.providerInstanceId);
  const disambiguatedLocalName =
    localInstance === undefined || services === undefined
      ? undefined
      : agentMentionNames(
          services.instances.flatMap((item) =>
            item.displayName === undefined ? [] : [{ id: String(item.id), name: item.displayName }],
          ),
        ).get(String(localInstance.id));
  const driverKind =
    tag.kind === "computer"
      ? undefined
      : tag.destination === undefined
        ? localInstance?.driverKind
        : picked?.account?.driverKind;
  const rawProvider =
    tag.kind === "computer"
      ? undefined
      : tag.destination === undefined
        ? (disambiguatedLocalName ?? localInstance?.displayName)
        : picked?.account?.providerName;
  const parts: string[] = [];
  if (tag.kind === "model") {
    parts.push(picked?.account?.kind === "model" ? picked.account.modelName : tag.modelId);
  }
  if (tag.kind !== "computer") {
    const providerLabel =
      rawProvider === undefined
        ? `Provider …${tag.providerInstanceId.slice(-6)}`
        : driverKind === undefined
          ? rawProvider
          : formatAgentMentionAccountMeta({ providerName: rawProvider, driverKind });
    parts.push(providerLabel);
  }
  if (tag.kind === "model" && tag.reasoning) parts.push(tag.reasoning);
  if (tag.destination !== undefined) {
    parts.push(picked?.computer.name ?? `Computer …${tag.destination.member.slice(-6)}`);
    parts.push(picked?.project.name ?? `Project …${tag.destination.projectId.slice(-6)}`);
  }
  return (
    <span className="prompt-token prompt-token--agent" data-prompt-token="agent" title={match.text}>
      {driverKind === undefined ? null : (
        <ProviderGlyph displayName={rawProvider ?? driverKind} driverKind={driverKind} size={13} />
      )}
      {driverKind === undefined ? null : " "}@{parts.join(" · ")}
    </span>
  );
}

/**
 * A message's text with its tracker tags and what it mentioned as chips. The
 * turn records only a thread's id, so a thread is a chip while this window
 * lists it and otherwise stays the text the person wrote. A pull request or
 * issue is drawn from the turn's own record and the text, asking no tracker.
 */
export function SentMentionText(props: {
  readonly text: string;
  readonly threadMentionIds: ReadonlyArray<string>;
  readonly trackerMentions: ReadonlyArray<TrackerMention>;
}) {
  const { text } = props;

  const references = useThreadReferences();
  const threads = findSentThreadMentions(
    text,
    props.threadMentionIds,
    (threadId) => references.find(threadId)?.thread.title,
  ).map((mention) => ({
    start: mention.start,
    end: mention.end,
    chip: (
      <ThreadReferenceChip
        key={`mention-${String(mention.start)}`}
        look="reference"
        threadId={mention.threadId}
        title={mention.text.slice(2, -1)}
      />
    ),
  }));
  const recorded = new Map(props.trackerMentions.map((mention) => [mention.url, mention]));
  const items = findTrackerMentionSpans(text).flatMap((span) => {
    const mention = recorded.get(span.mention.url);
    return mention === undefined
      ? []
      : [
          {
            start: span.start,
            end: span.end,
            chip: (
              <TrackerMentionChip
                key={`item-${String(span.start)}`}
                mention={mention}
                title={span.title}
              />
            ),
          },
        ];
  });
  // A model ID can itself look like an issue key. Keep these characters
  // out of tracker lookup and preserve all other offsets in the prompt.
  const mentions = [...threads, ...items];
  const agents = findAgentMentions(text).filter(
    (match) => !mentions.some((item) => item.start < match.end && match.start < item.end),
  );
  const masked = maskAgentMentions(maskTrackerMentions(text, props.trackerMentions), agents);
  for (const match of agents) {
    mentions.push({
      start: match.start,
      end: match.end,
      chip: <SentAgentMention key={`agent-${match.start}`} match={match} />,
    });
  }
  const { spans, byIdentity } = useTrackerReferenceResolutions(masked);
  const between = (start: number, end: number): ReactNode =>
    renderWithTrackerReferences(
      text.slice(start, end),
      spans
        .filter((span) => span.start >= start && span.end <= end)
        .map((span) => ({ ...span, start: span.start - start, end: span.end - start })),
      byIdentity,
      renderPromptTokens,
    );
  const parts: ReactNode[] = [];
  let cursor = 0;
  for (const mention of mentions.sort((left, right) => left.start - right.start)) {
    parts.push(
      <Fragment key={`text-${String(cursor)}`}>{between(cursor, mention.start)}</Fragment>,
      mention.chip,
    );
    cursor = mention.end;
  }
  parts.push(<Fragment key={`text-${String(cursor)}`}>{between(cursor, text.length)}</Fragment>);
  return <p className="tracker-reference-text">{parts}</p>;
}
