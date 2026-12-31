import type { ComponentProps, ReactNode } from "react";
import { StatusMark } from "../ui/StatusMark";

export type FirstRunRowTone = "held" | "negative" | "progress";

const MARK = {
  held: { glyph: "alert", tone: "held" },
  negative: { glyph: "x-circle", tone: "negative" },
  progress: { glyph: "spinner", tone: "progress" },
} as const;

interface FirstRunRowProps extends Omit<ComponentProps<"li">, "name"> {
  readonly icon: ReactNode;
  readonly name: ReactNode;
  readonly note: ReactNode;
  /** The words under the name say something new when they change. */
  readonly live?: boolean | undefined;
  /** A state that waits for the person, went wrong or is under way wears its mark. */
  readonly tone?: FirstRunRowTone | undefined;
  /** Not in use here: its mark steps back to the meta ink. */
  readonly quiet?: boolean | undefined;
  /** What a person can do about it, at the row's end. */
  readonly control?: ReactNode;
}

/** One line of the first start, the same on every step: mark, name, one fact and what to do. */
export function FirstRunRow(props: FirstRunRowProps) {
  const { children, control, icon, live, name, note, quiet, tone, ...rest } = props;
  return (
    <li {...rest} className="first-run__row">
      <span aria-hidden="true" className="first-run__row-icon" data-quiet={quiet || undefined}>
        {icon}
      </span>
      <span className="first-run__row-words">
        <span className="first-run__row-name">{name}</span>
        <span
          {...(live === true ? { "aria-live": "polite" } : {})}
          className="first-run__row-note"
          data-tone={tone}
        >
          {tone === undefined ? null : <StatusMark state={MARK[tone]} />}
          <span>{note}</span>
        </span>
      </span>
      {control === undefined ? null : <span className="first-run__row-control">{control}</span>}
      {children}
    </li>
  );
}
