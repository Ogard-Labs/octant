import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";

/** Where a line leaves or meets something, in the drawing's own pixels. */
interface Edge {
  readonly x: number;
  readonly y: number;
}

const CORNER = 8;
/** How far apart the lines to one computer end, so each can be told from the next. */
const APART = 9;

/**
 * A line that runs level, turns once into its lane and runs level again, with
 * rounded corners. Lines of one path share a lane, so they read as one line
 * with branches.
 */
export function laneLine(from: Edge, lane: number, to: Edge): string {
  const drop = to.y - from.y;
  if (Math.abs(drop) < 1) return `M${from.x} ${from.y}H${to.x}`;
  const turn = Math.sign(drop);
  const corner = Math.max(0, Math.min(CORNER, Math.abs(drop) / 2, lane - from.x, to.x - lane));
  return (
    `M${from.x} ${from.y}H${lane - corner}` +
    `Q${lane} ${from.y} ${lane} ${from.y + turn * corner}` +
    `V${to.y - turn * corner}` +
    `Q${lane} ${to.y} ${lane + corner} ${to.y}H${to.x}`
  );
}

/**
 * Draws the lines of the connections map between the boxes where the page put
 * them. Each `path` names what it joins: this computer and a path to others
 * (`data-line="trunk"`), or that path and a computer (`data-line="branch"`).
 * The boxes hold names and reasons of any length, so their places are measured
 * whenever one of them changes size. Nothing here decides what is drawn.
 */
export function useConnectionLines(drawn: string): RefObject<HTMLDivElement | null> {
  const root = useRef<HTMLDivElement>(null);
  const draw = useRef(() => {
    const board = root.current;
    if (board === null) return;
    const box = board.getBoundingClientRect();
    // The map can be zoomed, and its lines are zoomed with it.
    const scale = board.offsetWidth === 0 ? 1 : box.width / board.offsetWidth;
    const place = (element: Element | null | undefined) => {
      if (element === null || element === undefined) return undefined;
      const at = element.getBoundingClientRect();
      return {
        left: (at.left - box.left) / scale,
        right: (at.right - box.left) / scale,
        middle: (at.top + at.height / 2 - box.top) / scale,
      };
    };
    const named = (attribute: string, value: string | undefined) =>
      [...board.querySelectorAll<HTMLElement>(`[${attribute}]`)].find(
        (element) => element.getAttribute(attribute) === value,
      );
    const local = place(board.querySelector(".connections-map__node--local"));
    const stops = [...board.querySelectorAll<HTMLElement>("[data-stop]")];
    for (const line of board.querySelectorAll<SVGPathElement>("path[data-line]")) {
      const { computer, line: kind, path, way = "0", ways = "1" } = line.dataset;
      const stop = place(named("data-stop", path));
      const node = place(named("data-node-id", computer));
      if (local === undefined || stop === undefined) continue;
      if (kind === "trunk") {
        line.setAttribute(
          "d",
          laneLine({ x: local.right, y: local.middle }, (local.right + stop.left) / 2, {
            x: stop.left,
            y: stop.middle,
          }),
        );
      } else if (node !== undefined) {
        // The first path gets the lane nearest the computers, so the lines of
        // the paths below it pass behind its branches as seldom as they can.
        const place = stops.findIndex((element) => element.dataset.stop === path);
        const lane = (stops.length - place) / (stops.length + 1);
        line.setAttribute(
          "d",
          laneLine(
            { x: stop.right, y: stop.middle },
            stop.right + (node.left - stop.right) * lane,
            { x: node.left, y: node.middle + (Number(way) - (Number(ways) - 1) / 2) * APART },
          ),
        );
      }
    }
  });
  useLayoutEffect(() => draw.current(), [drawn]);
  useEffect(() => {
    const board = root.current;
    if (board === null || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => draw.current());
    observer.observe(board);
    for (const box of board.querySelectorAll("[data-node-id], [data-stop]")) observer.observe(box);
    return () => observer.disconnect();
  }, [drawn]);
  return root;
}
