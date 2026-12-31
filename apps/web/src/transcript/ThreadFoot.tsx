import type { ReactNode } from "react";
import { markHolds } from "../ui/holds";

/**
 * What a thread keeps between its transcript and its composer. Each part draws
 * nothing while it has nothing to show, so the foot stays mounted and says
 * whether it holds anything: the transcript runs on under the composer only
 * where nothing stands between them.
 */
export function ThreadFoot(props: { readonly children: ReactNode; readonly images?: boolean }) {
  return (
    <div
      className={`thread-column thread-foot${props.images === true ? " thread-foot--images" : ""}`}
      ref={markHolds}
    >
      {props.children}
    </div>
  );
}
