import { useCallback, useEffect, useState } from "react";

/**
 * A message its source holds on to (a controller's last failure), for a notice
 * the person may put away. Said again after the source took it back, it shows
 * again; another message shows at once. `renew` is for the start of another
 * attempt: a source that refuses at once takes its message back and says it
 * again in one step, so what this attempt comes to is shown even when it is
 * word for word what was put away.
 */
export function useDismissibleMessage(message: string | undefined): {
  readonly message: string | undefined;
  readonly dismiss: () => void;
  readonly renew: () => void;
} {
  const [dismissed, setDismissed] = useState<string>();
  useEffect(() => {
    if (message === undefined) setDismissed(undefined);
  }, [message]);
  const dismiss = useCallback(() => setDismissed(message), [message]);
  const renew = useCallback(() => setDismissed(undefined), []);
  return { message: message === dismissed ? undefined : message, dismiss, renew };
}
