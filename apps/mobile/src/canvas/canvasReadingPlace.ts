import { createContext, useContext, useEffect, useMemo, useState } from "react";
import type { MobileRemoteTransport } from "@octant/client-runtime";

/** Only the layout position and opaque IDs travel across visits. No content or grants. */
interface ReadingPlace {
  anchor?: { readonly blockId: string; readonly offset: number };
  readonly selections: Map<string, string>;
  readonly zoom: Map<string, { scale: number; x: number; y: number }>;
}

const visits = new WeakMap<MobileRemoteTransport, Map<string, ReadingPlace>>();
export const CanvasReading = createContext<ReadingPlace | undefined>(undefined);

/** A new pairing or session starts empty. An old revision never replaces the live position. */
export function useCanvasReading(transport: MobileRemoteTransport, id: string): ReadingPlace {
  const place = useMemo<ReadingPlace>(
    () => visits.get(transport)?.get(id) ?? { selections: new Map(), zoom: new Map() },
    [transport, id],
  );
  useEffect(() => {
    const recent = visits.get(transport) ?? new Map<string, ReadingPlace>();
    recent.delete(id);
    recent.set(id, place);
    if (recent.size > 10) {
      const first = recent.keys().next().value;
      if (first !== undefined) recent.delete(first);
    }
    visits.set(transport, recent);
  }, [place, transport, id]);
  return place;
}

export function useCanvasSelection(key: string, initial: string) {
  const place = useContext(CanvasReading);
  const [selection, setSelection] = useState(() => place?.selections.get(key) ?? initial);
  const select = (id: string) => {
    place?.selections.set(key, id);
    setSelection(id);
  };
  return [selection, select] as const;
}

export function useCanvasZoom(key: string) {
  const place = useContext(CanvasReading);
  const [position] = useState(() => place?.zoom.get(key) ?? { scale: 1, x: 0, y: 0 });
  useEffect(() => {
    place?.zoom.set(key, position);
  }, [key, place, position]);
  return position;
}

/** Use document order rather than layout event order. The title is above the first block. */
export function readingAnchor(y: number, offsets: ReadonlyMap<string, number>) {
  let nearest: { blockId: string; offset: number } | undefined;
  for (const [blockId, top] of offsets) {
    if (top <= y && (nearest === undefined || y - top < nearest.offset)) {
      nearest = { blockId, offset: y - top };
    }
  }
  return nearest;
}
