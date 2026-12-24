import { useContext } from "react";
import { MarkdownLinkActionsContext } from "../markdown/markdownLinkActions";
import { useSettingsDisplay } from "../privacy/displayMask";
import { openExternalUrl } from "../shell/openExternalUrl";
import { OctantButton } from "../ui/base/OctantButton";

/** Keep the original address in the action only, out of the DOM and link preview. */
export function McpSignInLink(props: { readonly href: string; readonly children: string }) {
  const display = useSettingsDisplay();
  const actions = useContext(MarkdownLinkActionsContext);
  if (!display.enabled) {
    return (
      <a href={props.href} rel="noreferrer" target="_blank">
        {props.children}
      </a>
    );
  }
  const open = () => {
    const url = URL.parse(props.href);
    if (url?.protocol !== "https:" && url?.protocol !== "http:") return;
    if (actions !== undefined) actions.openExternal(props.href);
    else openExternalUrl(undefined, props.href);
  };
  return (
    <OctantButton
      onClick={open}
      onAuxClick={(event) => {
        if (event.button === 1) open();
      }}
      size="sm"
      type="button"
      variant="link"
    >
      {props.children}
    </OctantButton>
  );
}
