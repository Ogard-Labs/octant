import { OctantButton } from "../ui/base/OctantButton";
import type { ComposerNoticeItem } from "../composer/ComposerNotice";

export const TOOL_CATALOG_CONTINUATION_TITLE = "Tools changed since this session started";

export const TOOL_CATALOG_CONTINUATION_DETAIL =
  "Recent conversation carries over as text, with any omissions shown. Hidden reasoning, tool activity, and thread history stay preserved; failed calls are not replayed.";

/**
 * The composer's notice when a saved native session cannot take an added or
 * changed external tool catalogue, with the explicit fresh-session action.
 */
export function toolCatalogContinuationNotice(input: {
  readonly disabled: boolean;
  readonly onContinue: () => void;
}): ComposerNoticeItem {
  return {
    key: "tool-catalog",
    tone: "warning",
    // The same message is refused again until the person continues.
    holdsSend: true,
    label: "Tools changed",
    title: TOOL_CATALOG_CONTINUATION_TITLE,
    text: TOOL_CATALOG_CONTINUATION_DETAIL,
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
