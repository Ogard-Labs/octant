import { useCallback, useLayoutEffect, useMemo, useRef } from "react";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";

export interface RemoteTarget {
  readonly surface: "desktop" | "simulator" | "android";
  readonly label: string;
  readonly control: boolean;
}

export type ReportRemoteTarget = (target: RemoteTarget | undefined) => void;

/**
 * The header stays outside the scrolling picture. Input belongs to exactly
 * one target, stream and geometry, even when an approval finishes much later.
 */
export function useRemoteTarget(input: {
  readonly surface: RemoteTarget["surface"];
  readonly name: string | undefined;
  readonly control: boolean;
  readonly report: ReportRemoteTarget | undefined;
  readonly scope: string;
  readonly connected: boolean;
}) {
  const { surface, name, report, scope, connected } = input;
  const control = input.control && connected;
  useLayoutEffect(() => {
    if (!report || !name) return;
    report({ surface, label: formatScreenshotSafeLabel(name), control });
    return () => report(undefined);
  }, [surface, name, report, control]);

  const session = useMemo(() => ({ scope, connected }), [scope, connected]);
  const active = useRef<typeof session | undefined>(undefined);
  useLayoutEffect(() => {
    active.current = session;
    return () => {
      active.current = undefined;
    };
  }, [session]);
  return useCallback(() => session.connected && active.current === session, [session]);
}
