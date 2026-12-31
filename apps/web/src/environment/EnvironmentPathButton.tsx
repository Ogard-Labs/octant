import { useState } from "react";
import { copyText } from "../transcript/TurnActionMenu";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import { OctantTooltip } from "../ui/base/OctantTooltip";
import { Check, Copy, TriangleAlert } from "../ui/icons";

/** Copies one path; its tooltip shows the whole of it. */
export function EnvironmentPathButton({
  label,
  path,
  worded,
}: {
  readonly label: string;
  readonly path: string;
  /** Says what it copies in words, for a row that is not the path itself. */
  readonly worded?: boolean;
}) {
  const [copied, setCopied] = useState<boolean>();
  const Icon = copied === undefined ? Copy : copied ? Check : TriangleAlert;
  const message = copied === undefined ? "" : copied ? "Path copied" : "Could not copy path";
  const status = (
    <span className="sr-only" role="status">
      {message}
    </span>
  );
  const press = {
    onBlur: () => setCopied(undefined),
    onClick: () => void copyText(path).then(setCopied),
    title: message,
  };
  return (
    <OctantTooltip
      align="end"
      label={
        <span className="environment-path-tooltip">
          {label} · {path}
        </span>
      }
    >
      {worded === true ? (
        <OctantButton
          {...press}
          aria-label={label}
          className="window-no-drag"
          size="sm"
          type="button"
          variant="secondary"
        >
          {copied === undefined ? label : copied ? "Copied" : "Not copied"}
          {status}
        </OctantButton>
      ) : (
        <OctantIconButton {...press} label={label}>
          <Icon aria-hidden="true" size={16} />
          {status}
        </OctantIconButton>
      )}
    </OctantTooltip>
  );
}
