import { useState } from "react";
import { copyText } from "../transcript/TurnActionMenu";
import { OctantIconButton } from "../ui/base/OctantButton";
import { OctantTooltip } from "../ui/base/OctantTooltip";
import { Check, Copy, TriangleAlert } from "../ui/icons";

/** Copies one path; its tooltip shows the whole of it. */
export function EnvironmentPathButton({
  label,
  path,
}: {
  readonly label: string;
  readonly path: string;
}) {
  const [copied, setCopied] = useState<boolean>();
  const Icon = copied === undefined ? Copy : copied ? Check : TriangleAlert;
  const message = copied === undefined ? "" : copied ? "Path copied" : "Could not copy path";
  return (
    <OctantTooltip
      align="end"
      label={
        <span className="environment-path-tooltip">
          {label} · {path}
        </span>
      }
    >
      <OctantIconButton
        label={label}
        onBlur={() => setCopied(undefined)}
        onClick={() => void copyText(path).then(setCopied)}
        title={message}
      >
        <Icon aria-hidden="true" size={16} />
        <span className="sr-only" role="status">
          {message}
        </span>
      </OctantIconButton>
    </OctantTooltip>
  );
}
