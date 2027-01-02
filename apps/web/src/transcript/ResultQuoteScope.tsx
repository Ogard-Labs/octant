import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

export interface ResultQuoteTarget {
  readonly row: string;
  readonly block: string;
}

const ResultQuoteContext = createContext<
  | {
      readonly threadId: string;
      readonly target: ResultQuoteTarget | undefined;
      readonly revealRow: string | undefined;
      readonly reveal: (target: ResultQuoteTarget) => void;
      readonly revealed: () => void;
    }
  | undefined
>(undefined);

export function ResultQuoteScope(props: {
  readonly threadId: string;
  readonly children: ReactNode;
}) {
  const { threadId } = props;
  const [request, setRequest] = useState<ResultQuoteTarget & { readonly threadId: string }>();
  const revealed = useCallback(() => setRequest(undefined), []);
  const target = request?.threadId === threadId ? request : undefined;
  // Every message reads this, so it stays the same until a source is asked for.
  const scope = useMemo(
    () => ({
      threadId,
      target,
      revealRow: target?.row,
      reveal: (next: ResultQuoteTarget) => setRequest({ ...next, threadId }),
      revealed,
    }),
    [threadId, target, revealed],
  );
  return <ResultQuoteContext.Provider value={scope}>{props.children}</ResultQuoteContext.Provider>;
}

export function useResultQuoteScope() {
  return useContext(ResultQuoteContext);
}

/** A source lookup can also start after a rewind removed every visible row. */
export function ResultSourceNotice(props: {
  readonly missing: boolean;
  readonly loadRow?: ((row: string) => boolean | Promise<boolean>) | undefined;
}) {
  const scope = useResultQuoteScope();
  const target = scope?.target;
  const finish = scope?.revealed;
  const [unavailable, setUnavailable] = useState(false);
  const { missing, loadRow } = props;
  useEffect(() => {
    if (target === undefined) return;
    setUnavailable(false);
    if (!missing) return;
    let current = true;
    const failed = () => {
      if (!current) return;
      finish?.();
      setUnavailable(true);
    };
    void Promise.resolve(loadRow?.(target.row)).then((available) => {
      if (!available) failed();
    }, failed);
    return () => {
      current = false;
    };
  }, [target, missing, loadRow, finish]);

  return (
    <div aria-live="polite" aria-atomic="true" className={unavailable ? "oct-meta" : "sr-only"}>
      {unavailable ? "The source delivery is unavailable." : null}
    </div>
  );
}
