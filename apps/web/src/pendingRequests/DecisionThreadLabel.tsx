import type { Ref } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { MessageCircle } from "../ui/icons";

/** Lead with the thread even when it was started by an agent with a long name. */
export function DecisionThreadLabel({
  title,
  agentName,
  onOpen,
  ref,
}: {
  readonly title: string;
  readonly agentName?: string | undefined;
  readonly onOpen?: (() => void) | undefined;
  readonly ref?: Ref<HTMLButtonElement>;
}) {
  const name = (
    <>
      <MessageCircle aria-hidden="true" size={16} />
      <span>{title}</span>
    </>
  );
  return (
    <span className="decision-thread" title={agentName ? `${title} · ${agentName}` : title}>
      {onOpen ? (
        <OctantButton
          className="decision-thread__name"
          ref={ref}
          onClick={onOpen}
          type="button"
          variant="ghost"
        >
          {name}
        </OctantButton>
      ) : (
        name
      )}
      {agentName ? <span className="oct-meta decisions-view__context"> · {agentName}</span> : null}
    </span>
  );
}
