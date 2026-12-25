import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { samePollingData } from "../polling/samePollingData";
import { useVisibleRefresh } from "../polling/useVisibleRefresh";

type CommandResult<View> = { readonly view: View } | { readonly message: string | undefined };

/** Both a raw forward and a preview belong to one Project and one host client. */
export function useServerProjectTunnel<View>(options: {
  readonly projectId: string;
  readonly open: boolean;
  readonly read: ((projectId: string, signal?: AbortSignal) => Promise<View | null>) | undefined;
  readonly unavailable: string;
}) {
  const { projectId, read, open, unavailable } = options;
  const [view, setView] = useState<View | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [readFailed, setReadFailed] = useState(false);
  // Starting a command invalidates outstanding reads. Neither a late status
  // nor a command for a previous Project may replace the current view.
  const owner = useRef({ busy: false });
  useLayoutEffect(() => {
    setView(null);
    setBusy(false);
    setProblem(undefined);
    setReadFailed(false);
    return () => {
      owner.current = { busy: false };
    };
  }, [projectId, read]);

  const refresh = useCallback(
    async (signal: AbortSignal) => {
      const observed = owner.current;
      if (read === undefined || observed.busy) return;
      try {
        const next = await read(projectId, signal);
        if (signal.aborted || observed !== owner.current) return;
        setView((current) => (samePollingData(current, next) ? current : next));
        // Recovery clears only the status error. A refused command still matters.
        setReadFailed(false);
      } catch {
        if (!signal.aborted && observed === owner.current) setReadFailed(true);
      }
    },
    [projectId, read],
  );
  useVisibleRefresh(open && read !== undefined ? refresh : undefined, undefined, 2_000);

  async function run(operation: () => Promise<CommandResult<View>>, failure: string) {
    if (owner.current.busy) return;
    const command = { busy: true };
    owner.current = command;
    setBusy(true);
    setProblem(undefined);
    setReadFailed(false);
    try {
      const result = await operation();
      if (command !== owner.current) return;
      if ("view" in result) setView(result.view);
      else setProblem(result.message);
    } catch {
      if (command === owner.current) setProblem(failure);
    } finally {
      if (command === owner.current) {
        command.busy = false;
        setBusy(false);
      }
    }
  }

  return { view, busy, problem: readFailed ? unavailable : problem, run };
}
