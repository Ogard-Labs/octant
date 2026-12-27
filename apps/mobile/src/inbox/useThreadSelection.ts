import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { BackHandler, Platform } from "react-native";
import { useIsFocused, usePreventRemove } from "@react-navigation/native";
import type { MobileInboxRow } from "@octant/client-runtime";
import { SetSelectingThreads } from "../navigation/stageBar";
import { threadRowKey, type ThreadListItem } from "./threadArrangement";
import { threadSelectionActions } from "./threadRowActions";
import { useMobileThreadActions } from "./MobileThreadsContext";
import { useRunSelection } from "./useThreadChanges";

/** An empty set means Select mode with no checks. Undefined means ordinary navigation. */
export function useThreadChecks() {
  return useState<ReadonlySet<string>>();
}

// The workbench draws the list's header and search field outside its navigator.
export const SidebarChecks = createContext<ReturnType<typeof useThreadChecks> | undefined>(
  undefined,
);

export function useThreadSelection(items: ReadonlyArray<ThreadListItem>) {
  const local = useThreadChecks();
  const [keys, setKeys] = useContext(SidebarChecks) ?? local;
  const focused = useIsFocused();
  const setSelecting = useContext(SetSelectingThreads);
  const { lastStanding } = useMobileThreadActions();
  const run = useRunSelection();
  const active = keys !== undefined;
  const end = useCallback(() => setKeys(undefined), [setKeys]);
  const start = useCallback(() => setKeys(new Set<string>()), [setKeys]);
  const toggle = useCallback(
    (row: MobileInboxRow) => {
      setKeys((current) => {
        const next = new Set(current);
        const key = threadRowKey(row);
        if (!next.delete(key)) next.add(key);
        return next;
      });
    },
    [setKeys],
  );
  const all = useCallback(() => {
    setKeys(new Set(items.flatMap((item) => (item.kind === "row" ? [item.key] : []))));
  }, [items, setKeys]);
  // Read the rows in list order, including the latest versions and permissions.
  // A folded or filtered row leaves the set for good, even if it reappears.
  const rows = useMemo(
    () =>
      keys === undefined
        ? []
        : items.flatMap((item) => (item.kind === "row" && keys.has(item.key) ? [item.row] : [])),
    [items, keys],
  );
  useEffect(() => {
    if (!focused) end();
    else if (keys !== undefined && rows.length !== keys.size) {
      setKeys(new Set(rows.map(threadRowKey)));
    }
  }, [end, focused, keys, rows, setKeys]);
  usePreventRemove(active && focused, end);
  useEffect(() => {
    if (!active || !focused || !setSelecting) return;
    setSelecting(true);
    return () => setSelecting(false);
  }, [active, focused, setSelecting]);
  useEffect(() => {
    if (!active || !focused || Platform.OS !== "android") return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      end();
      return true;
    });
    return () => subscription.remove();
  }, [active, end, focused]);

  const actions = useMemo(
    () => threadSelectionActions(rows, new Date(), lastStanding),
    [lastStanding, rows],
  );
  const perform = (id: string) => {
    // Native menus can stay open for minutes. In particular, count an hour from the press.
    const action = threadSelectionActions(rows, new Date(), lastStanding).find(
      (entry) => entry.id === id,
    );
    // A custom snooze asks for its time first, and comes back as `snoozeUntil`.
    if (action === undefined || action.run.kind === "ask-wake-time") return;
    end();
    void run(rows, action.run);
  };
  const snoozeUntil = (until: string) => {
    const allowed = threadSelectionActions(rows, new Date(), lastStanding).some(
      (entry) => entry.run.kind === "snooze",
    );
    if (!allowed) return;
    end();
    void run(rows, { kind: "snooze", until });
  };
  return {
    keys,
    active,
    start,
    toggle,
    all,
    end,
    count: rows.length,
    rows,
    actions,
    perform,
    snoozeUntil,
  };
}

export type ThreadSelection = ReturnType<typeof useThreadSelection>;
