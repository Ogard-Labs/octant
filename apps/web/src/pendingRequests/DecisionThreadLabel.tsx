import { MessageCircle } from "../ui/icons";

/** Lead with the thread even when it was started by an agent with a long name. */
export function DecisionThreadLabel({
  title,
  agentName,
}: {
  readonly title: string;
  readonly agentName?: string | undefined;
}) {
  return (
    <span className="decision-thread" title={agentName ? `${title} · ${agentName}` : title}>
      <MessageCircle aria-hidden="true" size={16} />
      <span>{title}</span>
      {agentName ? <span className="oct-meta decisions-view__context"> · {agentName}</span> : null}
    </span>
  );
}
