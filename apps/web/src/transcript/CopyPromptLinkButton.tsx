import type { ThreadRoute } from "@octant/contracts/thread-route";
import { buildPromptLink } from "../composer/promptLink";
import { isNightlyWindow } from "../composer/PromptLinkActions";
import { OctantIconButton } from "../ui/base/OctantButton";
import { Link } from "../ui/icons";
import { copyText } from "./TurnActionMenu";

/**
 * Copy prompt link beside Copy message: a New thread link with the message's
 * words alone, for the thread's mode. Hidden when no link can carry them.
 */
export function CopyPromptLinkButton(props: { readonly mode: ThreadRoute; readonly text: string }) {
  const built = buildPromptLink({
    mode: props.mode,
    words: props.text,
    nightly: isNightlyWindow(),
  });
  if (built.status !== "built") return null;
  return (
    <OctantIconButton
      label="Copy prompt link"
      onClick={() => void copyText(built.url)}
      size="icon-sm"
      variant="ghost"
    >
      <Link aria-hidden="true" size={16} />
    </OctantIconButton>
  );
}
