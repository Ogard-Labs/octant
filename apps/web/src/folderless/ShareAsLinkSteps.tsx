import "./share-as-link.css";

/** Share as link's steps, numbered under the lead (`SHARE_AS_LINK_LEAD`). */
export function ShareAsLinkSteps(props: { readonly what: "conversation" | "thread" }) {
  return (
    <ol className="share-as-link__steps">
      <li>
        Octant copies the newest messages of this {props.what}, without files or tool records, into
        a private artifact and opens it.
      </li>
      <li>Review the copy there.</li>
      <li>
        In the copy, choose Share, then Make a public link. If public links are off, turn them on
        first in Settings › Computers &amp; devices › Public links.
      </li>
    </ol>
  );
}
