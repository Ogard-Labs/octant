import { MiddleTruncatedText } from "../lib/MiddleTruncatedText";
import { browserAddressAtRest } from "./browserNavigation";

/**
 * The address over its field while nobody types in it. An open page's address
 * says whose page it is in the ink, and which page in the meta ink. Where the
 * room is short the page's part gives way first, and then the start of the
 * host, never its end, which is the part that names its owner. A text that is
 * only written stands as it was written.
 */
export function BrowserAddressAtRest(props: {
  readonly value: string;
  /** The value is the address of the page in view. */
  readonly committed: boolean;
}) {
  const address = props.committed ? browserAddressAtRest(props.value) : undefined;
  if (address === undefined)
    return (
      <span aria-hidden="true" className="browser-workspace__address-preview">
        <MiddleTruncatedText value={props.value} />
      </span>
    );
  return (
    <span aria-hidden="true" className="browser-workspace__address-preview browser-address">
      {address.scheme === undefined ? null : (
        <span className="browser-address__scheme">{address.scheme}</span>
      )}
      <span className="browser-address__host">
        <bdi dir="ltr">{address.host}</bdi>
      </span>
      {address.rest === "" ? null : (
        <MiddleTruncatedText className="browser-address__rest" value={address.rest} />
      )}
    </span>
  );
}
