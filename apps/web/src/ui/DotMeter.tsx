import type { CSSProperties, ReactNode } from "react";
import { cn } from "./shadcn/utils";
import "./dots.css";

/** One part of what a meter holds, in a colour of its own, in the meter's order. */
export interface DotMeterPart {
  readonly key: string;
  readonly share: number;
  readonly kind?: string | undefined;
  readonly tone?: string | number | undefined;
}

export interface DotMeterProps {
  /** How much of it stands in ink, from 0 to 1. */
  readonly share: number;
  /**
   * What the meter measures. Left out, the words beside it or the control it
   * stands in say all of it, and the dots are decoration.
   */
  readonly label?: string | undefined;
  /** The reading in words, where a percentage alone would not say it. */
  readonly valueText?: string | undefined;
  /** `near` its limit takes the strong ink, `spent` the ink of what waits. */
  readonly level?: "ok" | "near" | "spent" | undefined;
  /** What the ink is made of, where the parts have colours. The room left over stays faint. */
  readonly parts?: ReadonlyArray<DotMeterPart> | undefined;
  readonly className?: string | undefined;
  /** What lies over the dots, such as a mark for an even pace. */
  readonly children?: ReactNode;
}

/**
 * Where a share would stand at an even pace: a line through the dots, laid over
 * a meter by whoever holds both. Without a label it is decoration.
 */
export function DotMeterPace(props: {
  readonly share: number;
  readonly label?: string | undefined;
  readonly title?: string | undefined;
}) {
  return (
    <span
      {...(props.label === undefined
        ? { "aria-hidden": true }
        : { "aria-label": props.label, role: "img" })}
      className="dot-meter__pace"
      style={{ "--dot-meter-pace": props.share } as CSSProperties}
      title={props.title}
    />
  );
}

/**
 * A share of something, drawn in dots as the state marks and the sliders are.
 * What there is stands in ink and thins out where it ends; the rest is faint.
 */
export function DotMeter(props: DotMeterProps) {
  const share = Math.min(1, Math.max(0, Number.isFinite(props.share) ? props.share : 0));
  return (
    <span
      {...(props.label === undefined
        ? { "aria-hidden": true }
        : {
            "aria-label": props.label,
            "aria-valuemax": 100,
            "aria-valuemin": 0,
            "aria-valuenow": Math.round(share * 100),
            "aria-valuetext": props.valueText,
            role: "meter",
          })}
      className={cn("dot-meter", props.className)}
      data-level={props.level}
      data-reach={
        props.parts !== undefined
          ? "parts"
          : share === 0
            ? "none"
            : share === 1
              ? "full"
              : undefined
      }
      style={{ "--dot-meter-share": share } as CSSProperties}
    >
      {props.parts === undefined ? null : (
        <span className="dot-meter__parts">
          {props.parts.map((part) => (
            <span
              className="dot-meter__part"
              data-kind={part.kind}
              data-tone={part.tone}
              key={part.key}
              style={{ flexBasis: `${String(part.share * 100)}%` }}
            />
          ))}
        </span>
      )}
      {props.children}
    </span>
  );
}
