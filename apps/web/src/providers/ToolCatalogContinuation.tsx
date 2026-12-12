import { OctantButton } from "../ui/base/OctantButton";
import type { ComposerNoticeItem } from "../composer/ComposerNotice";

export const TOOL_CATALOG_CONTINUATION_TITLE = "Tools changed since this session started.";

export const TOOL_CATALOG_CONTINUATION_DETAIL =
  "Recent conversation carries over as text, with any omissions shown. Hidden reasoning, tool activity, and thread history stay preserved; failed calls are not replayed.";

/**
 * Right above the composer when a saved native session cannot take an added or
 * changed external tool catalogue: one composer notice card with the explicit
 * fresh-session action at its trailing edge.
 */
export function toolCatalogContinuationNotice(input: {
  readonly disabled: boolean;
  readonly onContinue: () => void;
}): ComposerNoticeItem {
  return {
    key: "tool-catalog",
    tone: "warning",
    label: "Tools changed",
    text: (
      <>
        <span>{TOOL_CATALOG_CONTINUATION_TITLE}</span>{" "}
        <span className="callout__second">{TOOL_CATALOG_CONTINUATION_DETAIL}</span>
      </>
    ),
    action: (
      <OctantButton
        disabled={input.disabled}
        onClick={input.onContinue}
        size="sm"
        type="button"
        variant="secondary"
      >
        Continue with updated tools
      </OctantButton>
    ),
  };
}
