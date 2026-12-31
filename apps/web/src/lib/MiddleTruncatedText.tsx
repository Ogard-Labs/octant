export function MiddleTruncatedText(props: {
  readonly value: string;
  readonly className?: string;
  readonly ariaHidden?: boolean;
  /** The tooltip, when the shown value is a shortened form of it. */
  readonly title?: string;
}) {
  const separator = props.value.lastIndexOf("/");
  const scheme = props.value.indexOf("://");
  const split = separator >= 0 && (scheme < 0 || separator > scheme + 2) ? separator + 1 : -1;

  return (
    <span
      className={
        props.className === undefined
          ? "middle-truncated-text"
          : `middle-truncated-text ${props.className}`
      }
      aria-hidden={props.ariaHidden}
      title={props.title ?? props.value}
    >
      {split < 0 || split === props.value.length ? (
        <span className="middle-truncated-text__head">{props.value}</span>
      ) : (
        <>
          <span className="middle-truncated-text__head">{props.value.slice(0, split)}</span>
          {/* Laid out from the right, so its start gives way, and read from the
              left: without its own direction "1042?tab=1" was drawn as "tab=1?1042". */}
          <span className="middle-truncated-text__tail">
            <bdi dir="ltr">{props.value.slice(split)}</bdi>
          </span>
        </>
      )}
    </span>
  );
}
