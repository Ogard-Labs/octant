import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { TrackerReference } from "@octant/contracts";
import { recognizeTrackerReferences, type TrackerReferenceSpan } from "@octant/domain";
import { useDebouncedValue } from "../lib/useDebouncedValue";
import {
  resolveTrackerReferences,
  trackerReferenceIdentity,
  type TrackerReferenceDisplay,
  type TrackerReferenceResolvePorts,
} from "./trackerReferenceResolve";

const RESOLVE_DEBOUNCE_MS = 250;
const RECOGNIZED_TEXT_LIMIT = 256;

/**
 * Recognized spans by text, shared across every message on screen. Each
 * transcript row and each streamed render recognized its own text again; the
 * same settled message reads the same spans, so an LRU bounded by entries
 * keeps them without holding a long session's text forever.
 */
const recognizedByText = new Map<string, ReadonlyArray<TrackerReferenceSpan>>();

function recognizeCached(text: string, cacheWrite = true): ReadonlyArray<TrackerReferenceSpan> {
  const cached = recognizedByText.get(text);
  if (cached !== undefined) {
    recognizedByText.delete(text);
    recognizedByText.set(text, cached);
    return cached;
  }
  const spans = recognizeTrackerReferences(text);
  if (cacheWrite) {
    recognizedByText.set(text, spans);
    if (recognizedByText.size > RECOGNIZED_TEXT_LIMIT) {
      const oldest = recognizedByText.keys().next();
      if (oldest.done !== true) recognizedByText.delete(oldest.value);
    }
  }
  return spans;
}

/** Keeps the current map reference whenever the resolved entries did not change. */
function keepUnchanged(
  next: Map<string, TrackerReferenceDisplay>,
): (current: Map<string, TrackerReferenceDisplay>) => Map<string, TrackerReferenceDisplay> {
  return (current) => {
    if (current.size !== next.size) return next;
    for (const [key, value] of next) {
      if (current.get(key) !== value) return next;
    }
    return current;
  };
}

export interface TrackerReferenceContextValue {
  readonly ports: TrackerReferenceResolvePorts;
}

const TrackerReferenceContext = createContext<TrackerReferenceContextValue | undefined>(undefined);

export function TrackerReferenceProvider(props: {
  readonly ports: TrackerReferenceResolvePorts;
  readonly children: ReactNode;
}) {
  const value = useMemo(() => ({ ports: props.ports }), [props.ports]);
  return (
    <TrackerReferenceContext.Provider value={value}>
      {props.children}
    </TrackerReferenceContext.Provider>
  );
}

export function useTrackerReferencePorts(): TrackerReferenceResolvePorts | undefined {
  return useContext(TrackerReferenceContext)?.ports;
}

export interface TrackerReferenceResolutionView {
  readonly spans: ReadonlyArray<TrackerReferenceSpan>;
  readonly byIdentity: ReadonlyMap<string, TrackerReferenceDisplay>;
}

const EMPTY_SPANS: ReadonlyArray<TrackerReferenceSpan> = [];

/**
 * What the connected trackers say of `references`, by identity. Results are
 * cached for as long as the caller is mounted; the caller keeps `references`
 * stable. A changed `revision` reads them again, for a caller that knows the
 * issues were written to.
 */
export function useResolvedTrackerReferences(
  references: ReadonlyArray<TrackerReference>,
  revision = "",
): ReadonlyMap<string, TrackerReferenceDisplay> {
  const ports = useTrackerReferencePorts();
  const cacheRef = useRef(new Map<string, TrackerReferenceDisplay>());
  const [byIdentity, setByIdentity] = useState(() => new Map<string, TrackerReferenceDisplay>());
  const portsRef = useRef(ports);
  portsRef.current = ports;
  const githubAvailable = ports?.github?.available === true;
  const linearAvailable = ports?.linear?.available === true;
  const linearAccountRef = ports?.linear?.accountRef;

  useEffect(() => {
    // Drop cached resolutions when connection posture or bound Linear account
    // changes so a disconnected host or different workspace cannot reuse titles.
    cacheRef.current = new Map();
    setByIdentity(keepUnchanged(new Map()));
  }, [githubAvailable, linearAvailable, linearAccountRef]);

  useEffect(() => {
    // Read again, and keep what is shown until the new reading is here.
    cacheRef.current = new Map();
  }, [revision]);

  useEffect(() => {
    const activePorts = portsRef.current;
    if (activePorts === undefined || references.length === 0) {
      setByIdentity(keepUnchanged(new Map()));
      return;
    }

    const unique = uniqueReferences(references);
    const missing = unique.filter((reference) => {
      return !cacheRef.current.has(trackerReferenceIdentity(reference));
    });

    let cancelled = false;
    void (async () => {
      if (missing.length > 0) {
        const resolved = await resolveTrackerReferences(missing, activePorts);
        if (cancelled) return;
        for (const result of resolved) {
          cacheRef.current.set(trackerReferenceIdentity(result.reference), result);
        }
      }
      if (cancelled) return;
      const next = new Map<string, TrackerReferenceDisplay>();
      for (const reference of unique) {
        const identity = trackerReferenceIdentity(reference);
        const cached = cacheRef.current.get(identity);
        if (cached !== undefined) next.set(identity, cached);
      }
      setByIdentity(keepUnchanged(next));
    })();

    return () => {
      cancelled = true;
    };
  }, [references, revision, ports, githubAvailable, linearAvailable]);

  return byIdentity;
}

/**
 * Recognize tracker tags in `text` and resolve them through the provider
 * ports. Results are cached by identity so a transcript with the same tag
 * does not re-hit Linear/GitHub on every paint.
 */
export function useTrackerReferenceResolutions(
  text: string,
  options?: { readonly computeSpans?: boolean },
): TrackerReferenceResolutionView {
  const computeSpans = options?.computeSpans !== false;
  // Spans for rendering must track `text` immediately so slice offsets stay
  // aligned while typing or streaming. Only settled debounced copies populate
  // the LRU so transient streaming prefixes never evict settled messages.
  const debouncedText = useDebouncedValue(text, RESOLVE_DEBOUNCE_MS);
  const resolveSpans = useMemo(() => recognizeCached(debouncedText, true), [debouncedText]);
  const spans = useMemo(
    () =>
      !computeSpans
        ? EMPTY_SPANS
        : text === debouncedText
          ? resolveSpans
          : recognizeCached(text, false),
    [computeSpans, debouncedText, resolveSpans, text],
  );
  const references = useMemo(() => resolveSpans.map((span) => span.reference), [resolveSpans]);
  const byIdentity = useResolvedTrackerReferences(references);

  return useMemo(() => ({ spans, byIdentity }), [spans, byIdentity]);
}

function uniqueReferences(
  references: ReadonlyArray<TrackerReference>,
): ReadonlyArray<TrackerReference> {
  const seen = new Set<string>();
  const unique: TrackerReference[] = [];
  for (const reference of references) {
    const identity = trackerReferenceIdentity(reference);
    if (seen.has(identity)) continue;
    seen.add(identity);
    unique.push(reference);
  }
  return unique;
}
