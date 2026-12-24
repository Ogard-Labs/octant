import { useCallback, useMemo, useRef, useState } from "react";
import { CalendarClock, Clock, Flag } from "../ui/icons";
import type { EnvironmentAddItem } from "./EnvironmentAddMenu";
import type { RoutineRequest } from "./EnvironmentRoutines";

const NO_ADDS: ReadonlyArray<EnvironmentAddItem> = [];

/**
 * The automations a person can start from the Add menu, and the request that
 * opens the chosen one's form in the Automations row. The row takes the request
 * once: a panel closed and opened again must not open a form nobody asked for.
 */
export function useRoutineAdds(offered: boolean): {
  readonly adds: ReadonlyArray<EnvironmentAddItem>;
  readonly request: RoutineRequest | undefined;
  readonly onRequestTaken: () => void;
} {
  const [request, setRequest] = useState<RoutineRequest>();
  const asked = useRef(0);
  const adds = useMemo<ReadonlyArray<EnvironmentAddItem>>(() => {
    if (!offered) return NO_ADDS;
    const ask = (kind: RoutineRequest["kind"]) => () => {
      asked.current += 1;
      setRequest({ kind, asked: asked.current });
    };
    return [
      {
        value: "new-automation",
        label: "New automation",
        icon: <CalendarClock aria-hidden="true" size={16} />,
        run: ask("new"),
      },
      {
        value: "follow-up",
        label: "Follow up later",
        icon: <Clock aria-hidden="true" size={16} />,
        run: ask("follow-up"),
      },
      {
        value: "finish-wait",
        label: "Follow up when a thread finishes",
        icon: <Flag aria-hidden="true" size={16} />,
        run: ask("finish-wait"),
      },
    ];
  }, [offered]);
  const onRequestTaken = useCallback(() => setRequest(undefined), []);
  return { adds, request, onRequestTaken };
}
