import { Monitor } from "../ui/icons";

/**
 * Where a thread of a server Project runs, as `alias:folder`, in plain text:
 * under a new thread's box with its other places, and in the box on a paired
 * device, which has no Environment to say it.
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
