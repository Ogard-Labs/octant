import { Monitor } from "../ui/icons";

export interface EnvironmentMarkProps {
  readonly kind: "local" | "remote";
  /** The remote host's name, when this window knows it. */
  readonly label?: string;
}

/**
 * The other computer a thread runs on, as a quiet mark after its pane's title.
 * A thread on this computer has none: that is where a thread runs unless
 * something says otherwise, and Environment names it.
 */
export function EnvironmentMark(props: EnvironmentMarkProps) {
  if (props.kind === "local") return null;
  const name = `Runs on ${props.label ?? "a remote host"}`;
  return (
    <span aria-label={name} className="environment-mark" role="img" title={name}>
      <Monitor aria-hidden="true" size={16} />
    </span>
  );
}
