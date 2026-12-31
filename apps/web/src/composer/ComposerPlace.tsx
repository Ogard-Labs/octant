import { Monitor } from "../ui/icons";

/**
 * Where a thread of a server Project runs, as `alias:folder`, beside the plus.
 * This host reads no branch or folder of it, so Environment has nothing to show
 * and the message box is what says it, in plain text.
 */
export function ComposerServerPlace(props: { readonly location: string }) {
  const said = `On a server: ${props.location}`;
  return (
    <span aria-label={said} className="composer-place" role="img" title={said}>
      <Monitor aria-hidden="true" size={16} />
      <span className="composer-mark__name">{props.location}</span>
    </span>
  );
}
