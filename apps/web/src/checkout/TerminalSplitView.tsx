import "./terminal-splits.css";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { DockBarContext } from "../shell/dockBarControls";
import {
  readTerminalSplits,
  shellsOf,
  splitShell,
  TerminalSplitContext,
  type TerminalSplitLayout,
  type TerminalSplitPlace,
  withoutShell,
  writeTerminalSplits,
} from "./terminalSplits";

/** One shell of a Terminal tab, as the tab draws it. */
export interface TerminalSplitShell {
  readonly terminalId: string;
  /** The tab's own shell, which every tab has and no split can close. */
  readonly primary: boolean;
  /**
   * A split made in this window's sitting: the person asked for its shell, so
   * it starts one. A split restored after a reload only reattaches, as a
   * restored tab does.
   */
  readonly fresh: boolean;
  readonly onSplit: (direction: "right" | "down") => void;
  /** Takes the split away; absent while the tab has a single shell. */
  readonly onCloseSplit?: () => void;
}

interface ShellRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** Each shell's share of the tab, in percent: every split halves its part. */
function placeShells(
  layout: TerminalSplitLayout,
  rect: ShellRect,
): ReadonlyArray<{ readonly terminalId: string; readonly rect: ShellRect }> {
  if (layout.kind === "shell") return [{ terminalId: layout.terminalId, rect }];
  const right = layout.direction === "right";
  const first: ShellRect = right
    ? { ...rect, width: rect.width / 2 }
    : { ...rect, height: rect.height / 2 };
  const second: ShellRect = right
    ? { ...rect, left: rect.left + rect.width / 2, width: rect.width / 2 }
    : { ...rect, top: rect.top + rect.height / 2, height: rect.height / 2 };
  return [...placeShells(layout.first, first), ...placeShells(layout.second, second)];
}

/**
 * A Terminal tab's shells, side by side or one above the other. Every shell
 * stays mounted where it was when the tab splits again or a split closes, so
 * no session restarts or replays because another one came or went.
 */
export function TerminalSplitView(props: {
  readonly tabId: string;
  readonly primaryTerminalId: string;
  readonly createTerminalId: () => string;
  readonly renderShell: (shell: TerminalSplitShell) => ReactNode;
}) {
  const key = `${props.tabId}\u0000${props.primaryTerminalId}`;
  const [state, setState] = useState(() => ({
    key,
    layout: readTerminalSplits(props.tabId, props.primaryTerminalId),
  }));
  let layout = state.layout;
  if (state.key !== key) {
    layout = readTerminalSplits(props.tabId, props.primaryTerminalId);
    setState({ key, layout });
  }
  useEffect(() => {
    if (state.key === key) writeTerminalSplits(props.tabId, props.primaryTerminalId, state.layout);
  }, [key, props.primaryTerminalId, props.tabId, state]);

  const fresh = useRef(new Set<string>());
  const focusers = useRef(new Map<string, () => void>());
  const order = useRef<ReadonlyArray<string>>([]);
  const places = useRef(new Map<string, TerminalSplitPlace>());
  const shells = placeShells(layout, { left: 0, top: 0, width: 100, height: 100 });
  order.current = shellsOf(layout);
  const split = shells.length > 1;

  const placeOf = (terminalId: string): TerminalSplitPlace => {
    const known = places.current.get(terminalId);
    if (known !== undefined) return known;
    const place: TerminalSplitPlace = {
      step: (direction) => {
        const at = order.current.indexOf(terminalId);
        const next = order.current[direction === "next" ? at + 1 : at - 1];
        const focus = next === undefined ? undefined : focusers.current.get(next);
        if (at < 0 || focus === undefined) return false;
        focus();
        return true;
      },
      register: (focus) => {
        focusers.current.set(terminalId, focus);
        return () => {
          if (focusers.current.get(terminalId) === focus) focusers.current.delete(terminalId);
        };
      },
    };
    places.current.set(terminalId, place);
    return place;
  };

  const splitAt = (terminalId: string, direction: "right" | "down") => {
    const created = props.createTerminalId();
    fresh.current.add(created);
    setState((current) => ({
      ...current,
      layout: splitShell(current.layout, terminalId, direction, created),
    }));
  };
  const closeAt = (terminalId: string) => {
    places.current.delete(terminalId);
    setState((current) => ({
      ...current,
      layout: withoutShell(current.layout, terminalId) ?? current.layout,
    }));
  };

  return (
    <div className="code-terminal-splits">
      {shells.map(({ terminalId, rect }) => {
        const primary = terminalId === props.primaryTerminalId;
        const shell = props.renderShell({
          terminalId,
          primary,
          fresh: fresh.current.has(terminalId),
          onSplit: (direction) => splitAt(terminalId, direction),
          ...(split && !primary ? { onCloseSplit: () => closeAt(terminalId) } : {}),
        });
        return (
          <div
            className="code-terminal-splits__shell"
            {...(rect.left > 0 ? { "data-after-left": "" } : {})}
            {...(rect.top > 0 ? { "data-after-top": "" } : {})}
            key={terminalId}
            style={{
              left: `${rect.left}%`,
              top: `${rect.top}%`,
              width: `${rect.width}%`,
              height: `${rect.height}%`,
            }}
          >
            <TerminalSplitContext value={split ? placeOf(terminalId) : undefined}>
              {primary ? (
                shell
              ) : (
                // The tab's bar carries its own shell's actions; a split's
                // stay in the split, so the bar never lists two alike.
                <DockBarContext value={undefined}>{shell}</DockBarContext>
              )}
            </TerminalSplitContext>
          </div>
        );
      })}
    </div>
  );
}
