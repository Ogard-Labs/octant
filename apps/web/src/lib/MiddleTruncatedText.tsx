import { KeptEnd } from "./KeptEnd";

/** A path or an address on one line: its last part stays, and what leads there gives way. */
export function MiddleTruncatedText(props: {
  readonly value: string;
  readonly className?: string;
  /** The tooltip, when the shown value is a shortened form of it. */
  readonly title?: string;
}) {
  const separator = props.value.lastIndexOf("/");
  const scheme = props.value.indexOf("://");
  const split = separator >= 0 && (scheme < 0 || separator > scheme + 2) ? separator + 1 : -1;
  const whole = split < 0 || split === props.value.length;

  return (
    <KeptEnd
      className={props.className}
      head={whole ? props.value : props.value.slice(0, split)}
      tail={whole ? "" : props.value.slice(split)}
      title={props.title ?? props.value}
    />
  );
}
