import type { AgentRunResultPacket } from "@octant/contracts";

export function latestResultPacket(
  packets: ReadonlyArray<AgentRunResultPacket>,
): AgentRunResultPacket | undefined {
  return packets.reduce<AgentRunResultPacket | undefined>(
    (latest, packet) =>
      latest === undefined || packet.generation > latest.generation ? packet : latest,
    undefined,
  );
}

/** What one compared agent left, in a line or two: only what there is. */
export function AgentResultPreview(props: { readonly packet: AgentRunResultPacket }) {
  const { files, checks, reportedSummary: summary } = props.packet;
  const counts = [
    counted(files, "file reported", "files reported"),
    counted(checks, "check", "checks"),
  ].filter((part): part is string => part !== undefined);
  const text = summary.status === "available" ? summary.text : undefined;
  if (text === undefined && counts.length === 0) return null;
  return (
    <span className="agent-result-preview">
      {text === undefined ? null : (
        <span>{`${text.slice(0, 160)}${text.length > 160 || summary.truncated ? "…" : ""}`}</span>
      )}
      {counts.length === 0 ? null : <span>{counts.join(" · ")}</span>}
    </span>
  );
}

function counted(
  evidence: { readonly status: string; readonly items: ReadonlyArray<unknown> },
  one: string,
  many: string,
): string | undefined {
  const { length } = evidence.items;
  if (length === 0) return undefined;
  return `${String(length)}${evidence.status === "truncated" ? " or more" : ""} ${length === 1 ? one : many}`;
}
