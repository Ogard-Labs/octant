import { StreamRepliesContext } from "./streamReplies";
import type { FolderlessMessagePart } from "@octant/contracts/folderless-threads";
import { resolveFolderlessMessageParts } from "@octant/domain/folderless-message-parts";
import { ChevronRight } from "../ui/icons";
import { memo, useContext, useMemo, type ToggleEvent } from "react";
import { FolderlessRichText } from "../folderless/FolderlessRichText";
import { useTranscriptDisplayMask } from "./displayMask";
import { thinkingPreviewLine, useReplyDisclosures } from "./replyDetail";
import { SelectionThreadSurface } from "./SelectionThread";
import { useEvenReveal } from "./useEvenReveal";

/** The same assistant prose and inline disclosures in Chat, Work, and Code. */
export const AssistantMessageBody = memo(function AssistantMessageBody(props: {
  readonly body: string;
  readonly streaming?: boolean;
}) {
  const streamReplies = useContext(StreamRepliesContext);
  const mask = useTranscriptDisplayMask();
  const hidePartialAnswer = props.streaming === true && !streamReplies;
  // A prefix can look harmless until the rest of a credential arrives.
  const streaming = props.streaming === true;
  const body = useEvenReveal(mask && streaming ? "" : props.body, streaming && !mask);
  const parts = useMemo(() => resolveFolderlessMessageParts({ role: "assistant", body }), [body]);
  if (mask && streaming) return null;
  // The parts, not the raw body: the parser leaves out what a person should
  // not read, such as a reply's follow-up suggestion block.
  const prose = parts.flatMap((part) => (part.kind === "markdown" ? [part.text] : []));
  if (prose.length === parts.length)
    return hidePartialAnswer ? null : (
      <SelectionThreadSurface>
        <FolderlessRichText body={prose.join("\n\n")} />
      </SelectionThreadSurface>
    );
  return (
    <SelectionThreadSurface>
      <div className="conversation-transcript__parts">
        {parts.map((part, index) =>
          hidePartialAnswer && part.kind === "markdown" ? null : (
            <AssistantResponsePart key={`${part.kind}:${index}`} part={part} />
          ),
        )}
      </div>
    </SelectionThreadSurface>
  );
});

function AssistantResponsePart(props: { readonly part: FolderlessMessagePart }) {
  const part = props.part;
  const mask = useTranscriptDisplayMask(part.kind === "reasoning" ? "markdown" : "literal");
  // Hooks run for prose parts too, so a part keeps its hook order if a
  // streaming parse turns it from one kind into another.
  const disclosures = useReplyDisclosures();
  const openByLevel =
    part.kind === "tool"
      ? disclosures.opening.toolDetail
      : part.kind === "reasoning" && disclosures.opening.thinking;
  const open = disclosures.isOpen("part", openByLevel);
  const onToggle = (event: ToggleEvent<HTMLDetailsElement>) =>
    disclosures.choose("part", event.currentTarget.open);
  if (part.kind === "tool") {
    const name = mask?.(part.name) ?? part.name;
    return (
      <details className="thinking" onToggle={onToggle} open={open}>
        <summary aria-label={`Tool · ${name} · ${part.status}`}>
          <ChevronRight aria-hidden="true" className="chev" size={16} />
          <span>{`Tool · ${name}`}</span>
          <span>{part.status}</span>
        </summary>
        <div className="thinking-body">{mask?.(part.summary) ?? part.summary}</div>
      </details>
    );
  }
  if (part.kind === "reasoning") {
    const text = open ? "" : (mask?.(part.text) ?? part.text);
    const preview =
      disclosures.opening.thinkingPreview && !open
        ? thinkingPreviewLine(text, mask ? "plain" : "markdown")
        : "";
    return (
      <details className="thinking" onToggle={onToggle} open={open}>
        <summary aria-label="Thinking">
          <ChevronRight aria-hidden="true" className="chev" size={16} />
          <span>Thinking</span>
          {/* Hidden from assistive technology: the summary's name stays
              "Thinking", and the same words are read from the body once it
              opens. */}
          {preview === "" ? null : (
            <span aria-hidden="true" className="thinking-preview">
              {preview}
            </span>
          )}
        </summary>
        {/* Keep plain words for Find when closed. Only the masked scope
            needs to parse them before the disclosure opens. */}
        <div className="thinking-body">{open ? <FolderlessRichText body={part.text} /> : text}</div>
      </details>
    );
  }
  return <FolderlessRichText body={part.text} />;
}
